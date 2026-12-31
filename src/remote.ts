// Read-only GitHub API fallback for the symbol level (flyingrobots/footprint#55).
//
// A pull request's head (or base) commit is often not in the local clone: a fork's head in CI, any
// pull request nobody fetched. footprint fetches a missing head read-only first
// (flyingrobots/footprint#80); when it cannot (`--no-fetch`, a failed fetch, the fetch budget spent,
// or a missing base, which is never fetched), the symbol level reads that side over the GitHub API:
// a compare of two commit ids, and a file's contents at a commit id.
//
// The compare of two commit ids is exact: its merge base is the merge base, and each file's patch
// is the diff from that merge base to the head, the same comparison `git diff <merge-base> <head>`
// makes locally. (`gh pr diff` is not used: it diffs against the pull request's *current* merge
// base, which can differ from the one the commits pin, flyingrobots/footprint#55.) The contents are
// read at the merge base and at the head, by commit id, never a branch name.
//
// The gh adapter makes the calls and decodes them (src/adapters/gh-remote.ts, flyingrobots/
// footprint#107). This module holds the rules over them: a revision that is not a full commit id
// is never asked for, each distinct read is made once, at most a budget of reads per run, and none
// after a rate limit, since each would only fail the same way. Whatever cannot be tied to exact
// commits is a failure with a code, never an empty answer.

import type { Failure, SymbolFailure } from "./symbols.ts";
import type { PullDates } from "./pull-timeline.ts";
import type { IssueSearchPage, IssueSearchPort } from "./open-issue-mentions.ts";
import type { PullRoleDetails } from "./pull-contacts.ts";

/** Shared cap on evidence reads, including registry requests. */
export const REMOTE_BUDGET = 32;
/** Each call is stopped after this long. */
export const REMOTE_TIMEOUT_MS = 20_000;
/** Contents larger than this are not read; the file is undetermined. */
export const MAX_CONTENT_BYTES = 1024 * 1024;
/** A full commit id, SHA-1 or SHA-256. */
export const FULL_COMMIT = /^[0-9a-f]{40}([0-9a-f]{24})?$/;

/** A compare, read as the merge base it pins and each file's patch (or why it has none). */
export interface RemoteCompare {
  readonly mergeBase: string;
  readonly patches: ReadonlyMap<string, string | SymbolFailure>;
}

export interface CommitPullRequest {
  readonly number: number;
  readonly baseRepository: string;
  readonly baseBranch: string;
  readonly mergeCommit: string | null;
}

export interface IssueReference {
  readonly repository: string;
  readonly number: number;
}

export interface PullIssueLinks {
  readonly references: readonly IssueReference[];
  readonly dates?: PullDates;
  readonly closing: readonly IssueReference[];
  readonly truncated?: boolean;
  readonly roles?: PullRoleDetails;
}

export interface LinkedIssueDetails {
  readonly state: "open" | "closed";
  readonly identity?: IssueReference;
  readonly blockedBy?: readonly string[];
  readonly dependencyFailure?: Failure;
}

export const ISSUE_BATCH_SIZE = 32;
export const MAX_ISSUE_NUMBER = 2147483647; // GraphQL Int
export type IssueRead = LinkedIssueDetails | null | Failure;
export type LinkedIssueBatch = ReadonlyMap<number, IssueRead>;

export interface Remote extends IssueSearchPort {
  compare(base: string, head: string): Promise<RemoteCompare | SymbolFailure>;
  content(sha: string, path: string): Promise<string | SymbolFailure>;
  commitPullRequests(commit: string): Promise<readonly CommitPullRequest[] | Failure>;
  pullIssueLinks(number: number): Promise<PullIssueLinks | Failure>;
  linkedIssues(repository: string, numbers: readonly number[]): Promise<LinkedIssueBatch | Failure>;
  rateLimit(): Failure<"gh.rate_limited"> | null;
  recordRateLimit(failure: Failure): void;
  stats(): { readonly calls: number; readonly budget: number; readonly timeoutMs: number };
}

