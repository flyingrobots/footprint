import type { Wire as OverlapWire } from "./adapters/wire-contracts/footprint.overlap.generated.types.ts";
import type { NewUses } from "./new-uses.ts";
// Cross-pull-request overlap: which open pull requests touch a file this change touches, which of
// them touch each other's files, and an order they could land in.
//
// Everything here is a pure function over `{number, title, isDraft, files}` records. The `gh`
// invocation that produces those records lives in `src/pulls.ts`, so the computation is testable
// without the network and without this repository having open pull requests.
//
// The wave grouping is a **reimplementation** of graft's `findParallelGroups`
// (`src/operations/footprint-parallelism.ts`): greedy first-fit over a conflict graph, where a
// group holds records whose footprints do not overlap and group N+1 comes after group N. It is
// reimplemented rather than imported because footprint depends on graft's CLI contract and never
// on its source — graft's barrel does not export the function, and reaching into its `dist` is
// exactly the coupling that AGENTS.md forbids. The algorithm is twenty lines; the coupling would
// outlive it.
//
// The symbol level of a shared-file edge (flyingrobots/footprint#33) is computed in
// `src/symbols.ts` and passed in as data, so this file stays pure. A symbol-disjoint edge is
// reported and does not separate waves; an overlapping or undetermined one separates them as a
// file-level edge always did.

import { codeSpan } from "./cell.ts";
import { notRun, type MergeAnalysis, type MergeResult } from "./merge.ts";
import { pullStack, type PullStack } from "./stack.ts";
import { edgeKey, undeterminedLevel, type SymbolAnalysis, type SymbolLevel, type Symbols } from "./symbols.ts";

/** A pull request as the overlap computation needs it. `files` is null when gh did not report them. */
export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly files: readonly string[] | null;
  /** The pull request's head commit id, from `gh pr list --json headRefOid`. */
  readonly headCommit?: string;
  /** Its head branch name, from `headRefName`. */
  readonly headBranch?: string;
  /** True when the head branch lives in a fork, from `isCrossRepository`. */
  readonly crossRepository?: boolean;
  /** The branch it merges into, from `baseRefName`. */
  readonly baseBranch?: string;
  /** The base branch's commit as `gh` reported it, from `baseRefOid`; the merge base is taken against this. */
  readonly baseCommit?: string;
  /**
   * True when `gh pr list`, asked again after the files were listed, reported a different head
   * commit or none: the files and `headCommit` are then not one snapshot.
   */
  readonly headMoved?: boolean;
}

/** What identifies the range's head: its commit id, and its branch name when it has one. */
export interface RangeHead {
  readonly commit: string | null;
  readonly branch: string | null;
  readonly upstreamBranch?: string;
}

type PullIdentity = Pick<PullRequest, "number" | "headCommit" | "headBranch" | "crossRepository">;

/** Match the commit first and use a same-repository branch to resolve commit ties or a missing commit. */
export function rangeMatches(prs: readonly PullIdentity[], head: RangeHead): readonly number[] {
  const ordered = [...prs].sort((a, b) => a.number - b.number);
  const byCommit = ordered.filter((pull) => head.commit !== null && pull.headCommit === head.commit);
  if (byCommit.length === 1) return byCommit.map((pull) => pull.number);

  const candidates = byCommit.length === 0 ? ordered : byCommit;
  const names = byCommit.length === 0 ? [head.branch] : [head.branch, head.upstreamBranch];
  const byBranch = candidates.filter((pull) => pull.headBranch !== undefined && names.includes(pull.headBranch));
  const repositoryCandidates = byBranch.filter((pull) => pull.crossRepository !== true);
  const sameRepository = repositoryCandidates.filter((pull) => pull.crossRepository === false);
  if (byCommit.length === 0) return sameRepository.map((pull) => pull.number);
  const preferred = repositoryCandidates.length === 1 && sameRepository.length === 1 ? sameRepository : byCommit;
  return preferred.map((pull) => pull.number);
}

/** The overlap keeps its deterministic lowest-number fallback when identity is still ambiguous. */
export function underReview(prs: readonly PullIdentity[], head: RangeHead): number | null {
  return rangeMatches(prs, head)[0] ?? null;
}

