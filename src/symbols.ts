// Symbol-level overlap between open pull requests (flyingrobots/footprint#33).
//
// For a file two pull requests both change, the question is whether they change the same
// *symbols*. graft's `struct diff` cannot answer it: it lists signature-level changes only, and a
// body edit inside a function reads as "unchanged" (checked on this repository at
// 65d6a405..3fa62c37, where `src/cli.ts` had body edits inside `footprint` and graft reported
// `=5 unchanged`). Its lists are a subset of what changed, so two of them being disjoint proves
// nothing.
//
// So the attribution is footprint's own, over facts graft and git each state:
//
// - each side's changed lines, from `git diff -U0 <merge-base> <head> -- :(top,literal)<file>`,
//   with textconv, external diff drivers and relative output off, so the patch describes the same
//   raw content `git cat-file blob` hands graft;
// - the spans of the file's **top-level** symbols, from `graft read outline --json`'s jump table,
//   at the merge base for removed lines and at the head for added ones.
//
// A changed line belongs to every symbol whose span holds it. Reading both ends is what keeps a
// rename honest: graft's diff reads `alpha` -> `gamma` as a removal plus an addition, and here the
// removed line names `alpha` at the base and the added line names `gamma` at the head, so the side
// touches both names and overlaps anything that touches either.
//
// Whenever a fact is missing the answer is `undetermined`, with a code and a reason, never
// `symbol-disjoint`: an absent signal must not read as a clean one. That includes a comparison
// that cannot be tied to exact commits: a pull request's merge base is taken against the base
// commit `gh` reported (`baseRefOid`), never a local branch tip, and a head that moved while its
// files were listed, or a listed file the side's own diff does not change, is undetermined
// (flyingrobots/footprint#56).
//
// Outlines come through an Outliner, which in a run is the GraftPort's (src/adapters/graft.ts,
// flyingrobots/footprint#106): one-shot graft calls, each under a timeout, and only as many as the
// outline budget here allows.

import type { Shape_fileLevel } from "./adapters/wire-contracts/footprint.overlap.generated.types.ts";
import { codeSpan } from "./cell.ts";
import { extensionOf, parsableByGraft } from "./languages.ts";
import type { SymbolGitPort } from "./ports/git.ts";
import type { ConflictEdge, PullRequest, SharedWith } from "./overlap.ts";
import { MAX_CONTENT_BYTES, type Remote, type RemoteCompare } from "./remote.ts";

export type Level = "symbol-disjoint" | "symbol-overlapping" | "undetermined";

/** What one side changed in one file: the symbols its changed lines fall in, and how many fell in none. */
export interface Touched {
  readonly symbols: readonly string[];
  /**
   * Changed lines outside every top-level symbol (comments, imports, top-level code), counted as
   * `git diff --numstat` counts: a modified line is one removed and one added. A whitespace-only
   * line outside every symbol is not counted; one inside a symbol's span is attributed to it.
   */
  readonly outside: number;
}

export interface Failure<Code extends string = string> {
  readonly code: Code;
  readonly reason: string;
}

export type SymbolFailureCode = NonNullable<Shape_fileLevel["code"]>;
export type SymbolFailure = Failure<SymbolFailureCode>;

/** `remote` is true when the side was read over the GitHub API rather than from local git. */
export type SideResult = ({ readonly ok: true; readonly touched: Touched; readonly remote?: boolean }) | ({ readonly ok: false } & SymbolFailure);

/** One shared file at the symbol level. `a` and `b` are the edge's two sides, in its order. */
export interface FileSymbols {
  readonly path: string;
  readonly level: Level;
  readonly a?: Touched;
  readonly b?: Touched;
  /** The symbols both sides change; present when `symbol-overlapping`. */
  readonly shared?: readonly string[];
  /** The sides read over the GitHub API (flyingrobots/footprint#55), because their commits are not in the local clone; absent when every side was read from local git. */
  readonly github?: readonly ("a" | "b")[];
  readonly code?: SymbolFailureCode;
  readonly reason?: string;
}

// Keep the local diagnostic alongside a failed remote comparison in the wire reason.
const LOCAL_DIAGNOSTIC = "; locally: ";

export function localSymbolDiagnostic(file: FileSymbols): string | undefined {
  const reason = file.reason;
  if (!reason) return undefined;
  const index = reason.indexOf(LOCAL_DIAGNOSTIC);
  return index < 0 ? undefined : reason.slice(index + LOCAL_DIAGNOSTIC.length);
}

