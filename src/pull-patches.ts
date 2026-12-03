import { rangeMatches, type RangeHead } from "./overlap.ts";
import { comparePatchEvidence, type PatchComparison, type PatchEvidence, type PatchRange } from "./patch-comparison.ts";
import type { PatchGitPort } from "./ports/patch.ts";
import type { Pulls, PullsResult } from "./pulls.ts";
import { FULL_COMMIT } from "./remote.ts";
import type { Failure } from "./symbols.ts";

export const PATCH_LIMITS = { peers: 8, commits: 12, bytes: 256 * 1024 } as const;

interface PatchLimits {
  readonly peers: number;
  readonly commits: number;
  readonly bytes: number;
}

interface PinnedPullPatch {
  readonly number: number;
  readonly baseTip: string;
  readonly head: string;
}

export interface PullPatchComparisons {
  readonly limits: PatchLimits;
  readonly subject: PatchRange | Failure;
  readonly listing: Failure | null;
  readonly listingTruncated: boolean;
  readonly possibleSubjects: readonly number[];
  readonly comparisons: readonly { readonly number: number; readonly baseTip: string; readonly patch: PatchComparison }[];
  readonly skipped: readonly { readonly number: number; readonly reason: Failure }[];
}

type PatchReads = PatchGitPort & {
  /** Make the exact peer head available under the existing fetch budget and find its merge base. */
  peerRange(pull: PinnedPullPatch): Promise<PatchRange | Failure>;
};

function listingEvidence(pulls: Pulls, subjectHead: RangeHead) {
  const first = new Map(pulls.pullRequests.map((row) => [row.number, row]));
  const latest = new Map((pulls.branchSnapshot ?? []).map((row) => [row.number, row]));
  const possibleSubjects = [...new Set([
    ...rangeMatches(pulls.pullRequests, subjectHead), ...rangeMatches(pulls.branchSnapshot ?? [], subjectHead),
  ])].sort((a, b) => a - b);
  const subjects = new Set(possibleSubjects);
  const peers = [...new Set([...first.keys(), ...latest.keys()])].filter((number) => !subjects.has(number)).sort((a, b) => a - b);
  return { first, latest, peers, possibleSubjects };
}

async function patchEvidence(reads: PatchGitPort, range: PatchRange, limit: number): Promise<PatchEvidence> {
  const history = await reads.commitRanges(range, limit);
  const complete = await reads.patchId(range.base, range.head);
  if ("code" in history) return { range, commits: history, complete };
  const entries: { commit: string; patch: Awaited<ReturnType<PatchGitPort["patchId"]>> }[] = [];
  for (const entry of history.entries) {
    if ("unavailable" in entry) {
      entries.push({ commit: entry.commit, patch: entry.unavailable });
      continue;
    }
    const { commit, parent } = entry;
    const patch = parent === range.base && commit === range.head ? complete : await reads.patchId(parent, commit);
    entries.push({ commit, patch });
  }
  return { range, commits: { entries, limited: history.limited }, complete };
}

export function unavailablePullPatchComparisons(
  subject: PatchRange | Failure, reason: Failure, limits: PatchLimits = PATCH_LIMITS,
): PullPatchComparisons {
  return { limits, subject, listing: reason, listingTruncated: false, possibleSubjects: [], comparisons: [], skipped: [] };
}

export async function readPullPatchComparisons(
  reads: PatchReads, pulls: PullsResult, subjectHead: RangeHead, subject: PatchRange | Failure,
  limits: PatchLimits = PATCH_LIMITS,
): Promise<PullPatchComparisons> {
  const result = { limits, subject };
  if ("code" in pulls) {
    return unavailablePullPatchComparisons(subject, pulls, limits);
  }
  const { first, latest, peers, possibleSubjects } = listingEvidence(pulls, subjectHead);
  const listingTruncated = pulls.pullRequests.length >= pulls.limit || latest.size >= pulls.limit;
  const comparisons: PullPatchComparisons["comparisons"][number][] = [];
  const skipped: PullPatchComparisons["skipped"][number][] = [];
  let measuredSubject: PatchEvidence | undefined;
  let attempted = 0;
  for (const number of peers) {
    const peer = first.get(number);
    const observed = latest.get(number);
    const { headCommit, baseCommit } = peer ?? {};
    if ("code" in subject) {
      skipped.push({ number, reason: subject });
      continue;
    }
    if (headCommit === undefined || baseCommit === undefined || peer?.headMoved === true ||
      !FULL_COMMIT.test(headCommit) || !FULL_COMMIT.test(baseCommit) ||
      observed?.headCommit !== headCommit || observed.baseCommit !== baseCommit) {
      skipped.push({ number, reason: {
        code: "gh.patch_basis_unconfirmed", reason: "The two PR listings did not confirm the same base and head commits.",
      } });
      continue;
    }
    if (attempted >= limits.peers) {
      skipped.push({ number, reason: {
        code: "git.patch_peer_budget", reason: "The pull request comparison limit was reached.",
      } });
      continue;
    }

    attempted++;
    const range = await reads.peerRange({ number, baseTip: baseCommit, head: headCommit });
    if ("code" in range) {
      skipped.push({ number, reason: range });
      continue;
    }
    measuredSubject ??= await patchEvidence(reads, subject, limits.commits);
    const other = await patchEvidence(reads, range, limits.commits);
    comparisons.push({ number, baseTip: baseCommit, patch: comparePatchEvidence(measuredSubject, other) });
  }
  return { ...result, listing: null, listingTruncated, possibleSubjects, comparisons, skipped };
}
