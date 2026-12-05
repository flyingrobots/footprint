import { matchLines, type CallSite } from "./callsites.ts";
import { cellText, codeSpan } from "./cell.ts";
import { classify } from "./classify.ts";
import type { FileChange } from "./footprint.ts";
import type { DiffHunk, HunkRange } from "./hunks.ts";
import type { CommitId, GraftPort, HunkGitPort, TargetIdentifierGitPort } from "./ports/index.ts";
import { OUTLINE_BUDGET, type Failure, type Span } from "./symbols.ts";
import { rustTestItemLines } from "./test-declarations.ts";

type Side = "base" | "head";
type Git = HunkGitPort & TargetIdentifierGitPort;
type Range = Readonly<Record<Side, CommitId>>;

interface TypeEvidence {
  readonly name: string;
  readonly kind: string;
  readonly side: Side;
  readonly decoderMentions: readonly CallSite[];
}

interface HunkEvidence extends DiffHunk {
  readonly path: string;
  readonly previousPath?: string;
  readonly pathEvidence: readonly string[];
  readonly types: readonly TypeEvidence[];
}

export interface PersistedFormats {
  readonly base: CommitId | null;
  readonly head: CommitId | null;
  readonly hunks: readonly HunkEvidence[];
  readonly limitations: readonly Failure[];
}

interface Candidate extends Span {
  readonly kind: string;
  readonly path: string;
  readonly row: number;
}

const MAX_CHANGED_FILES = 64;
const MAX_BLOB_BYTES = 1024 * 1024;
const MAX_CANDIDATE_FILES = 64;
const MAX_NAMES = 96;
const MAX_MATCHES = 1600;
const MAX_HUNKS = 1600;
const SOURCE = /\.(?:rs|tsx?|jsx?|py|proto)$/i;
const TYPE = /^(?:struct|enum|type|type[ _-]?alias|interface|class|record|message)$/i;
const DECODER_WORD = /\b(?:deserialize|decode|recover|replay)\b/i;
const DECODER_PATH = /(?:^|\/)(?:decode|decoder|recovery|recover|wal)(?:\/|$)/i;

function testPath(path: string): boolean {
  return classify(path) === "test" || /(?:^|\/)(?:fixtures?|fuzz|testdata)(?:\/|$)/i.test(path);
}

function sourcePath(path: string): boolean {
  return SOURCE.test(path) && classify(path) === "source" && !testPath(path);
}

function schemaPath(path: string): boolean {
  return !testPath(path) && path.split("/").slice(0, -1).some((part) => ["schema", "schemas", "migrations"].includes(part));
}

function intersects(range: HunkRange, span: Span): boolean {
  return range.count > 0 && span.start <= range.start + range.count - 1 && span.end >= range.start;
}

async function decoderMentions(
  git: TargetIdentifierGitPort, commit: CommitId, candidates: readonly Candidate[], limits: Map<string, string>,
): Promise<ReadonlyMap<string, readonly CallSite[]>> {
  const names = [...new Set(candidates.map(({ symbol }) => symbol))];
  const matches = new Map<string, CallSite[]>();
  if (names.length === 0) return matches;
  if (names.length > MAX_NAMES || names.some((name) => name.length > 256 || /[\0\n]/.test(name))) {
    limits.set("formats.pattern_budget", "Changed type names exceeded the lexical scan limits.");
    return matches;
  }
  const paths = await git.targetCandidatePaths(commit, names);
  if ("code" in paths) {
    limits.set(paths.code, "Git could not list the pinned files containing changed type names.");
    return matches;
  }
  const eligible = paths.filter(sourcePath);
  if (eligible.length > MAX_CANDIDATE_FILES) limits.set("formats.decoder_file_budget", "The decoder scan reached its candidate file limit.");
  let remaining = MAX_MATCHES;
  for (const path of eligible.slice(0, MAX_CANDIDATE_FILES)) {
    const text = await git.readTargetText(commit, path, MAX_BLOB_BYTES);
    if (typeof text !== "string") {
      if ("code" in text) limits.set(text.code, "Some candidate decoder files could not be read.");
      continue;
    }
    const lines = text.split("\n");
    const testItems = /\.rs$/i.test(path) ? rustTestItemLines(text) : [];
    const decoderPath = DECODER_PATH.test(path);
    for (const [name, numbers] of matchLines(text, names)) {
      for (const line of numbers) {
        if (testItems.some(({ start, end }) => start <= line && line <= end)) continue;
        if (!decoderPath && !DECODER_WORD.test(lines[line - 1] ?? "")) continue;
        if (remaining === 0) {
          limits.set("formats.match_budget", "The decoder scan reached its matching line limit.");
          return matches;
        }
        const sites = matches.get(name) ?? [];
        sites.push({ file: path, line });
        matches.set(name, sites);
        remaining -= 1;
      }
    }
  }
  return matches;
}