/** An open pull request that touches a file this change touches. */
export interface SharedWith {
  readonly number: number;
  readonly title: string;
  readonly isDraft: boolean;
  readonly sharedFiles: readonly string[];
  /** The shared files at the symbol level; side `a` is this change, side `b` this pull request. */
  readonly symbolLevel: SymbolLevel;
  /** git merge-tree on this change's head and this pull request's (flyingrobots/footprint#80). */
  readonly merge: MergeResult;
}

/** One edge of the conflict graph: two open pull requests that change the same files. */
export interface ConflictEdge {
  readonly a: number;
  readonly b: number;
  readonly sharedFiles: readonly string[];
  readonly reason: string;
  /** The shared files at the symbol level; sides `a` and `b` are the edge's own. */
  readonly symbolLevel: SymbolLevel;
  /** git merge-tree on the two heads (flyingrobots/footprint#80): a conflict separates waves, a clean merge does not. */
  readonly merge: MergeResult;
}

/** The merge results of one run, by edge, by overlapping pull request, and for this change against its base. */
export interface Merges {
  readonly edges: ReadonlyMap<string, MergeResult>;
  readonly overlapping: ReadonlyMap<number, MergeResult>;
  readonly base: MergeResult;
  readonly analysis: MergeAnalysis;
}

/**
 * One wave of the proposed merge order. Within a wave no two pull requests share a file, unless
 * the edge between them is symbol-disjoint.
 */
export interface Wave {
  readonly wave: number;
  readonly pullRequests: readonly number[];
}

/** A pull request whose file list could not be read, and therefore cannot be placed. */
export interface Undetermined {
  readonly number: number;
  readonly title: string;
  readonly reason: string;
}

export interface OverlapAvailable {
  readonly available: true;
  /** The pull request under review (its head is the range's head), excluded from `overlapping`; null when none matches. */
  readonly self: number | null;
  /** Branch links around this pull request, or null when the latest listing does not identify an open pull request uniquely. */
  readonly stack: PullStack | null;
  readonly openPullRequests: number;
  /** The `gh pr list --limit` used, and whether the list came back at it. */
  readonly limit: number;
  readonly truncated: boolean;
  readonly overlapping: readonly SharedWith[];
  readonly conflicts: readonly ConflictEdge[];
  readonly waves: readonly Wave[];
  readonly undetermined: readonly Undetermined[];
  /** How the symbol level was bounded this run. */
  readonly symbolAnalysis: SymbolAnalysis;
  /** git merge-tree on this change's head and the current base (flyingrobots/footprint#80). */
  readonly baseMerge: MergeResult;
  /** How the merges were bounded this run, and whether missing heads were fetched. */
  readonly mergeAnalysis: MergeAnalysis;
  readonly summary: string;
}

export type OverlapUnavailableCode = NonNullable<OverlapWire["overlap"]["code"]>;

export interface OverlapUnavailable {
  readonly available: false;
  readonly code: OverlapUnavailableCode;
  readonly reason: string;
  readonly summary: string;
}

export type Overlap = OverlapAvailable | OverlapUnavailable;

/** How many pull requests `gh pr list` is asked for. The result says when the list came back at it. */
export const LIST_LIMIT = 100;

/** The sorted intersection of two path lists. Two pull requests conflict when it is not empty. */
export function sharedFiles(a: readonly string[], b: readonly string[]): string[] {
  const inB = new Set(b);
  return [...new Set(a.filter((p) => inB.has(p)))].sort();
}

/** Ascending by number, so a plan does not depend on the order gh happened to list them. */
function byNumber(prs: readonly PullRequest[]): PullRequest[] {
  return [...prs].sort((x, y) => x.number - y.number);
}

/** The pull requests whose files are known; the rest cannot be placed without guessing. */
function placeable(prs: readonly PullRequest[]): Array<PullRequest & { files: readonly string[] }> {
  return byNumber(prs).flatMap((p) => (p.files === null ? [] : [{ ...p, files: p.files }]));
}

/**
 * Every unordered pair of open pull requests that change the same file, with the files named.
 * These are the edges the merge order has to respect.
 */