/** An edge at the symbol level: overlapping if any shared file is, disjoint only if every one is. */
export interface SymbolLevel {
  readonly level: Level;
  readonly files: readonly FileSymbols[];
}

export interface SymbolAnalysis {
  /** graft outline processes actually started this run; cache hits are free. */
  readonly outlinesRun: number;
  readonly outlineBudget: number;
  readonly outlineTimeoutMs: number;
  /** `gh api` calls actually started this run (flyingrobots/footprint#55); cache hits are free. */
  readonly remoteCalls: number;
  readonly remoteBudget: number;
  readonly remoteTimeoutMs: number;
}

export interface Symbols {
  /** Keyed `"<a>-<b>"`, the edge's own numbers, lower first. */
  readonly edges: ReadonlyMap<string, SymbolLevel>;
  /** Keyed by the other pull request's number; side `a` is this change. */
  readonly overlapping: ReadonlyMap<number, SymbolLevel>;
  readonly analysis: SymbolAnalysis;
}

export interface Span {
  readonly symbol: string;
  readonly kind?: string;
  readonly start: number;
  readonly end: number;
}

/**
 * Turn graft content into spans, or say why not. `timeoutMs`, when the outliner states it, is the
 * deadline each call runs under; one that does not state it runs under OUTLINE_TIMEOUT_MS, the
 * graft adapter's default.
 */
export type Outliner = ((content: string, path: string) => Promise<readonly Span[] | SymbolFailure>) & { readonly timeoutMs?: number };

/** At most this many graft outline calls per run. Each is a process; graft is slow on big files. */
export const OUTLINE_BUDGET = 24;
/** Each outline call is killed after this long and its file degrades to undetermined. */
export const OUTLINE_TIMEOUT_MS = 20_000;

export function edgeKey(a: number, b: number): string {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

function isFailure<Success, Code extends string>(value: Success | Failure<Code>): value is Failure<Code> {
  return typeof value === "object" && value !== null && "code" in value && typeof value.code === "string";
}


/** The changed lines of one side of a diff, and which of them are whitespace only. */
export interface ChangedLines {
  readonly binary: boolean;
  /** How many hunks the diff has. A side listed as changing the file whose diff has none changes no line of it. */
  readonly hunks: number;
  readonly old: number[];
  readonly new: number[];
  /** The whitespace-only lines among `old` and `new`: attributed to a symbol whose span holds them, otherwise not counted. */
  readonly blank: { readonly old: number[]; readonly new: number[] };
}

/**
 * The changed lines of a unified diff, old side and new side, by line number, every line kept.
 * The whitespace-only ones are also listed apart: inside a symbol's span such a line is an edit to
 * that symbol (a template literal's indentation is content), and outside every span it is a blank
 * separator, which `attribute` does not count, so an added function and the blank line before it
 * do not read as an edit outside every symbol (flyingrobots/footprint#56). Pure.
 */
export function changedLines(diff: string): ChangedLines {
  const old: number[] = [], neu: number[] = [];
  const blankOld: number[] = [], blankNew: number[] = [];
  let binary = false;
  let hunks = 0;
  let o = 0, n = 0, inHunk = false;
  for (const line of diff.split("\n")) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h !== null) {
      o = Number(h[1]); n = Number(h[2]); inHunk = true; hunks += 1;
      continue;
    }
    if (/^Binary files .* differ$/.test(line) || line.startsWith("GIT binary patch")) binary = true;
    if (line.startsWith("diff --git")) { inHunk = false; continue; }
    if (!inHunk) continue;
    if (line.startsWith("\\")) continue;
    const body = line.slice(1);
    const blank = body.trim() === "";
    if (line.startsWith("-")) { old.push(o); if (blank) blankOld.push(o); o += 1; }
    else if (line.startsWith("+")) { neu.push(n); if (blank) blankNew.push(n); n += 1; }
    else if (line.startsWith(" ")) { o += 1; n += 1; }
  }
  return { binary, hunks, old, new: neu, blank: { old: blankOld, new: blankNew } };
}

/**
 * Which symbols' spans hold these lines, sorted, and how many lines no span holds. A line in
 * `blank` (whitespace only) counts for a span that holds it and is not counted outside. Pure.
 */
