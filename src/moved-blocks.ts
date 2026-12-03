import type { FileChange } from "./footprint.ts";
import type { DiffHunk } from "./hunks.ts";
import type { CommitId, TargetGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

export interface ChangedBlock {
  readonly path: string;
  readonly lines: readonly string[];
}

export interface MovedBlockFile {
  readonly path: string;
  readonly added: number;
  readonly removed: number;
  readonly sources: readonly string[];
}

const MIN_ALPHANUMERICS = 20;
const MAX_COMPARISONS = 2_000_000;

interface BlockPosition {
  readonly block: ChangedBlock;
  readonly offset: number;
}

export function matchMovedBlocks(
  removed: readonly ChangedBlock[], added: readonly ChangedBlock[],
): readonly MovedBlockFile[] | Failure {
  const starts = new Map<string, BlockPosition[]>();
  const characters = new Map<string, number>();
  for (const block of removed) {
    for (const [offset, line] of block.lines.entries()) {
      const locations = starts.get(line) ?? [];
      if (locations.length === 0) {
        starts.set(line, locations);
        characters.set(line, line.replace(/[^A-Za-z0-9]/g, "").length);
      }
      locations.push({ block, offset });
    }
  }
  const files = new Map<string, { added: number; removed: number; sources: Set<string> }>();
  const removedLines = new Map<ChangedBlock, Set<number>>();
  let comparisons = 0;
  function file(path: string) {
    const recorded = files.get(path) ?? { added: 0, removed: 0, sources: new Set<string>() };
    files.set(path, recorded);
    return recorded;
  }
  const exhausted = {
    code: "move.comparison_budget", reason: "The comparison limit was reached before the moved blocks could be resolved.",
  };
  for (const destination of added) {
    const seenAdded = new Set<number>();
    const sources = new Set<string>();
    const compared = new Map<ChangedBlock, Map<number, number>>();
    for (const [offset, line] of destination.lines.entries()) {
      for (const { block, offset: oldOffset } of starts.get(line) ?? []) {
        comparisons += 1;
        if (comparisons > MAX_COMPARISONS) return exhausted;
        const alignments = compared.get(block) ?? new Map<number, number>();
        const alignment = offset - oldOffset;
        if ((alignments.get(alignment) ?? 0) > offset) continue;
        let length = 0;
        let alphanumerics = 0;
        for (;;) {
          comparisons += 1;
          if (comparisons > MAX_COMPARISONS) return exhausted;
          const next = destination.lines[offset + length];
          if (next === undefined || next !== block.lines[oldOffset + length]) break;
          alphanumerics += characters.get(next) ?? 0;
          length += 1;
        }
        // A suffix of a run cannot add any positions or qualify with more characters.
        alignments.set(alignment, offset + length);
        compared.set(block, alignments);
        if (alphanumerics < MIN_ALPHANUMERICS) continue;
        const seenRemoved = removedLines.get(block) ?? new Set<number>();
        for (let index = 0; index < length; index += 1) {
          seenAdded.add(offset + index);
          seenRemoved.add(oldOffset + index);
        }
        removedLines.set(block, seenRemoved);
        sources.add(block.path);
      }
    }
    if (seenAdded.size > 0) {
      const recorded = file(destination.path);
      recorded.added += seenAdded.size;
      for (const source of sources) recorded.sources.add(source);
    }
  }
  for (const [block, lines] of removedLines) file(block.path).removed += lines.size;
  return [...files.entries()].sort(([left], [right]) => left < right ? -1 : left === right ? 0 : 1)
    .map(([path, counts]) => ({ path, added: counts.added, removed: counts.removed, sources: [...counts.sources].sort() }));
}

export interface MoveEvidence {
  readonly status: "available" | "partial" | "unavailable";
  readonly added: number;
  readonly removed: number;
  readonly files: readonly MovedBlockFile[];
  readonly unmeasured: readonly string[];
  readonly reason?: Failure;
}

const MAX_MOVE_FILES = 64;
const MAX_MOVE_LINES = 20_000;
const MAX_MOVE_FILE_BYTES = 512 * 1024;

function hunkBlocks(path: string, hunks: readonly DiffHunk[], text: string, side: "base" | "head"): readonly ChangedBlock[] | null {
  // Keep LF and the missing final LF distinct. The adapter preserves each byte.
  const lines = text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const blocks: ChangedBlock[] = [];
  for (const hunk of hunks) {
    const { start, count } = hunk[side];
    if (count === 0) continue;
    const records = lines.slice(start - 1, start - 1 + count);
    if (records.length !== count) return null;
    blocks.push({ path, lines: records });
  }
  return blocks;
}

export async function collectMovedBlocks(
  changes: readonly FileChange[], range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  git: Pick<TargetGitPort, "diffHunks" | "readComparableFile">, ambiguous: ReadonlySet<string>,
): Promise<MoveEvidence> {
  const eligible = changes.filter((change) => !change.binary && change.previousPath === undefined && change.added + change.removed > 0);
  const empty = { added: 0, removed: 0, files: [] };
  if (eligible.length === 0 || !eligible.some(({ added }) => added > 0) || !eligible.some(({ removed }) => removed > 0)) {
    return { ...empty, status: "available", unmeasured: [] };
  }
  if ("code" in range) return { ...empty, status: "unavailable", unmeasured: eligible.map(({ path }) => path), reason: range };
  const added: ChangedBlock[] = [];
  const removed: ChangedBlock[] = [];
  const unmeasured: string[] = [];
  let inspected = 0;
  let changedLines = 0;
  for (const change of eligible) {
    const { path } = change;
    if (ambiguous.has(path) || inspected >= MAX_MOVE_FILES || changedLines + change.added + change.removed > MAX_MOVE_LINES) {
      unmeasured.push(path);
      continue;
    }
    inspected += 1;
    changedLines += change.added + change.removed;
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      unmeasured.push(path);
      continue;
    }
    const baseText = change.removed === 0 ? "" : await git.readComparableFile(range.base, path, MAX_MOVE_FILE_BYTES);
    const headText = change.added === 0 ? "" : await git.readComparableFile(range.head, path, MAX_MOVE_FILE_BYTES);
    const base = typeof baseText === "string" ? hunkBlocks(path, hunks, baseText, "base") : null;
    const head = typeof headText === "string" ? hunkBlocks(path, hunks, headText, "head") : null;
    if (base === null || head === null) {
      unmeasured.push(path);
      continue;
    }
    removed.push(...base);
    added.push(...head);
  }
  if (unmeasured.length === eligible.length) return {
    ...empty, status: "unavailable", unmeasured,
    reason: { code: "move.paths_unavailable", reason: "Git provided no readable moved-block inputs within the scan limits." },
  };
  const files = matchMovedBlocks(removed, added);
  if ("code" in files) return { ...empty, status: "unavailable", unmeasured: eligible.map(({ path }) => path), reason: files };
  return {
    status: unmeasured.length === 0 ? "available" : "partial", files, unmeasured,
    added: files.reduce((total, file) => total + file.added, 0),
    removed: files.reduce((total, file) => total + file.removed, 0),
  };
}
