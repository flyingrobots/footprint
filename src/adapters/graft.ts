// The graft adapter (flyingrobots/footprint#106): the only code that runs graft or reads its JSON.
//
// footprint depends on graft's CLI contract, the `_schema`-carrying JSON of each one-shot
// subcommand, and never on its internals (AGENTS.md, "graft"). Each answer is decoded here with
// zod into footprint's own types: a StructuralReview, an export surface, an outline's spans. An
// answer that is not JSON, names another `_schema` id or version, or lacks a field the contract
// carries is a stated failure with a code, never a throw and never a silent omission.
//
// One-shot subcommands only. Never `graft serve` or `graft daemon`: footprint must not hold a
// long-lived process, and the daemon has known memory growth. Every call runs under a deadline
// (flyingrobots/footprint#100, #56).
//
// test/graft-adapter.test.ts holds this adapter and test/fakes/graft.ts to one contract.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { $ } from "bun";
import { z } from "zod";
import { GRAFT_TIMEOUT_MS, drain, killedBy, killGroup, runBounded } from "./bounded.ts";
import { notRunScan } from "../callsites.ts";
import { codeSpan } from "../cell.ts";
import { GRAFT_EXPORTS_CONTRACT, unavailableExports, type ExportedSymbol, type Exports } from "../exports.ts";
import type { StructuralFile, StructuralReview } from "../graft.ts";
import type { GraftPort } from "../ports/index.ts";
import { OUTLINE_TIMEOUT_MS, type Failure, type Outliner, type Span, type SymbolFailure } from "../symbols.ts";

/** The struct review contract this reads. Another id or version is graft.response_invalid. */
export const GRAFT_REVIEW_CONTRACT = { id: "graft.cli.struct_review", version: "2.0.0" } as const;
/** The outline contract this reads: any 3.x version. */
export const GRAFT_OUTLINE_CONTRACT = { id: "graft.cli.read_outline", major: "3." } as const;

export interface GraftCliOptions {
  /** Each `graft struct` call is stopped after this long. */
  readonly timeoutMs?: number;
  /** Each `graft read outline` call is stopped after this long. */
  readonly outlineTimeoutMs?: number;
}

/** graft run as its CLI, from `location`, against the repository at `repo`. */
export function graftCli(location: string, repo: string, opts: GraftCliOptions = {}): GraftPort {
  const timeoutMs = opts.timeoutMs ?? GRAFT_TIMEOUT_MS;
  const outliner = graftOutliner(location, opts.outlineTimeoutMs === undefined ? {} : { timeoutMs: opts.outlineTimeoutMs });
  return {
    location,
    async structuralReview(base, head) {
      const label = `graft struct review --base ${base} --head ${head} --json`;
      const run = await runBounded([location, "--cwd", repo, "struct", "review", "--base", base, "--head", head, "--json"], repo, timeoutMs, label);
      if (!run.ok) return { code: "graft.review_failed", reason: run.reason };
      if (run.code !== 0) return { code: "graft.review_failed", reason: `${label} exited ${run.code}: ${firstLine(run.err)}` };
      return decodeStructuralReview(run.out, label);
    },
    async exportSurface(base, head) {
      const label = `graft struct exports ${base} ${head} --json`;
      const run = await runBounded([location, "--cwd", repo, "struct", "exports", base, head, "--json"], repo, timeoutMs, label);
      if (!run.ok) return unavailableExports("graft.exports_failed", run.reason);
      if (run.code !== 0) return unavailableExports("graft.exports_failed", `${label} exited ${run.code}: ${firstLine(run.err)}`);
      return parseExportSurfaceText(run.out);
    },
    outline: (content, path) => outliner(content, path),
    outlineTimeoutMs: outliner.timeoutMs,
    dispose: () => outliner.dispose(),
  };
}

function firstLine(err: string): string {
  return err.trim().split("\n")[0] || "(no message)";
}

const PackageBin = z.object({ bin: z.union([z.string(), z.object({ graft: z.string() })]) });

/**
 * Find a graft executable. Checked in order so a caller can always override, and a project
 * dependency beats whatever happens to be on PATH.
 */
export async function resolveGraft(explicit?: string): Promise<string | null> {
  if (explicit !== undefined && explicit !== "") return explicit;

  // graft's exports map publishes "./package.json", so this resolves without a deep import.
  try {
    const pkgUrl = import.meta.resolve("@flyingrobots/graft/package.json");
    const pkgPath = Bun.fileURLToPath(pkgUrl);
    const pkg = PackageBin.safeParse(await Bun.file(pkgPath).json());
    const rel = !pkg.success ? null : typeof pkg.data.bin === "string" ? pkg.data.bin : pkg.data.bin.graft;
    if (rel !== null) {
      const dir = pkgPath.slice(0, pkgPath.lastIndexOf("/"));
      const bin = `${dir}/${rel.replace(/^\.\//, "")}`;
      if (await Bun.file(bin).exists()) return bin;
    }
  } catch {
    // Not installed as a dependency; fall through.
  }

  const onPath = await $`command -v graft`.quiet().nothrow();
  if (onPath.exitCode === 0) {
    const found = onPath.text().trim();
    if (found !== "") return found;
  }
  return null;
}