export function attribute(lines: readonly number[], spans: readonly Span[], blank: readonly number[] = []): Touched {
  const names = new Set<string>();
  const blanks = new Set(blank);
  let outside = 0;
  for (const line of lines) {
    const holding = spans.filter((s) => s.start <= line && line <= s.end);
    if (holding.length === 0 && !blanks.has(line)) outside += 1;
    for (const s of holding) names.add(s.symbol);
  }
  return { symbols: [...names].sort(), outside };
}

/** Two sides of one shared file, classified. Overlap is decided first: it is certain whatever else is unknown. Pure. */
export function classifyFile(path: string, a: SideResult, b: SideResult): FileSymbols {
  if (!a.ok) return { path, level: "undetermined", code: a.code, reason: a.reason };
  if (!b.ok) return { path, level: "undetermined", code: b.code, reason: b.reason };
  const inB = new Set(b.touched.symbols);
  const shared = a.touched.symbols.filter((s) => inB.has(s));
  const sides = [...(a.remote === true ? ["a" as const] : []), ...(b.remote === true ? ["b" as const] : [])];
  const github = sides.length === 0 ? {} : { github: sides };
  if (shared.length > 0) return { path, level: "symbol-overlapping", a: a.touched, b: b.touched, shared, ...github };
  if (a.touched.outside > 0 && b.touched.outside > 0) {
    return {
      path,
      level: "undetermined",
      a: a.touched,
      b: b.touched,
      code: "symbols.outside",
      reason: `both sides change lines outside every top-level symbol graft found (${a.touched.outside} and ${b.touched.outside}: comments, imports or top-level code), which no symbol can tell apart`,
      ...github,
    };
  }
  return { path, level: "symbol-disjoint", a: a.touched, b: b.touched, ...github };
}

/** The edge's level from its files': any overlap overlaps; disjoint only when every file is. Pure. */
export function edgeLevel(files: readonly FileSymbols[]): SymbolLevel {
  const level: Level = files.some((f) => f.level === "symbol-overlapping")
    ? "symbol-overlapping"
    : files.length > 0 && files.every((f) => f.level === "symbol-disjoint") ? "symbol-disjoint" : "undetermined";
  return { level, files };
}

/** Every shared file undetermined for one reason: what an edge carries when no analysis ran. */
export function undeterminedLevel(files: readonly string[], code: SymbolFailureCode, reason: string): SymbolLevel {
  return { level: "undetermined", files: files.map((path) => ({ path, level: "undetermined", code, reason })) };
}

/** One side of a comparison: a revision range, or why it has none. */
type Side = { readonly ok: true; readonly base: string; readonly head: string; readonly label: string; readonly compare?: RemoteCompare } | ({ readonly ok: false } & SymbolFailure);

export interface AnalyseInput {
  readonly git: SymbolGitPort;
  readonly prs: readonly PullRequest[];
  /** The file-level edges, from `computeOverlap` without symbols. */
  readonly conflicts: readonly ConflictEdge[];
  /** The file-level overlaps with this change. */
  readonly overlapping: readonly SharedWith[];
  /** This change's own range: its merge base and head, or why it has none. Null when there is no such comparison. */
  readonly range: { readonly base: string; readonly head: string } | Failure<"git.merge_base"> | null;
  /** Null when graft could not be resolved. */
  readonly outliner: Outliner | null;
  readonly outlineBudget?: number;
  /**
   * The read-only GitHub API fallback (flyingrobots/footprint#55) for a pull request whose head or
   * base commit is not in the local clone. Null or absent: such a side stays undetermined.
   */
  readonly remote?: Remote | null;
  /**
   * The clone is a partial clone: no blob is read from it, since a git older than 2.45 ignores
   * GIT_NO_LAZY_FETCH and would fetch the blob into the clone. Every file is undetermined.
   */
  readonly partialClone?: boolean;
}

const PARTIAL = { ok: false as const, code: "git.partial_clone" as const, reason: "the clone is a partial clone, and reading a blob it lacks would fetch it into the clone; a fresh full clone, made without --filter, makes the symbol level available" };

/**
 * The symbol level of every file-level edge and every overlap with this change. Bounded: only the
 * shared files of pairs that share a file are analysed, outlines are cached by blob and path, and past the
 * outline budget a file is undetermined with code `budget.spent`. The overlaps with this change are
 * analysed first, since they are what the report is about, then the edges in number order.
 */