export async function measurePersistedFormats(
  changes: readonly FileChange[],
  range: Range | Failure,
  git: Git,
  graft: Pick<GraftPort, "outline"> | null,
  ambiguous: ReadonlySet<string>,
): Promise<PersistedFormats | undefined> {
  const eligible = changes.filter(({ path, previousPath, added, removed, binary }) => (added > 0 || removed > 0 || binary) &&
    [path, previousPath ?? path].some((name) => schemaPath(name) || sourcePath(name)));
  if (eligible.length === 0) return undefined;
  if ("code" in range) return { base: null, head: null, hunks: [], limitations: [range] };
  const limits = new Map<string, string>();
  const rows: HunkEvidence[] = [];
  const candidates: Record<Side, Candidate[]> = { base: [], head: [] };
  let outlines = 0;
  if (eligible.length > MAX_CHANGED_FILES) limits.set("formats.file_budget", "The changed file scan reached its limit.");
  for (const change of eligible.slice(0, MAX_CHANGED_FILES)) {
    const { path, previousPath } = change;
    const basePath = previousPath ?? path;
    if (change.binary || ambiguous.has(path) || ambiguous.has(basePath)) {
      limits.set("formats.hunks_unavailable", "Some changed files lack comparable text hunks.");
      continue;
    }
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      limits.set(hunks.code, "Some changed files lack comparable text hunks.");
      continue;
    }
    const retained = hunks.slice(0, MAX_HUNKS - rows.length);
    if (retained.length < hunks.length) limits.set("formats.hunk_budget", "The changed hunk scan reached its limit.");
    const first = rows.length;
    for (const hunk of retained) {
      const paths = [
        ...(hunk.base.count > 0 && schemaPath(basePath) ? [basePath] : []),
        ...(hunk.head.count > 0 && schemaPath(path) && (path !== basePath || hunk.base.count === 0) ? [path] : []),
      ];
      rows.push({ ...hunk, path, ...(previousPath === undefined ? {} : { previousPath }), pathEvidence: paths, types: [] });
    }
    for (const side of ["base", "head"] as const) {
      const selected = side === "base" ? basePath : path;
      if (!sourcePath(selected) || !retained.some((hunk) => hunk[side].count > 0)) continue;
      if (graft === null || outlines >= OUTLINE_BUDGET) {
        limits.set("formats.outline_unavailable", "Some changed source sides were not outlined.");
        continue;
      }
      const blob = await git.readFile(range[side], selected, MAX_BLOB_BYTES);
      if (typeof blob !== "string") {
        limits.set("formats.source_unavailable", "Some blobs could not be read within the source limits.");
        continue;
      }
      outlines += 1;
      const spans = await graft.outline(blob, selected);
      if ("code" in spans) {
        limits.set(spans.code, "Some changed source sides were not outlined.");
        continue;
      }
      const testItems = /\.rs$/i.test(selected) ? rustTestItemLines(blob) : [];
      for (const [index, hunk] of retained.entries()) {
        for (const span of spans) {
          if (span.kind === undefined || !TYPE.test(span.kind) || !intersects(hunk[side], span) ||
            testItems.some(({ start, end }) => start <= span.start && span.end <= end)) continue;
          candidates[side].push({ ...span, kind: span.kind, path: selected, row: first + index });
        }
      }
    }
  }
  const types = new Map<number, TypeEvidence[]>();
  for (const side of ["base", "head"] as const) {
    const refs = await decoderMentions(git, range[side], candidates[side], limits);
    for (const candidate of candidates[side]) {
      const decoderMentions = (refs.get(candidate.symbol) ?? []).filter(({ file, line }) =>
        file !== candidate.path || line < candidate.start || line > candidate.end);
      if (decoderMentions.length === 0) continue;
      const entries = types.get(candidate.row) ?? [];
      entries.push({ name: candidate.symbol, kind: candidate.kind, side, decoderMentions });
      types.set(candidate.row, entries);
    }
  }
  const hunks = rows.map((row, index) => ({ ...row, types: types.get(index) ?? [] }))
    .filter((row) => row.pathEvidence.length > 0 || row.types.length > 0);
  const limitations = [...limits].map(([code, reason]) => ({ code, reason }));
  return hunks.length === 0 && limitations.length === 0 ? undefined : { ...range, hunks, limitations };
}