// --- Decoding --------------------------------------------------------------------------------

type Json = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

function parseJson(text: string): Json {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** An answer's `_schema`, read leniently: only to say what it was when it is not what is read. */
const Tagged = z.object({ _schema: z.object({ id: z.unknown().optional(), version: z.unknown().optional() }) })
  .catch({ _schema: {} });
const text = (v: unknown): string | null => (typeof v === "string" ? v : null);

/** Where a zod issue is, as `files[0].structuralChanges.added`. */
function where(path: readonly PropertyKey[]): string {
  return path.reduce<string>((s, k) => (typeof k === "number" ? `${s}[${k}]` : s === "" ? String(k) : `${s}.${String(k)}`), "");
}

// graft.cli.struct_review 2.0.0. `files` and `breakingChanges` are the contract; a breaking
// change is passed through as graft's own text, or its JSON when graft states it as an object.
const ReviewFile = z.object({
  path: z.string(),
  category: z.string(),
  structuralChanges: z.object({ added: z.number(), removed: z.number(), changed: z.number() }).optional(),
});
const ReviewAnswer = z.object({ files: z.array(ReviewFile), breakingChanges: z.array(z.unknown()) });
const BreakingDetail = z.object({ symbol: z.string().trim().min(1), changeType: z.string().trim().min(1) });
const Category = z.enum(["structural", "formatting", "test", "docs", "config"]);

/** `graft struct review --json` as a StructuralReview, or why not. Pure, so a captured answer can be tested. */
export function decodeStructuralReview(answer: string, label: string): StructuralReview | Failure {
  const invalid = (reason: string): Failure => ({ code: "graft.response_invalid", reason });
  const json = parseJson(answer);
  if (!json.ok) return invalid(`${label} did not answer with JSON footprint could read`);
  const tag = Tagged.parse(json.value)._schema;
  const id = text(tag.id), version = text(tag.version);
  if (id !== GRAFT_REVIEW_CONTRACT.id || version !== GRAFT_REVIEW_CONTRACT.version) {
    return invalid(`${label} answered under ${id ?? "no _schema id"}@${version ?? "no version"}; footprint reads ${GRAFT_REVIEW_CONTRACT.id}@${GRAFT_REVIEW_CONTRACT.version} and will not guess at another`);
  }
  const parsed = ReviewAnswer.safeParse(json.value);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return invalid(`${label} did not answer with JSON footprint could read: ${issue === undefined ? "" : `${where(issue.path)}: ${issue.message}`}`);
  }
  // A file in a category footprint does not read is left out, as it always was.
  const files: StructuralFile[] = parsed.data.files.flatMap((f) => {
    const category = Category.safeParse(f.category);
    if (!category.success) return [];
    const sc = f.structuralChanges;
    return [{ path: f.path, category: category.data, ...(sc === undefined ? {} : { added: sc.added, removed: sc.removed, changed: sc.changed }) }];
  });
  const changes = parsed.data.breakingChanges;
  const breakingDescriptions = changes.flatMap((change) => {
    if (typeof change === "string") return change.trim() === "" ? [] : [change.trim()];
    const detail = BreakingDetail.safeParse(change);
    if (!detail.success) return [];
    return [`${detail.data.symbol} (${detail.data.changeType.replaceAll("_", " ")})`];
  });
  return {
    files,
    breakingChanges: changes.map((change) => typeof change === "string" ? change : JSON.stringify(change)),
    ...(changes.length === 0 ? {} : { breakingDescriptions }),
  };
}

/** The same, null when it cannot be read. */
export function parseStructuralReview(answer: string): StructuralReview | null {
  const r = decodeStructuralReview(answer, "graft struct review --json");
  return "reason" in r ? null : r;
}

// graft.cli.struct_exports 1.0.0. An entry must name its symbol and its file; its kind and
// signatures are descriptive, and one that is empty or not text is left out, as it always was.
const Name = z.string().min(1);
const Detail = z.string().optional().catch(undefined);
const ExportEntry = z.object({ symbol: Name, filePath: Name, kind: Detail, signature: Detail, previousSignature: Detail });
const ExportsAnswer = z.object({
  added: z.array(ExportEntry),
  removed: z.array(ExportEntry),
  changed: z.array(ExportEntry),
  base: Name,
  head: Name,
  semverImpact: Detail,
});
const LISTS = ["added", "removed", "changed"] as const;