export async function analyseSymbols(input: AnalyseInput): Promise<Symbols> {
  const budget = input.outlineBudget ?? OUTLINE_BUDGET;
  const remote = input.remote ?? null;
  const timeoutMs = input.outliner?.timeoutMs ?? OUTLINE_TIMEOUT_MS;
  let outlinesRun = 0;
  const outlines = new Map<string, Promise<readonly Span[] | SymbolFailure>>();
  const sides = new Map<string, Promise<Side>>();
  const touched = new Map<string, Promise<SideResult>>();
  const byNumber = new Map(input.prs.map((p) => [p.number, p]));
  let presence: ReturnType<SymbolGitPort["commits"]> | undefined;
  const commits = (): ReturnType<SymbolGitPort["commits"]> => {
    const relevant = new Set([
      ...input.overlapping.filter(({ sharedFiles }) => sharedFiles.some(parsableByGraft)).map(({ number }) => number),
      ...input.conflicts.filter(({ sharedFiles }) => sharedFiles.some(parsableByGraft)).flatMap(({ a, b }) => [a, b]),
    ]);
    return presence ??= input.git.commits([...relevant].flatMap((number) => {
      const pr = byNumber.get(number);
      return pr?.headCommit === undefined || pr.headMoved === true ? []
        : pr.baseCommit === undefined ? [pr.headCommit] : [pr.headCommit, pr.baseCommit];
    }));
  };

  const prSide = (n: number): Promise<Side> => {
    const key = `#${n}`;
    let s = sides.get(key);
    if (s === undefined) {
      s = input.partialClone === true ? Promise.resolve(PARTIAL) : resolvePullSide(input.git, byNumber.get(n), remote, commits);
      sides.set(key, s);
    }
    return s;
  };
  const rangeSide: Side | null = input.range === null
    ? null
    : input.partialClone === true ? PARTIAL
    : isFailure(input.range) ? { ok: false, ...input.range } : { ok: true, base: input.range.base, head: input.range.head, label: "this change" };

  /** The outline of a file at a commit the clone lacks, read over the API by commit id; cached by commit and path. */
  const outlineRemote = (rev: string, path: string): Promise<readonly Span[] | SymbolFailure> => {
    const key = `gh\0${rev}\0${path}`;
    let p = outlines.get(key);
    if (p === undefined) {
      p = (async () => {
        const content = await remote!.content(rev, path);
        if (isFailure(content)) return content;
        if (Buffer.byteLength(content) > MAX_CONTENT_BYTES) return { code: "gh.content_too_large", reason: `${codeSpan(path)} at ${rev.slice(0, 12)} is larger than ${MAX_CONTENT_BYTES} bytes, which footprint does not read` };
        if (outlinesRun >= budget) return { code: "budget.spent", reason: `the run's budget of ${budget} graft outline call${budget === 1 ? "" : "s"} was spent before this file was reached` };
        outlinesRun += 1;
        return input.outliner!(content, path);
      })();
      outlines.set(key, p);
    }
    return p;
  };

  const outlineLocal = async (
    id: string | null | SymbolFailure, rev: string, path: string, blobs: Awaited<ReturnType<SymbolGitPort["blobs"]>>,
  ): Promise<readonly Span[] | SymbolFailure> => {
    if (id === null) return { code: "git.show_failed", reason: `${codeSpan(path)} does not exist at ${rev.slice(0, 12)}` };
    if (typeof id !== "string") return id;
    // Graft can choose different grammars for two paths with the same content.
    const key = `${id}\0${path}`;
    let p = outlines.get(key);
    if (p === undefined) {
      if (outlinesRun >= budget) return { code: "budget.spent", reason: `the run's budget of ${budget} graft outline call${budget === 1 ? "" : "s"} was spent before this file was reached` };
      outlinesRun += 1;
      const text = "code" in blobs ? blobs : blobs.get(id);
      p = typeof text === "string" ? input.outliner!(text, path)
        : Promise.resolve(text ?? { code: "git.show_failed", reason: `Git did not return blob ${id}.` });
      outlines.set(key, p);
    }
    return p;
  };

  const sideTouched = (side: Side, path: string): Promise<SideResult> => {
    if (!side.ok) return Promise.resolve(side);
    const key = `${side.base}..${side.head}:${path}`;
    let t = touched.get(key);
    if (t === undefined) {
      t = touchedBy(side, path);
      touched.set(key, t);
    }
    return t;
  };

  const touchedBy = async (side: Side & { ok: true }, path: string): Promise<SideResult> => {
    if (side.compare !== undefined) return touchedRemote(side, path);
    const diff = await input.git.changedLines(side.base, side.head, path);
    return "code" in diff ? { ok: false, ...diff } : attributeLines(side, path, diff);
  };

  /** A side read over the API: its patch is the compare's, for exactly merge base..head. */
  const touchedRemote = (side: Side & { ok: true }, path: string): Promise<SideResult> => {
    const patch = side.compare!.patches.get(path);
    if (patch === undefined) return Promise.resolve({ ok: false, code: "gh.compare_incomplete", reason: `the GitHub compare for ${side.label} did not list ${codeSpan(path)} (its file list is capped), so its changed lines are not known` });
    if (isFailure(patch)) return Promise.resolve({ ok: false, ...patch });
    return attributeLines(side, path, changedLines(patch));
  };

  const attributeLines = async (side: Side & { ok: true }, path: string, lines: ChangedLines): Promise<SideResult> => {
    const viaRemote = side.compare !== undefined;
    const from = viaRemote ? `the GitHub compare ${side.base.slice(0, 12)}...${side.head.slice(0, 12)}` : `git diff ${side.base.slice(0, 12)} ${side.head.slice(0, 12)}`;
    if (lines.binary) return { ok: false, code: "git.binary", reason: `${codeSpan(path)} is binary in ${side.label}'s change, so it has no symbols` };
    // The file was listed as changed by this side, yet its own diff changes no line of it: the list
    // and the commits disagree (a head that moved, a base that is not the pull request's), so the
    // side is not an empty one, it is unknown.
    if (lines.hunks === 0) return { ok: false, code: "symbols.file_unchanged", reason: `${codeSpan(path)} is listed as changed by ${side.label}, but ${from} changes no line of it, so the file list and the commits do not describe one comparison` };
    // Old lines from the merge base's outline, new lines from the head's; a side with no lines on
    // one end does not need (or spend budget on) that end's outline.
    const ends: Array<[string, readonly number[], readonly number[]]> = [[side.base, lines.old, lines.blank.old], [side.head, lines.new, lines.blank.new]];
    const needed = ends.filter(([, changed]) => changed.length > 0);
    const ids = viaRemote ? [] : await Promise.all(needed.map(([rev]) => input.git.blobId(rev, path)));
    const uncached = [...new Set(ids.flatMap((id) => typeof id !== "string" || outlines.has(`${id}\0${path}`) ? [] : [id]))];
    const toRead = uncached.slice(0, Math.max(0, budget - outlinesRun));
    const blobs = toRead.length === 0 ? new Map<string, string | Failure<"git.show_failed">>() : await input.git.blobs(toRead);
    const names = new Set<string>();
    let outside = 0;
    for (const [i, [rev, ls, blank]] of needed.entries()) {
      const spans = viaRemote ? await outlineRemote(rev, path) : await outlineLocal(ids[i] ?? null, rev, path, blobs);
      if (isFailure(spans)) return { ok: false, ...spans };
      const t = attribute(ls, spans, blank);
      t.symbols.forEach((s) => names.add(s));
      outside += t.outside;
    }
    return { ok: true, touched: { symbols: [...names].sort(), outside }, ...(viaRemote ? { remote: true } : {}) };
  };

  const fileLevel = async (path: string, a: () => Promise<Side>, b: () => Promise<Side>): Promise<FileSymbols> => {
    if (!parsableByGraft(path)) {
      const ext = extensionOf(path);
      return { path, level: "undetermined", code: "language.unsupported", reason: `graft has no grammar for ${ext === "" ? "files without an extension" : `${codeSpan(ext)} files`}, so the file has no symbols to compare` };
    }
    if (input.outliner === null) return { path, level: "undetermined", code: "graft.not_resolved", reason: "graft could not be resolved through the package dependency, PATH or FOOTPRINT_GRAFT, so the file is compared by name only" };
    // Sequential, and the second side is not resolved once the first fails: resolving a side may
    // cost a `gh api` call, and a pair already undetermined spends none (flyingrobots/footprint#56, #55).
    const sa = await a();
    if (!sa.ok) return classifyFile(path, sa, sa);
    const sb = await b();
    if (!sb.ok) return classifyFile(path, sb, sb);
    const ta = await sideTouched(sa, path);
    if (!ta.ok) return classifyFile(path, ta, ta);
    const tb = await sideTouched(sb, path);
    return classifyFile(path, ta, tb);
  };

  const overlapping = new Map<number, SymbolLevel>();
  for (const o of input.overlapping) {
    if (rangeSide === null) {
      overlapping.set(o.number, undeterminedLevel(o.sharedFiles, "symbols.not_analysed", "symbol-level analysis was not run"));
      continue;
    }
    const files: FileSymbols[] = [];
    for (const path of o.sharedFiles) files.push(await fileLevel(path, async () => rangeSide, () => prSide(o.number)));
    overlapping.set(o.number, edgeLevel(files));
  }

  const edges = new Map<string, SymbolLevel>();
  for (const e of input.conflicts) {
    const files: FileSymbols[] = [];
    for (const path of e.sharedFiles) files.push(await fileLevel(path, () => prSide(e.a), () => prSide(e.b)));
    edges.set(edgeKey(e.a, e.b), edgeLevel(files));
  }

  return { edges, overlapping, analysis: { outlinesRun, outlineBudget: budget, outlineTimeoutMs: timeoutMs, remoteCalls: remote?.stats().calls ?? 0, remoteBudget: remote?.stats().budget ?? 0, remoteTimeoutMs: remote?.stats().timeoutMs ?? 0 } };
}