/** The unbounded reads an adapter answers; `boundedRemote` adds the budget, the cache and the rate-limit stop. */
export interface RemoteApi {
  compare(base: string, head: string): Promise<RemoteCompare | SymbolFailure>;
  content(sha: string, path: string): Promise<string | SymbolFailure>;
  commitPullRequests(commit: string): Promise<readonly CommitPullRequest[] | Failure>;
  pullIssueLinks?(number: number): Promise<PullIssueLinks | Failure>;
  linkedIssues?(repository: string, numbers: readonly number[]): Promise<LinkedIssueBatch | Failure>;
  searchOpenIssues?(repository: string, term: string): Promise<IssueSearchPage | Failure>;
  readonly timeoutMs: number;
}

const reserves = { tests: 2, symbols: 3, patches: 1, merged: 1, pulls: 4, issues: 4, search: 4, registry: 2 };
type Consumer = keyof typeof reserves;
export interface RemoteUsage {
  readonly limit: number;
  readonly used: number;
  readonly refused: boolean;
  readonly failed: boolean;
  readonly counts: Readonly<typeof reserves>;
}

export interface RemoteAllowance {
  readonly limit: number;
  tryRead(consumer: Consumer): boolean;
  /** A granted read failed to return usable evidence. */
  recordFailure(): void;
  finish(...consumers: Consumer[]): void;
  usage(): RemoteUsage;
}

export function remoteAllowance(limit: number = REMOTE_BUDGET): RemoteAllowance {
  let used = 0;
  let refused = false;
  let failed = false;
  const counts = { tests: 0, symbols: 0, patches: 0, merged: 0, pulls: 0, issues: 0, search: 0, registry: 0 };
  // Tiny explicit budgets used by single-reader callers cannot hold the run's reserves.
  const remaining = limit >= REMOTE_BUDGET ? { ...reserves } : { ...counts };
  let reserved = Object.values(remaining).reduce((sum, n) => sum + n, 0);
  return {
    limit,
    tryRead(consumer) {
      if (remaining[consumer] > 0) {
        remaining[consumer]--;
        reserved--;
      } else if (used + reserved >= limit) {
        refused = true;
        return false;
      }
      counts[consumer]++;
      used++;
      return true;
    },
    finish(...consumers) {
      for (const consumer of consumers) {
        reserved -= remaining[consumer];
        remaining[consumer] = 0;
      }
    },
    recordFailure() { failed = true; },
    usage: () => ({ limit, used, refused, failed, counts: { ...counts } }),
  };
}

/** How a compare is named in a reason. */
export function compareLabel(base: string, head: string): string {
  return `the compare ${base.slice(0, 12)}...${head.slice(0, 12)}`;
}

/** How a contents read is named in a reason. */
export function contentLabel(sha: string, path: string): string {
  return `${path} at ${sha.slice(0, 12)}`;
}

function isRateLimit(failure: Failure): failure is Failure<"gh.rate_limited"> {
  return failure.code === "gh.rate_limited";
}

/**
 * The remote reader over an adapter's reads, bounded like the outline calls: `budget` calls per
 * run (counted when started, cached by request), each under the adapter's deadline. After a rate
 * limit no further call is made.
 */