export function conflictGraph(prs: readonly PullRequest[], symbols?: Symbols, merges?: Merges): ConflictEdge[] {
  const known = placeable(prs);
  const edges: ConflictEdge[] = [];
  for (let i = 0; i < known.length; i += 1) {
    for (let j = i + 1; j < known.length; j += 1) {
      const a = known[i]!, b = known[j]!;
      const shared = sharedFiles(a.files, b.files);
      if (shared.length === 0) continue;
      const symbolLevel = symbols?.edges.get(edgeKey(a.number, b.number)) ?? notAnalysed(shared);
      const merge = merges?.edges.get(edgeKey(a.number, b.number)) ?? notRun();
      edges.push({ a: a.number, b: b.number, sharedFiles: shared, reason: edgeReason(a.number, b.number, shared, symbolLevel, merge), symbolLevel, merge });
    }
  }
  return edges;
}

export function separatesWaves(level: SymbolLevel | undefined, merge: MergeResult | undefined): boolean {
  if (merge?.result === "conflicted") return true;
  if (merge?.result === "clean") return false;
  return level?.level !== "symbol-disjoint";
}

/**
 * Partition the open pull requests into waves: greedy first-fit, so a pull request goes into the
 * first wave none of whose members it conflicts with. Wave N+1 lands after wave N. This is a
 * proposal, not an optimum — greedy colouring can use more waves than the graph needs — and it is
 * deterministic because the input is sorted by number first.
 */
export function mergeWaves(prs: readonly PullRequest[], symbols?: Symbols, merges?: Merges, addedNameEdges?: ReadonlySet<string>): Wave[] {
  const groups: Array<Array<PullRequest & { files: readonly string[] }>> = [];
  // Two pull requests that share a file are kept apart when git merge-tree conflicts on them, and
  // placed together when it merges them cleanly (flyingrobots/footprint#80). With no merge result,
  // the symbol level decides as before: apart unless the edge is symbol-disjoint.
  const apart = (x: PullRequest & { files: readonly string[] }, y: PullRequest & { files: readonly string[] }): boolean => {
    const key = edgeKey(x.number, y.number);
    if (addedNameEdges?.has(key)) return true;
    if (sharedFiles(x.files, y.files).length === 0) return false;
    return separatesWaves(symbols?.edges.get(key), merges?.edges.get(key));
  };
  for (const pr of placeable(prs)) {
    const fits = groups.find((g) => g.every((other) => !apart(other, pr)));
    if (fits === undefined) groups.push([pr]);
    else fits.push(pr);
  }
  return groups.map((g, i) => ({ wave: i + 1, pullRequests: g.map((p) => p.number) }));
}

/** What an edge or an overlap carries when no symbol analysis was given. */
function notAnalysed(files: readonly string[]): SymbolLevel {
  return undeterminedLevel(files, "symbols.not_analysed", "symbol-level analysis was not run");
}

/** Why the edge exists, and what the symbol level says about it, in prose. */
function edgeReason(a: number, b: number, shared: readonly string[], level: SymbolLevel, merge: MergeResult): string {
  const base = `#${a} and #${b} both change ${list(shared.map(codeSpan))}`;
  // A merge result decides the waves (flyingrobots/footprint#80); the symbol level only describes.
  if (merge.result === "conflicted") return `${base}, and git merge-tree conflicts ${merge.paths.length === 0 ? "but names no single file (a directory-rename split, for one)" : `in ${list(merge.paths.map(codeSpan))}`}, so the edge separates waves`;
  if (merge.result === "clean") return `${base}, and git merge-tree merges them cleanly (textually: not a guarantee they work together), so the edge does not separate waves`;
  if (level.level === "symbol-disjoint") return `${base}, but different symbols in ${shared.length === 1 ? "it" : "each"}, so the edge does not separate waves`;
  if (level.level === "symbol-overlapping") {
    const same = level.files.filter((f) => f.level === "symbol-overlapping").map((f) => f.path);
    return `${base}, and the same symbols in ${list(same.map(codeSpan))}`;
  }
  return `${base}; the symbol level is undetermined, so the edge separates waves as a file-level one does`;
}