export function renderPersistedFormats(report: PersistedFormats | undefined): string {
  if (report === undefined || (report.hunks.length === 0 && report.limitations.length === 0)) return "";
  if (report.hunks.length === 0) return [
    "**Schema and migration evidence was incomplete.**",
    ...report.limitations.slice(0, 3).map(({ reason }) => cellText(reason)),
    ...(report.limitations.length > 3 ? ["The result record carries the remaining limitations."] : []),
  ].join("\n\n");
  const lines = [
    "<details>",
    "<summary>See schema and migration paths and decoder name matches.</summary>",
    "",
    "Path matches identify changed hunks under schema or migration directories. Decoder matches are lexical candidates.",
    "",
  ];
  if (report.hunks.length > 0) {
    lines.push("| Changed file and line ranges | Signal | Changed type and matching locations |", "| --- | --- | --- |");
    for (const { path, base, head, pathEvidence, types } of report.hunks.slice(0, 6)) {
      const coverage = `−${base.start},${base.count} +${head.start},${head.count}`;
      const matchedOtherPath = pathEvidence.find((candidate) => candidate !== path);
      const pathSignal = matchedOtherPath === undefined ? "Schema or migration path"
        : `Schema or migration path (${matchedOtherPath.length > 160 ? "see result for prior path" : codeSpan(matchedOtherPath)})`;
      const signals = [
        ...(pathEvidence.length > 0 ? [pathSignal] : []),
        ...(types.length > 0 ? ["Decoder or recovery name match"] : []),
      ];
      const evidence = types.slice(0, 2).map(({ name, side, decoderMentions }) => {
        const first = decoderMentions[0];
        return first === undefined ? "" : `${codeSpan(name)} (${side}) at ${codeSpan(first.file + ":" + first.line)}`;
      }).join("; ");
      const location = codeSpan(path) + " · " + codeSpan(coverage);
      lines.push(`| ${cellText(location.length > 180 ? "See result for path · " + coverage : location)} | ${cellText(signals.join("; "))} | ${cellText(evidence.length > 240 ? "See result for names and locations." : evidence || "—")} |`);
    }
    lines.push("", "The result record carries every measured row and matching location.");
  }
  if (report.limitations.length > 0) {
    lines.push("", ...report.limitations.slice(0, 3).map(({ reason }) => cellText(reason)));
    if (report.limitations.length > 3) lines.push("The result record carries the remaining limitations.");
  }
  lines.push("", "</details>");
  return lines.join("\n");
}