/**
 * Read graft's answer. Pure: the same JSON always gives the same surface, in the same order.
 *
 * Entries are sorted by file then symbol so the result's digest follows the surface rather than
 * graft's internal ordering. An entry without a symbol or a file makes the whole section
 * unavailable with a reason: dropping it would be a silent omission, which is worse.
 */
export function parseExportSurface(value: unknown): Exports {
  if (value === null || typeof value !== "object") {
    return unavailableExports("graft.output_unreadable", `graft struct exports --json answered with ${value === null ? "null" : typeof value} rather than an object`);
  }
  const tag = Tagged.parse(value)._schema;
  const id = text(tag.id), version = text(tag.version);
  if (id !== GRAFT_EXPORTS_CONTRACT.id || version !== GRAFT_EXPORTS_CONTRACT.version) {
    return unavailableExports(
      "graft.schema_mismatch",
      `graft answered under ${id ?? "no _schema id"}@${version ?? "no version"}; footprint reads ${GRAFT_EXPORTS_CONTRACT.id}@${GRAFT_EXPORTS_CONTRACT.version} and will not guess at another`,
    );
  }
  const parsed = ExportsAnswer.safeParse(value);
  if (!parsed.success) {
    // Issues come in the schema's key order, so the first is the one footprint has always named.
    const [key, index] = parsed.error.issues[0]?.path ?? [];
    const list = LISTS.find((l) => l === key);
    if (list !== undefined && index === undefined) {
      return unavailableExports("graft.output_unreadable", `graft's answer carries no ${list} array; footprint reads added, removed and changed`);
    }
    if (list !== undefined) {
      return unavailableExports("graft.output_unreadable", `graft's ${list}[${String(index)}] carries no symbol or no filePath; a symbol footprint cannot name is not reported as if it were absent`);
    }
    return unavailableExports("graft.output_unreadable", "graft's answer names no base or no head; the result would not say what was compared");
  }
  const a = parsed.data;
  const symbols = (entries: readonly z.infer<typeof ExportEntry>[]): ExportedSymbol[] =>
    entries
      .map((e) => ({
        symbol: e.symbol,
        file: e.filePath,
        ...(e.kind === undefined || e.kind === "" ? {} : { kind: e.kind }),
        ...(e.signature === undefined || e.signature === "" ? {} : { signature: e.signature }),
        ...(e.previousSignature === undefined || e.previousSignature === "" ? {} : { previousSignature: e.previousSignature }),
      }))
      .sort((x, y) => x.file.localeCompare(y.file) || x.symbol.localeCompare(y.symbol));
  return {
    available: true,
    surface: {
      base: a.base,
      head: a.head,
      added: symbols(a.added),
      removed: symbols(a.removed),
      signatureChanged: symbols(a.changed),
      semverImpact: a.semverImpact === undefined || a.semverImpact === "" ? null : a.semverImpact,
      callSiteScan: notRunScan(),
    },
  };
}

/** The same, from the raw stdout of the command; text that is not JSON is stated, never thrown. */
export function parseExportSurfaceText(answer: string): Exports {
  const json = parseJson(answer);
  if (!json.ok) return unavailableExports("graft.output_unreadable", `graft struct exports --json did not answer with JSON: ${json.message}`);
  return parseExportSurface(json.value);
}

// graft.cli.read_outline 3.x. A refusal, a partial outline or graft's own error is stated before
// the jump table is read; the jump table's entries are the spans.
const OutlineAnswer = z.object({
  projection: z.unknown().optional(),
  partial: z.unknown().optional(),
  reason: z.unknown().optional(),
  error: z.unknown().optional(),
  jumpTable: z.unknown().optional(),
});
const JumpTable = z.array(z.unknown());
const JumpEntries = z.array(z.object({
  symbol: z.string().min(1),
  kind: z.unknown().optional(),
  start: z.int().positive(),
  end: z.int().positive(),
}).refine(({ start, end }) => start <= end));

