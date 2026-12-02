import type { CommitId, GhPort, MergedHistoryGit } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

export const MERGED_HISTORY_LIMIT = 64;

interface MergedPull {
  readonly number: number;
  readonly integrationCommit: CommitId;
  readonly sharedFiles: readonly string[];
}

export interface MergedTarget {
  readonly status: "complete" | "partial" | "unavailable";
  readonly mergeBase: CommitId | null;
  readonly targetCommit: CommitId | null;
  readonly pullRequests: readonly MergedPull[];
  readonly reason?: Failure;
}

/** Join the paths changed on the target with their verified GitHub pull requests. */
export async function mergedTarget(
  git: MergedHistoryGit, gh: GhPort | null, base: CommitId | null, target: CommitId | null,
  paths: readonly string[], targetBranch: () => Promise<string | null>,
  inputLimitation?: Failure, remoteRefusal?: Failure,
): Promise<MergedTarget> {
  const fixed = { mergeBase: base, targetCommit: target, pullRequests: [] };
  if (base === null || target === null) {
    return { ...fixed, status: "unavailable", reason: { code: "git.target_merge_base", reason: "The target and its merge base with the head could not both be resolved." } };
  }
  if (base === target || paths.length === 0) {
    return inputLimitation === undefined ? { ...fixed, status: "complete" } :
      { ...fixed, status: "partial", reason: inputLimitation };
  }
  if (remoteRefusal !== undefined) return { ...fixed, status: "unavailable", reason: remoteRefusal };
  if (gh === null) return { ...fixed, status: "unavailable", reason: { code: "gh.not_found", reason: "gh is not installed or not on PATH." } };
  const history = await git.relevantCommits(base, target, paths, MERGED_HISTORY_LIMIT + 1);
  if ("code" in history) return { ...fixed, status: "unavailable", reason: history };
  if (history.length === 0) {
    return inputLimitation === undefined ? { ...fixed, status: "complete" } :
      { ...fixed, status: "partial", reason: inputLimitation };
  }
  const repo = await gh.repository();
  if ("code" in repo) return { ...fixed, status: "unavailable", reason: repo };
  const branch = await targetBranch();

  const found = new Map<number, { integrationCommit: CommitId; sharedFiles: Set<string> }>();
  const integrationChecks = new Map<CommitId, boolean | Failure>();
  let reason = inputLimitation;
  for (const commit of history.slice(0, MERGED_HISTORY_LIMIT)) {
    const sharedPaths = await git.sharedPaths(commit, paths);
    if ("code" in sharedPaths) { reason ??= sharedPaths; continue; }
    if (sharedPaths.length === 0) continue;
    const pulls = await gh.remote.commitPullRequests(commit);
    if ("code" in pulls) { reason = pulls; break; }
    for (const pull of pulls) {
      const integration = pull.mergeCommit;
      if (integration === null || pull.baseRepository.toLowerCase() !== repo.nameWithOwner.toLowerCase() ||
        (branch !== null && pull.baseBranch !== branch)) continue;
      if (integration !== commit) {
        // A rebase merge's last commit can differ from the commit that changed a shared path.
        const present = integrationChecks.get(integration) ?? await git.hasIntegrationCommit(base, target, integration);
        integrationChecks.set(integration, present);
        if (typeof present !== "boolean") { reason ??= present; continue; }
        if (!present) continue;
      }
      const existing = found.get(pull.number);
      if (existing !== undefined && existing.integrationCommit !== integration) {
        reason ??= { code: "gh.inconsistent_integration", reason: "GitHub returned different integration commits for the same pull request." };
        continue;
      }
      const row = existing ?? { integrationCommit: integration, sharedFiles: new Set<string>() };
      for (const path of sharedPaths) row.sharedFiles.add(path);
      found.set(pull.number, row);
    }
  }
  if (history.length > MERGED_HISTORY_LIMIT) {
    reason ??= { code: "git.target_history_limit", reason: `Only the newest ${MERGED_HISTORY_LIMIT} relevant target commits were considered.` };
  }
  const pullRequests = [...found].map(([number, row]) => ({ number, integrationCommit: row.integrationCommit, sharedFiles: [...row.sharedFiles].sort() }));
  return { ...fixed, pullRequests, status: reason === undefined ? "complete" : "partial", ...(reason === undefined ? {} : { reason }) };
}
