import type { FileChange } from "./footprint.ts";
import type { CommitId, TargetGitPort } from "./ports/index.ts";

export const TARGET_HISTORY_LIMIT = 24;
const ATTRIBUTION_FILE_LIMIT = 24;

export interface TargetContainment {
  readonly targetRef: string;
  readonly targetCommit: CommitId | null;
  readonly comparedRange: Comparison | null;
  readonly status: "contained" | "not_contained" | "unavailable" | "no_changes";
  readonly containedFiles: readonly string[];
  readonly unavailableFiles: readonly string[];
  readonly mergedPullRequests: readonly number[];
  readonly addedLines: {
    readonly status: "matched" | "missing" | "unavailable" | "no_additions";
    readonly matchedPaths: readonly string[];
    readonly unavailablePaths: readonly string[];
    readonly introducingPullRequests: readonly number[];
  };
}

export function hasTargetAdditions(result: TargetContainment | undefined): result is TargetContainment & {
  readonly targetCommit: CommitId;
  readonly comparedRange: Comparison;
} {
  return result?.addedLines.status === "matched" && result.targetCommit !== null && result.comparedRange !== null;
}

type Comparison = { readonly base: CommitId; readonly head: CommitId };
type Evidence = { readonly kind: "added"; readonly lines: readonly string[] } | { readonly kind: "deleted" };
type Containment = "contained" | "not_contained" | "unavailable";

// Include the delimiter so a final line without a newline cannot match a terminated line.
function linesOf(content: string): readonly string[] {
  return content.match(/[^\n]*\n|[^\n]+$/g) ?? [];
}

async function changeEvidence(git: TargetGitPort, range: Comparison, file: FileChange): Promise<Evidence | null> {
  if (file.binary) return null;
  const head = await git.readComparableFile(range.head, file.path);
  if (head === null && file.added === 0) {
    const base = await git.readComparableFile(range.base, file.previousPath ?? file.path);
    return typeof base === "string" ? { kind: "deleted" } : null;
  }
  if (typeof head !== "string" || file.added === 0) return null;
  const hunks = await git.diffHunks(range.base, range.head, file);
  if ("code" in hunks) return null;
  const headLines = linesOf(head);
  const lines: string[] = [];
  let end = 0;
  for (const { head: { start, count } } of hunks) {
    if (count === 0) continue;
    if (start <= end || start + count - 1 > headLines.length) return null;
    end = start + count - 1;
    for (let offset = 0; offset < count; offset++) {
      const line = headLines[start + offset - 1];
      if (line === undefined) return null;
      lines.push(line);
    }
  }
  return lines.length === file.added ? { kind: "added", lines } : null;
}

async function containsAt(
  git: TargetGitPort, commit: CommitId, file: FileChange, evidence: Evidence, additionsOnly = false,
): Promise<Containment> {
  const target = await git.readComparableFile(commit, file.path);
  if (target !== null && typeof target !== "string") return "unavailable";
  if (evidence.kind === "deleted") return target === null ? "contained" : "not_contained";
  if (target === null) return "not_contained";
  if (!additionsOnly && file.previousPath !== undefined) {
    const previous = await git.readComparableFile(commit, file.previousPath);
    if (typeof previous === "string") return "not_contained";
    if (previous !== null) return "unavailable";
  }
  let next = 0;
  for (const line of linesOf(target)) {
    if (line === evidence.lines[next]) next++;
    if (next === evidence.lines.length) return "contained";
  }
  return "not_contained";
}

async function introducingMerge(
  git: TargetGitPort, target: CommitId, file: FileChange, evidence: Evidence, additionsOnly = false,
): Promise<number | null> {
  const history = await git.recentPathHistory(target, file, TARGET_HISTORY_LIMIT);
  if ("code" in history) return null;
  for (const entry of history) {
    if (entry.firstParent === null) return null;
    const previous = await containsAt(git, entry.firstParent, file, evidence, additionsOnly);
    if (previous === "unavailable") return null;
    if (previous === "not_contained") {
      // A path-limited log can omit a commit. Verify both sides of the attributed transition.
      return entry.pullRequest !== null && await containsAt(git, entry.commit, file, evidence, additionsOnly) === "contained"
        ? entry.pullRequest
        : null;
    }
  }
  return null;
}