/** `graft read outline --json` (`graft.cli.read_outline` 3.x) as spans, or why not. Pure. */
export function parseOutline(answer: string): readonly Span[] | SymbolFailure {
  const unreadable = (reason: string): SymbolFailure => ({ code: "graft.outline_unreadable", reason });
  const json = parseJson(answer);
  if (!json.ok) return unreadable("graft read outline --json returned output that is not JSON");
  // Valid JSON of the wrong shape (`null`, a number, an entry that is not an object) is unreadable,
  // never a throw: a throw here would cost every other edge its symbol level (flyingrobots/footprint#56).
  const parsed = OutlineAnswer.safeParse(json.value);
  if (!parsed.success) return unreadable("graft read outline --json returned JSON that is not an object");
  const tag = Tagged.parse(json.value)._schema;
  const version = text(tag.version) ?? "";
  if (tag.id !== GRAFT_OUTLINE_CONTRACT.id || !version.startsWith(GRAFT_OUTLINE_CONTRACT.major)) {
    return unreadable(`graft read outline answered ${String(tag.id)}@${version || "?"}, not ${GRAFT_OUTLINE_CONTRACT.id} 3.x`);
  }
  const o = parsed.data;
  if (o.projection === "refused") return { code: "graft.outline_refused", reason: `graft refused to outline the file: ${String(o.reason ?? "no reason given")}` };
  if (o.partial === true) return { code: "graft.outline_partial", reason: `graft's outline of the file is partial${typeof o.reason === "string" ? ` (${o.reason})` : ""}, so a line outside it may still be in a symbol` };
  if (typeof o.error === "string") return { code: "graft.outline_failed", reason: `graft read outline: ${o.error}` };
  const table = JumpTable.safeParse(o.jumpTable);
  if (!table.success) return unreadable("graft read outline carried no jump table");
  const spans = JumpEntries.safeParse(table.data);
  if (!spans.success) return unreadable("graft read outline carried a jump-table entry without a symbol and a line span");
  return spans.data.map((entry) => ({
    symbol: entry.symbol,
    ...(typeof entry.kind === "string" ? { kind: entry.kind } : {}),
    start: entry.start,
    end: entry.end,
  }));
}

/**
 * The real outliner: write the content under a private temporary directory with the file's own
 * basename (graft picks the grammar by extension) and run `graft read outline` there. One deadline,
 * `timeoutMs` from the start, bounds the process and the reading of both its pipes: a child that
 * exits while a grandchild still holds a pipe open is stopped at the same deadline
 * (flyingrobots/footprint#56). `dispose` removes the directory; the caller calls it once at the end
 * of a run, and a removal that fails is returned as a failure rather than thrown, so it cannot cost
 * the run the result already computed.
 */
export function graftOutliner(graft: string, opts: { timeoutMs?: number } = {}): Outliner & { dispose(): Failure | null; timeoutMs: number } {
  const timeoutMs = opts.timeoutMs ?? OUTLINE_TIMEOUT_MS;
  let root: string | null = null;
  let n = 0;
  const outline = async (content: string, path: string): Promise<readonly Span[] | SymbolFailure> => {
    const name = basename(path);
    let dir: string;
    try {
      root ??= mkdtempSync(join(tmpdir(), "footprint-outline-"));
      n += 1;
      dir = join(root, String(n));
      mkdirSync(dir);
      writeFileSync(join(dir, name), content);
    } catch (e) {
      return { code: "graft.outline_failed", reason: `graft read outline could not prepare its temporary file: ${e instanceof Error ? e.message : String(e)}` };
    }
    let proc: ReturnType<typeof Bun.spawn>;
    try {
      proc = Bun.spawn([graft, "--cwd", dir, "read", "outline", name, "--json"], { cwd: dir, stdout: "pipe", stderr: "pipe", stdin: "ignore", detached: true });
    } catch (e) {
      return { code: "graft.outline_failed", reason: `graft read outline could not start: ${e instanceof Error ? e.message : String(e)}` };
    }
    // Read both streams while waiting, so a large outline cannot fill the pipe and stall. The exit
    // and both reads race one deadline; past it the reads are cancelled, since a grandchild may
    // hold a pipe open long after the child itself has gone.
    const outReader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    const errReader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
    const timedOut: SymbolFailure = { code: "graft.outline_timeout", reason: `graft read outline ${codeSpan(path)} did not answer within ${timeoutMs} ms and was stopped` };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
    const done = Promise.all([proc.exited, drain(outReader), drain(errReader)]);
    const settled = await Promise.race([done, deadline]);
    clearTimeout(timer);
    if (settled === "timeout") {
      killGroup(proc);
      outReader.cancel().catch(() => {}); errReader.cancel().catch(() => {});
      done.catch(() => {});
      return timedOut;
    }
    const [code, out, err] = settled;
    if (proc.signalCode !== null && proc.signalCode !== undefined) return { code: "graft.outline_failed", reason: killedBy(`graft read outline ${codeSpan(path)}`, proc.signalCode, err) };
    if (code !== 0) return { code: "graft.outline_failed", reason: `graft read outline ${codeSpan(path)} exited ${code}: ${err.trim().split("\n")[0] || "(no message)"}` };
    return parseOutline(out);
  };
  return Object.assign(outline, {
    timeoutMs,
    dispose(): Failure | null {
      if (root === null) return null;
      const dir = root;
      root = null;
      try {
        rmSync(dir, { recursive: true, force: true });
        return null;
      } catch (e) {
        return { code: "symbols.cleanup_failed", reason: `the outline directory ${dir} could not be removed: ${e instanceof Error ? e.message : String(e)}` };
      }
    },
  });
}