/** Prose for a path list: `a.ts`, `a.ts and b.ts`, `a.ts, b.ts and c.ts`. */
function list(items: readonly string[]): string {
  if (items.length <= 1) return items[0] ?? "";
  return `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

/**
 * The overlap result. `changed` is what this change touches, from `git diff --numstat`; `prs` are
 * the open pull requests. A pull request whose files are unknown is reported as undetermined
 * rather than assumed disjoint: an absent signal must not read as a clean one.
 */
export function computeOverlap(
  changed: readonly string[],
  prs: readonly PullRequest[],
  opts: { readonly self?: number | null; readonly stack?: PullStack | null; readonly limit?: number; readonly symbols?: Symbols; readonly merges?: Merges; readonly newUses?: NewUses } = {},
): OverlapAvailable {
  const self = opts.self ?? null;
  const limit = opts.limit ?? LIST_LIMIT;
  const mine = new Set(changed);

  const overlapping = placeable(prs).flatMap((p) => {
    if (p.number === self) return [];
    const shared = [...new Set(p.files.filter((f) => mine.has(f)))].sort();
    if (shared.length === 0) return [];
    const symbolLevel = opts.symbols?.overlapping.get(p.number) ?? notAnalysed(shared);
    const merge = opts.merges?.overlapping.get(p.number) ?? notRun();
    return [{ number: p.number, title: p.title, isDraft: p.isDraft, sharedFiles: shared, symbolLevel, merge }];
  });

  const undetermined = byNumber(prs).flatMap((p) =>
    p.files === null ? [{ number: p.number, title: p.title, reason: `gh did not report the changed files of #${p.number}` }] : [],
  );

  const addedNameEdges = self === null || opts.newUses?.waveSubject !== self ? undefined
    : new Set(opts.newUses.hits.map(({ number }) => edgeKey(self, number)));

  return {
    available: true,
    self,
    stack: opts.stack === undefined ? pullStack(prs, self, prs.length >= limit) : opts.stack,
    openPullRequests: prs.length,
    limit,
    truncated: prs.length >= limit,
    overlapping,
    conflicts: conflictGraph(prs, opts.symbols, opts.merges),
    waves: mergeWaves(prs, opts.symbols, opts.merges, addedNameEdges),
    undetermined,
    symbolAnalysis: opts.symbols?.analysis ?? { outlinesRun: 0, outlineBudget: 0, outlineTimeoutMs: 0, remoteCalls: 0, remoteBudget: 0, remoteTimeoutMs: 0 },
    baseMerge: opts.merges?.base ?? notRun(),
    mergeAnalysis: opts.merges?.analysis ?? { fetch: false, mergesRun: 0, mergeBudget: 0, mergeTimeoutMs: 0, fetched: 0, fetchBudget: 0, fetchTimeoutMs: 0 },
    summary: summarize(prs.length, overlapping.length, undetermined.length, self !== null && prs.some((p) => p.number === self)),
  };
}

function summarize(listed: number, overlapping: number, undetermined: number, hasSelf: boolean): string {
  // The pull request under review is not a candidate for overlap, so it is not in the count.
  const open = hasSelf ? listed - 1 : listed;
  const other = hasSelf ? "other " : "";
  const tail = undetermined === 0
    ? ""
    : ` ${undetermined} ${plural(undetermined, "pull request's", "pull requests'")} files could not be read.`;
  if (open === 0) return `The file-overlap listing contained no ${other}open pull request.${tail}`;
  const requests = `${open} ${other}open ${plural(open, "pull request", "pull requests")}`;
  if (overlapping === 0) return `None of the ${requests} ${plural(open, "touches", "touch")} a file this change touches.${tail}`;
  return `${overlapping} of ${requests} ${plural(overlapping, "touches", "touch")} a file this change touches.${tail}`;
}

/** The stated limitation: gh could not answer, so the section says so rather than vanishing. */
export function unavailableOverlap(code: OverlapUnavailableCode, reason: string): OverlapUnavailable {
  return { available: false, code, reason, summary: `Cross-pull-request overlap unavailable: ${reason}.` };
}