/**
 * A pull request as a revision range: its head commit, from the merge base with the base commit
 * `gh` reported (`baseRefOid`). Never a local branch tip: a fork's `origin/main` can already hold
 * the head, which would make the merge base the head itself and the diff empty
 * (flyingrobots/footprint#56).
 */
async function resolvePullSide(git: SymbolGitPort, p: PullRequest | undefined, remote: Remote | null, commits: () => ReturnType<SymbolGitPort["commits"]>): Promise<Side> {
  if (p === undefined || p.headCommit === undefined) {
    return { ok: false, code: "gh.head_unknown", reason: `gh did not report the head commit of ${p === undefined ? "the pull request" : `#${p.number}`}` };
  }
  if (p.headMoved === true) {
    return { ok: false, code: "gh.head_moved", reason: `the head commit of #${p.number} changed, or could not be read again, while gh listed its files, so the files and the commit are not one snapshot` };
  }
  const head = p.headCommit;
  const base = p.baseCommit;
  // A commit the clone still lacks (the overlap fetches missing heads first unless --no-fetch,
  // flyingrobots/footprint#80) is read over the GitHub API when there is a way to. The API answer
  // is pinned to the same commit ids, so the rule is the same: no exact comparison, no level
  // (flyingrobots/footprint#55).
  const viaGitHub = async (local: SymbolFailure): Promise<Side> => {
    if (remote === null || base === undefined) return { ok: false, ...local };
    const c = await remote.compare(base, head);
    if ("code" in c) return { ok: false, code: c.code, reason: c.reason + LOCAL_DIAGNOSTIC + local.reason };
    return { ok: true, base: c.mergeBase, head, label: `#${p.number}`, compare: c };
  };
  const present = await commits();
  if ("code" in present) return { ok: false, ...present };
  if (present.get(head) !== true) {
    return viaGitHub({ code: "git.head_missing", reason: `the head commit ${head.slice(0, 12)} of #${p.number} is not in the local repository; git fetch <the repository gh lists> pull/${p.number}/head makes it available` });
  }
  if (base === undefined) {
    return { ok: false, code: "gh.base_unknown", reason: `gh did not report the base commit (baseRefOid) of #${p.number}, and a local branch tip is not a substitute for it` };
  }
  if (present.get(base) !== true) {
    return viaGitHub({ code: "git.base_missing", reason: `the base commit ${base.slice(0, 12)} of #${p.number}${p.baseBranch === undefined ? "" : ` (${p.baseBranch})`} is not in the local repository; git fetch origin makes it available` });
  }
  const sha = await git.mergeBase(base, head);
  if (typeof sha === "string") return { ok: true, base: sha, head, label: `#${p.number}` };
  if (sha !== null) return { ok: false, ...sha };
  return { ok: false, code: "git.merge_base", reason: `git merge-base ${base.slice(0, 12)} ${head.slice(0, 12)} found no common commit for #${p.number}` };
}
