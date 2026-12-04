// The open pull requests, through the GhPort. Everything this returns is a plain
// `{number, title, isDraft, files}` record for `src/overlap.ts` to compute over; gh runs, and its
// JSON is decoded, only in the adapter (src/adapters/gh.ts, flyingrobots/footprint#107).
//
// Two listings per run plus one paginated file list per pull request, all read-only (and, since
// flyingrobots/footprint#80, the repository gh lists from, which src/cli.ts asks for).
//
// The second listing binds each file list to a head commit (flyingrobots/footprint#56): GitHub
// gives file lists for whatever the head is when it answers, so a pull request whose head commit differs
// between the two listings, or is missing from the second, is marked `headMoved` and its symbol
// level is undetermined rather than computed from a commit its file list may not describe.
//
// `gh` missing, unauthenticated or rate-limited is a stated limitation, never an omitted section:
// an absent signal that reads as a clean signal is worse than no signal.

import { LIST_LIMIT, rangeMatches, underReview, type OverlapUnavailableCode, type PullRequest, type RangeHead } from "./overlap.ts";
import { pullStack, type PullStack } from "./stack.ts";
import type { CommitId, GhPort, GhRepository, GitIdentityPort, GitRef } from "./ports/index.ts";
import { fetchSourceFor } from "./merge.ts";

export interface PullsFailure {
  readonly code: OverlapUnavailableCode;
  readonly reason: string;
}

export interface Pulls {
  readonly pullRequests: readonly PullRequest[];
  /** The most recent branch metadata, independent of the earlier file snapshot. */
  readonly branchSnapshot: readonly ListedPullRequest[] | null;
  readonly limit: number;
}

export type PullsResult = Pulls | PullsFailure;

/** One pull request as one listing reports it: everything but its files and whether its head moved. */
export type ListedPullRequest = Omit<PullRequest, "files" | "headMoved">;

export function isFailure(r: PullsResult): r is PullsFailure {
  return "code" in r;
}

/**
 * List the open pull requests and their changed files. A file list that `gh` would not give is
 * `null`, which the computation reports as undetermined rather than treating as disjoint.
 */
export async function listOpenPullRequests(gh: GhPort, limit: number = LIST_LIMIT): Promise<PullsResult> {
  const rows = await gh.openPullRequests(limit);
  if ("code" in rows) return rows;

  const listedFirst: PullRequest[] = [];
  for (const row of rows) {
    listedFirst.push({
      number: row.number,
      title: row.title,
      isDraft: row.isDraft,
      files: await gh.changedFiles(row.number),
      ...(row.headCommit === undefined ? {} : { headCommit: row.headCommit }),
      ...(row.headBranch === undefined ? {} : { headBranch: row.headBranch }),
      ...(row.crossRepository === undefined ? {} : { crossRepository: row.crossRepository }),
      ...(row.baseBranch === undefined ? {} : { baseBranch: row.baseBranch }),
      ...(row.baseCommit === undefined ? {} : { baseCommit: row.baseCommit }),
    });
  }

  // Listed again, after the files: a head that is not the same commit both times did not
  // necessarily produce the file list. A second listing that fails confirms nothing, so every head
  // counts as moved; the file-level overlap is unaffected.
  const again = await gh.openPullRequests(limit);
  const branchSnapshot = "code" in again ? null : again;
  const heads = new Map(branchSnapshot?.map((row) => [row.number, row.headCommit]));
  const pullRequests = listedFirst.map((p) =>
    p.headCommit !== undefined && heads.get(p.number) === p.headCommit ? p : { ...p, headMoved: true },
  );
  return { pullRequests, branchSnapshot, limit };
}

/** Match the overlap's file snapshot and confirm stack identity in the later branch listing. */
export function pullContext(pulls: Pulls, head: RangeHead): {
  readonly self: number | null;
  readonly stack: PullStack | null;
  readonly draft?: boolean;
} {
  const self = underReview(pulls.pullRequests, head);
  const latest = pulls.branchSnapshot;
  if (self === null || latest === null) return { self, stack: null };

  const matches = rangeMatches(latest, head);
  const match = latest.find((pull) => pull.number === self);
  const exact = head.commit !== null && match?.headCommit === head.commit;
  const uncertainPeer = !exact && head.branch !== null && latest.some((pull) =>
    pull.headBranch === head.branch && pull.crossRepository === undefined);
  const alternate = head.upstreamBranch !== undefined && head.upstreamBranch !== head.branch;
  const branchAgrees = head.branch === null || (match?.crossRepository === false && match.headBranch !== undefined &&
    (match.headBranch === head.branch || (exact && match.headBranch === head.upstreamBranch)));
  const stack = matches.length === 1 && matches[0] === self && branchAgrees && !uncertainPeer && (!alternate || exact)
    ? pullStack(latest, self, latest.length >= pulls.limit)
    : null;
  const draft = exact && branchAgrees && matches.length === 1 && matches[0] === self ? match?.isDraft : undefined;
  return { self, stack, ...(draft === undefined ? {} : { draft }) };
}


export interface PinnedHead {
  readonly ref: string;
  readonly commit: CommitId | null;
  readonly symbolic: GitRef | null;
}

/** Capture the head's ref and commit before reading pull request metadata. */
export async function pinHead(git: GitIdentityPort, ref: string): Promise<PinnedHead> {
  const symbolic = await git.symbolicRef(ref);
  const commit = await git.resolve(symbolic?.ref ?? ref);
  return { ref, commit, symbolic };
}

export interface PullSource {
  readonly fetchFrom: string;
  readonly repositoryRemotes: readonly string[];
}

/** The repository gh lists pull requests from and the clone's remotes for it. */
export async function pullSource(gh: GhPort, git: GitIdentityPort): Promise<PullSource | undefined> {
  const repo = await gh.repository();
  return "code" in repo ? undefined : pullSourceFor(repo, git);
}

export async function pullSourceFor(repo: GhRepository, git: GitIdentityPort): Promise<PullSource> {
  const remotes = await git.remotes();
  const repositoryRemotes = remotes.filter((remote) => {
    const network = /^(?:https?|ssh|git):\/\/|^[^/:\s]+:(?!\/)/i.test(remote.url);
    return network && fetchSourceFor([remote], repo.nameWithOwner, repo.url) === remote.url;
  });
  return {
    fetchFrom: fetchSourceFor(remotes, repo.nameWithOwner, repo.url),
    repositoryRemotes: repositoryRemotes.map((remote) => remote.name),
  };
}

/** A pinned branch name identifies a pull request only for the repository gh listed. */
export async function rangeBranch(symbolic: GitRef | null, source: PullSource | undefined, git: GitIdentityPort): Promise<Pick<RangeHead, "branch" | "upstreamBranch">> {
  if (source === undefined || symbolic === null) return { branch: null };

  const mapped = await git.trackingBranch(symbolic.ref);
  if (mapped.kind === "mapped") {
    return { branch: source.repositoryRemotes.includes(mapped.remote) ? mapped.branch : null };
  }
  if (mapped.kind === "unconfirmed" || symbolic.kind !== "local") return { branch: null };

  const branch = symbolic.branch;
  const configured = await git.branchTracking(branch);
  if (configured.kind === "unavailable") return { branch: null };
  if (configured.kind === "unconfigured") return { branch: source.repositoryRemotes.includes("origin") ? branch : null };
  return source.repositoryRemotes.includes(configured.remote) ? { branch, upstreamBranch: configured.upstreamBranch } : { branch: null };
}
