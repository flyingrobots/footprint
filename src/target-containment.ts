import type { FileChange } from "./footprint.ts";
import type { CommitId, TargetGitPort } from "./ports/index.ts";

export const TARGET_HISTORY_LIMIT = 24;
const ATTRIBUTION_FILE_LIMIT = 24;

export interface TargetContainment {
  readonly targetRef: string;
  readonly targetCommit: CommitId | null;
  readonly status: "contained" | "not_contained" | "unavailable" | "no_changes";
  readonly containedFiles: readonly string[];
  readonly unavailableFiles: readonly string[];
  readonly mergedPullRequests: readonly number[];
}

export function hasTargetAdditions(result: TargetContainment | undefined, additions: number): boolean {
  return result?.status === "contained" && additions > 0;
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
  for (const { head: { start, count } } of hunks) {
    for (let offset = 0; offset < count; offset++) {
      const line = headLines[start + offset - 1];
      if (line === undefined) return null;
      lines.push(line);
    }
  }
  return lines.length === file.added ? { kind: "added", lines } : null;
}

async function containsAt(git: TargetGitPort, commit: CommitId, file: FileChange, evidence: Evidence): Promise<Containment> {
  const target = await git.readComparableFile(commit, file.path);
  if (target !== null && typeof target !== "string") return "unavailable";
  if (evidence.kind === "deleted") return target === null ? "contained" : "not_contained";
  if (target === null) return "not_contained";
  if (file.previousPath !== undefined) {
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
  git: TargetGitPort, target: CommitId, file: FileChange, evidence: Evidence,
): Promise<number | null> {
  const history = await git.recentPathHistory(target, file, TARGET_HISTORY_LIMIT);
  if ("code" in history) return null;
  for (const entry of history) {
    if (entry.firstParent === null) return null;
    const previous = await containsAt(git, entry.firstParent, file, evidence);
    if (previous === "unavailable") return null;
    if (previous === "not_contained") {
      // A path-limited log can omit a commit. Verify both sides of the attributed transition.
      return entry.pullRequest !== null && await containsAt(git, entry.commit, file, evidence) === "contained"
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
  const base = { targetRef, targetCommit, containedFiles: [], unavailableFiles: [], mergedPullRequests: [] };
  if (files.length === 0) return { ...base, status: "no_changes" };
  if (range === null || targetCommit === null) {
    return { ...base, status: "unavailable", unavailableFiles: [...new Set(files.map((file) => file.path))] };
  }

  const contained: { file: FileChange; evidence: Evidence }[] = [];
  const unavailableFiles = new Set<string>();
  let missing = false;
  for (const file of files) {
    const evidence = ambiguousPaths.has(file.path) ? null : await changeEvidence(git, range, file);
    const result = evidence === null ? "unavailable" : await containsAt(git, targetCommit, file, evidence);
    if (result === "contained" && evidence !== null) contained.push({ file, evidence });
    if (result === "unavailable") unavailableFiles.add(file.path);
    if (result === "not_contained") missing = true;
  }
  const status = missing ? "not_contained" : unavailableFiles.size > 0 ? "unavailable" : "contained";
  const mergedPullRequests = new Set<number>();
  if (status === "contained") {
    for (const { file, evidence } of contained.slice(0, ATTRIBUTION_FILE_LIMIT)) {
      const pullRequest = await introducingMerge(git, targetCommit, file, evidence);
      if (pullRequest !== null) mergedPullRequests.add(pullRequest);
    }
  }
  return { targetRef, targetCommit, status, containedFiles: contained.map(({ file }) => file.path),
    unavailableFiles: [...unavailableFiles], mergedPullRequests: [...mergedPullRequests].sort((a, b) => a - b) };
}