export function boundedRemote(api: RemoteApi, opts: { budget?: number; allowance?: RemoteAllowance } = {}): Remote {
  const allowance = opts.allowance ?? remoteAllowance(opts.budget);
  const budget = allowance.limit;
  let calls = 0;
  let limited: Failure<"gh.rate_limited"> | null = null;
  const compares = new Map<string, Promise<RemoteCompare | SymbolFailure>>();
  const contents = new Map<string, Promise<string | SymbolFailure>>();
  const pullRequests = new Map<string, Promise<readonly CommitPullRequest[] | Failure>>();
  const issueLinks = new Map<number, Promise<PullIssueLinks | Failure>>();
  const linkedIssues = new Map<string, Promise<LinkedIssueBatch | Failure>>();
  const issueSearches = new Map<string, Promise<IssueSearchPage | Failure>>();

  /** Why no call may be made for `what` now, or null when one may; a call allowed is counted. */
  const refused = (consumer: Consumer, what: string): Failure<"gh.rate_limited" | "gh.budget_spent"> | null => {
    if (limited !== null) return limited;
    if (!allowance.tryRead(consumer)) {
      const reason = budget < REMOTE_BUDGET
        ? `the run's budget of ${budget} gh api call${budget === 1 ? "" : "s"} was spent before ${what} was read`
        : "No remote reads remained available for " + consumer + ".";
      return { code: "gh.budget_spent", reason };
    }
    calls += 1;
    return null;
  };
  const recordRateLimit = (failure: Failure): void => {
    if (isRateLimit(failure)) limited ??= failure;
  };

  const note = <T extends Failure>(failure: T): T => {
    allowance.recordFailure();
    recordRateLimit(failure);
    return failure;
  };

  return {
    compare: (base, head) => {
      if (!FULL_COMMIT.test(base) || !FULL_COMMIT.test(head)) return Promise.resolve({ code: "gh.compare_unpinned", reason: "the base or head is not a full commit id, so the compare is not pinned to exact commits" });
      const key = `${base}\0${head}`;
      let p = compares.get(key);
      if (p === undefined) {
        p = (async () => {
          const no = refused("symbols", compareLabel(base, head));
          if (no !== null) return no;
          const r = await api.compare(base, head);
          return "code" in r ? note(r) : r;
        })();
        compares.set(key, p);
      }
      return p;
    },
    content: (sha, path) => {
      if (!FULL_COMMIT.test(sha)) return Promise.resolve({ code: "gh.compare_unpinned", reason: "the revision is not a full commit id, so its content is not pinned" });
      const key = `${sha}\0${path}`;
      let p = contents.get(key);
      if (p === undefined) {
        p = (async () => {
          const no = refused("symbols", contentLabel(sha, path));
          if (no !== null) return no;
          const r = await api.content(sha, path);
          return typeof r === "string" ? r : note(r);
        })();
        contents.set(key, p);
      }
      return p;
    },
    commitPullRequests: (commit) => {
      if (!FULL_COMMIT.test(commit)) return Promise.resolve({ code: "gh.commit_unpinned", reason: "The commit is not pinned to a full object ID." });
      let request = pullRequests.get(commit);
      if (request === undefined) {
        request = (async () => {
          const no = refused("merged", `pull requests associated with ${commit.slice(0, 12)}`);
          if (no !== null) return no;
          const result = await api.commitPullRequests(commit);
          return "code" in result ? note(result) : result;
        })();
        pullRequests.set(commit, request);
      }
      return request;
    },
    pullIssueLinks(number) {
      const existing = issueLinks.get(number);
      if (existing !== undefined) return existing;
      const request = (async () => {
        if (api.pullIssueLinks === undefined) return { code: "gh.remote_failed", reason: "The GitHub adapter cannot read pull request links." };
        const no = refused("pulls", "linked issues on pull request #" + number);
        if (no !== null) return no;
        const result = await api.pullIssueLinks(number);
        return "code" in result ? note(result) : result;
      })();
      issueLinks.set(number, request);
      return request;
    },
    linkedIssues(repository, numbers) {
      const key = repository.toLowerCase() + "#" + numbers.join(",");
      const existing = linkedIssues.get(key);
      if (existing !== undefined) return existing;
      const request = (async () => {
        if (api.linkedIssues === undefined) return { code: "gh.remote_failed", reason: "The GitHub adapter cannot read linked issues." };
        const no = refused("issues", "issues " + key);
        if (no !== null) return no;
        const result = await api.linkedIssues(repository, numbers);
        return "code" in result ? note(result) : result;
      })();
      linkedIssues.set(key, request);
      return request;
    },
    searchOpenIssues(repository, term) {
      const key = repository.toLowerCase() + "\0" + term;
      const existing = issueSearches.get(key);
      if (existing !== undefined) return existing;
      const request = (async () => {
        if (api.searchOpenIssues === undefined) return { code: "gh.remote_failed", reason: "The GitHub adapter cannot search open issues." };
        const no = refused("search", "open issue search in " + repository);
        if (no !== null) return no;
        const result = await api.searchOpenIssues(repository, term);
        return "code" in result ? note(result) : result;
      })();
      issueSearches.set(key, request);
      return request;
    },
    rateLimit: () => limited,
    recordRateLimit,
    stats: () => ({ calls, budget, timeoutMs: api.timeoutMs }),
  };
}
