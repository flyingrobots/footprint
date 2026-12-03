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
  const files = new Map<string, { added: number; removed: number; sources: Set<string> }>();
  const limitReached = {
    code: "move.comparison_budget", reason: "The comparison limit was reached before the moved blocks could be resolved.",
  };
  let comparisons = 0;

  function file(path: string) {
    const record = files.get(path) ?? { added: 0, removed: 0, sources: new Set<string>() };
    files.set(path, record);
    return record;
  }

  function measure(observed: readonly ChangedBlock[], opposite: readonly ChangedBlock[], side: "added" | "removed"): boolean {
    const starts = new Map<string, BlockPosition[]>();
    for (const block of opposite) {
      for (const [offset, line] of block.lines.entries()) {
        const positions = starts.get(line);
        if (positions === undefined) starts.set(line, [{ block, offset }]);
        else positions.push({ block, offset });
      }
    }
    for (const block of observed) {
      const weights = block.lines.map((line) => line.replace(/[^A-Za-z0-9]/g, "").length);
      let offset = 0;
      while (offset < block.lines.length) {
        const line = block.lines[offset];
        let candidates = line === undefined ? [] : starts.get(line) ?? [];
        if (candidates.length === 0) {
          offset += 1;
          continue;
        }
        let length = 1;
        let weight = weights[offset] ?? 0;
        while (offset + length < block.lines.length) {
          const next = block.lines[offset + length];
          comparisons += candidates.length;
          if (comparisons > MAX_COMPARISONS) return false;
          const extended = candidates.filter((candidate) => candidate.block.lines[candidate.offset + length] === next);
          if (extended.length === 0) break;
          candidates = extended;
          weight += weights[offset + length] ?? 0;
          length += 1;
        }
        comparisons += candidates.length;
        if (comparisons > MAX_COMPARISONS) return false;
        if (weight < MIN_ALPHANUMERICS) {
          offset += 1;
          continue;
        }
        file(block.path)[side] += length;
        for (const { block: candidate } of candidates) {
          const from = side === "added" ? candidate.path : block.path;
          const to = side === "added" ? block.path : candidate.path;
          file(to).sources.add(from);
        }
        offset += length;
      }
    }
    return true;
  }

  // Compare line text as Git's move detector does. The final LF is a separator,
  // so a missing EOF LF has no effect. Preserve carriage returns and all other bytes.
  const lineText = ({ path, lines }: ChangedBlock): ChangedBlock =>
    ({ path, lines: lines.map((line) => line.endsWith("\n") ? line.slice(0, -1) : line) });
  const oldBlocks = removed.map(lineText);
  const newBlocks = added.map(lineText);
  // The sides are counted independently. An accepted block fixes that side's boundary.
  if (!measure(newBlocks, oldBlocks, "added") || !measure(oldBlocks, newBlocks, "removed")) return limitReached;
  return [...files.entries()].filter(([, counts]) => counts.added + counts.removed > 0).sort(([left], [right]) => left < right ? -1 : left === right ? 0 : 1)
    .map(([path, counts]) => ({ path, added: counts.added, removed: counts.removed, sources: counts.added === 0 ? [] : [...counts.sources].sort() }));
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
  // Split into Git hunk positions without dropping a final unterminated line.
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
    const baseText = change.removed === 0 ? "" : await git.readComparableFile(range.base, path, MAX_MOVE_FILE_BYTES);
    if (typeof baseText !== "string") {
      unmeasured.push(path);
      continue;
    }
    const headText = change.added === 0 ? "" : await git.readComparableFile(range.head, path, MAX_MOVE_FILE_BYTES);
    if (typeof headText !== "string") {
      unmeasured.push(path);
      continue;
    }
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      unmeasured.push(path);
      continue;
    }
    const base = hunkBlocks(path, hunks, baseText, "base");
    const head = hunkBlocks(path, hunks, headText, "head");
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