/** Compare added lines from the diff with the pinned target tip, independently of the worktree. */
export async function targetContainment(
  git: TargetGitPort, range: Comparison | null, targetRef: string, targetCommit: CommitId | null,
  files: readonly FileChange[], ambiguousPaths: ReadonlySet<string>,
): Promise<TargetContainment> {
  const base = { targetRef, targetCommit, comparedRange: range, containedFiles: [], unavailableFiles: [], mergedPullRequests: [] };
  const addedPaths = [...new Set(files.filter(({ added, binary }) => added > 0 || binary).map(({ path }) => path))];
  const emptyAdditions = { matchedPaths: [], unavailablePaths: [], introducingPullRequests: [] };
  if (files.length === 0) return { ...base, status: "no_changes", addedLines: { ...emptyAdditions, status: "no_additions" } };
  if (range === null || targetCommit === null) {
    return {
      ...base, status: "unavailable", unavailableFiles: [...new Set(files.map((file) => file.path))],
      addedLines: {
        ...emptyAdditions,
        status: addedPaths.length === 0 ? "no_additions" : "unavailable",
        unavailablePaths: addedPaths,
      },
    };
  }

  const contained: { file: FileChange; evidence: Evidence }[] = [];
  const unavailableFiles = new Set<string>();
  let missing = false;
  const matchedAdditions: { file: FileChange; evidence: Extract<Evidence, { kind: "added" }> }[] = [];
  const unavailableAdditions = new Set<string>();
  let missingAddition = false;
  for (const file of files) {
    const evidence = ambiguousPaths.has(file.path) ? null : await changeEvidence(git, range, file);
    const result = evidence === null ? "unavailable" : await containsAt(git, targetCommit, file, evidence);
    if (result === "contained" && evidence !== null) contained.push({ file, evidence });
    if (result === "unavailable") unavailableFiles.add(file.path);
    if (result === "not_contained") missing = true;
    if (file.added === 0 && !file.binary) continue;
    const added = evidence?.kind === "added" && file.previousPath !== undefined
      ? await containsAt(git, targetCommit, file, evidence, true)
      : result;
    if (added === "contained" && evidence?.kind === "added") matchedAdditions.push({ file, evidence });
    if (added === "unavailable") unavailableAdditions.add(file.path);
    if (added === "not_contained") missingAddition = true;
  }
  const status = missing ? "not_contained" : unavailableFiles.size > 0 ? "unavailable" : "contained";
  const mergedPullRequests = new Set<number>();
  const historyByPath = new Map<string, number | null>();
  if (status === "contained") {
    for (const { file, evidence } of contained.slice(0, ATTRIBUTION_FILE_LIMIT)) {
      const pullRequest = await introducingMerge(git, targetCommit, file, evidence);
      if (pullRequest !== null) mergedPullRequests.add(pullRequest);
      if (file.previousPath === undefined && evidence.kind === "added") historyByPath.set(file.path, pullRequest);
    }
  }
  const addedStatus = unavailableAdditions.size > 0 ? "unavailable"
    : missingAddition ? "missing"
    : matchedAdditions.length > 0 ? "matched"
    : "no_additions";
  const introducingPullRequests = new Set<number>();
  if (addedStatus === "matched") {
    for (const { file, evidence } of matchedAdditions.slice(0, ATTRIBUTION_FILE_LIMIT)) {
      const recorded = historyByPath.get(file.path);
      const pullRequest = recorded === undefined ? await introducingMerge(git, targetCommit, file, evidence, true) : recorded;
      if (pullRequest !== null) introducingPullRequests.add(pullRequest);
    }
  }
  return {
    targetRef, targetCommit, comparedRange: range, status, containedFiles: contained.map(({ file }) => file.path),
    unavailableFiles: [...unavailableFiles], mergedPullRequests: [...mergedPullRequests].sort((a, b) => a - b),
    addedLines: {
      status: addedStatus,
      matchedPaths: matchedAdditions.map(({ file }) => file.path),
      unavailablePaths: [...unavailableAdditions],
      introducingPullRequests: [...introducingPullRequests].sort((a, b) => a - b),
    },
  };
}
