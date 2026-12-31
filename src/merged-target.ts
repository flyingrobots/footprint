import type { CommitId, GhPort, GhRepository, MergedHistoryGit } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

export const MERGED_HISTORY_LIMIT = 64;

interface MergedPull {
  readonly number: number;
  readonly baseBranch: string;
  readonly integrationCommit: CommitId;
  readonly sharedFiles: readonly string[];
}

export interface MergedTarget {
  readonly status: "complete" | "partial" | "unavailable";
  readonly mergeBase: CommitId | null;
  readonly targetCommit: CommitId | null;
  readonly targetRef: string;
  readonly targetBranch: string | null;
  readonly repository: string | null;
  readonly pullRequests: readonly MergedPull[];
  readonly reason?: Failure;
  /** Independent limits retained when a shared read refusal is the primary reason. */
  readonly otherLimitations?: readonly Failure[];
}

/** Join the paths changed on the target with their verified GitHub pull requests. */
export async function mergedTarget(
  git: MergedHistoryGit, gh: GhPort | null, base: CommitId | null, target: CommitId | null,
  targetRef: string, paths: readonly string[], targetBranch: (repo: GhRepository) => Promise<string | null | Failure>,
  inputLimitation?: Failure,
): Promise<MergedTarget> {
  const fixed = { mergeBase: base, targetCommit: target, targetRef, targetBranch: null, repository: null, pullRequests: [] };
  if (base === null || target === null) {
    return { ...fixed, status: "unavailable", reason: { code: "git.target_merge_base", reason: "The target and its merge base with the head could not both be resolved." } };
  }
  if (base === target || paths.length === 0) {
    return inputLimitation === undefined ? { ...fixed, status: "complete" } :
      { ...fixed, status: "partial", reason: inputLimitation };
  }

  const history = await git.history(base, target, paths);
  if ("code" in history) return { ...fixed, status: "unavailable", reason: history };
  const limitations = new Map<string, Failure>();
  function record(failure: Failure): void {
    if (!limitations.has(failure.code)) limitations.set(failure.code, failure);
  }
  function coverageReason(primary: Failure | undefined): Failure | undefined {
    if (primary === undefined) return undefined;
    const notes = [...limitations.values()].filter((failure) => failure.reason !== primary.reason);
    if (notes.length === 0) return primary;
    return { ...primary, reason: [primary.reason, ...notes.map((failure) => failure.reason)].join(" ") };
  }
  if (inputLimitation !== undefined) record(inputLimitation);
  if (history.scanLimited) {
    record({ code: "git.target_scan_limit", reason: "Git reached its limit for path-matched history before exact pathname filtering was complete." });
  }
  if (history.entries.length > MERGED_HISTORY_LIMIT) {
    record({ code: "git.target_history_limit", reason: `Only the newest ${MERGED_HISTORY_LIMIT} target commits with exact shared paths were considered.` });
  }
  if (history.entries.length === 0) {
    const reason = coverageReason(limitations.values().next().value);
    return reason === undefined ? { ...fixed, status: "complete" } :
      { ...fixed, status: "partial", reason };
  }
  if (gh === null) return { ...fixed, status: "unavailable", reason: { code: "gh.not_found", reason: "gh is not installed or not on PATH." } };
  const refusal = gh.rateLimit();
  if (refusal !== null) return { ...fixed, status: "unavailable", reason: refusal };
  const repo = await gh.repository();
  if ("code" in repo) return { ...fixed, status: "unavailable", reason: repo };
  const branch = await targetBranch(repo);
  const scoped = { ...fixed, repository: repo.nameWithOwner };
  if (branch !== null && typeof branch !== "string") return { ...scoped, status: "unavailable", reason: branch };

  const found = new Map<number, { baseBranch: string; integrationCommit: CommitId; sharedFiles: Set<string> }>();
  let stopped: Failure | undefined;
  for (const { commit, sharedFiles } of history.entries.slice(0, MERGED_HISTORY_LIMIT)) {
    const pulls = await gh.remote.commitPullRequests(commit);
    if ("code" in pulls) { stopped = pulls; break; }
    for (const pull of pulls) {
      if (pull.baseRepository.toLowerCase() !== repo.nameWithOwner.toLowerCase() ||
        (branch !== null && pull.baseBranch !== branch)) continue;
      const integration = pull.mergeCommit;
      if (integration === null) {
        record({ code: "gh.integration_unavailable", reason: `GitHub did not give a verified integration commit for #${pull.number}.` });
        continue;
      }
      if (integration !== commit) {
        // A rebase merge's last commit can differ from the commit touching a shared path.
        const present = await git.hasIntegrationCommit(base, target, commit, integration);
        if (typeof present !== "boolean") { record(present); continue; }
        if (!present) continue;
      }
      const existing = found.get(pull.number);
      if (existing !== undefined && (existing.integrationCommit !== integration || existing.baseBranch !== pull.baseBranch)) {
        record({ code: "gh.inconsistent_integration", reason: "GitHub returned inconsistent integration data for the same pull request." });
        continue;
      }
      const row = existing ?? { baseBranch: pull.baseBranch, integrationCommit: integration, sharedFiles: new Set<string>() };
      for (const path of sharedFiles) row.sharedFiles.add(path);
      found.set(pull.number, row);
    }
  }
  const pullRequests = [...found].map(([number, row]) => ({
    number, baseBranch: row.baseBranch, integrationCommit: row.integrationCommit, sharedFiles: [...row.sharedFiles].sort(),
  }));
  const reason = coverageReason(stopped ?? limitations.values().next().value);
  return { ...scoped, targetBranch: branch, pullRequests, status: reason === undefined ? "complete" : "partial",
    ...(stopped?.code === "gh.budget_spent" && limitations.size ? { otherLimitations: [...limitations.values()] } : {}),
    ...(reason === undefined ? {} : { reason }) };
}
