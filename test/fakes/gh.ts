// An in-memory GhPort (flyingrobots/footprint#107). It answers from the world it is given, in
// footprint's own types, and anything it was not given the way the stand-in gh in
// test/fixtures/fake-gh answers through the real adapter: a pull request it does not hold, a
// comment another user wrote, a path the API does not have. test/gh-adapter.test.ts holds it to
// the same contract as src/adapters/gh.ts, compared with toEqual, so the two cannot drift apart.
//
// Its comments are state: createComment and updateComment change what comments returns, as they
// change the stand-in's state file. The remote reader is footprint's own bounded one
// (src/remote.ts) over in-memory answers, so its budget, cache and rate-limit stop are the real ones.
import type { IssueSearchPage } from "../../src/open-issue-mentions.ts";
import type { PullComment } from "../../src/comment.ts";
import type { ListedPullRequest, PullsFailure } from "../../src/pulls.ts";
import type { CommitId, GhFailure, GhPort, GhRepository, WrittenComment } from "../../src/ports/index.ts";
import type { AddedPullLine } from "../../src/ports/gh.ts";
import { MAX_CONTENT_BYTES, REMOTE_TIMEOUT_MS, boundedRemote, compareLabel, contentLabel, type CommitPullRequest, type LinkedIssueDetails, type PullIssueLinks, type RemoteAllowance, type RemoteCompare } from "../../src/remote.ts";
import type { Failure, SymbolFailure } from "../../src/symbols.ts";

export interface GhWorld {
  readonly location?: string;
  readonly login?: string | GhFailure;
  /** The one pull request whose head and comments the world holds, as the stand-in's state does. */
  readonly pr?: number;
  readonly head?: CommitId | GhFailure;
  readonly comments?: readonly PullComment[];
  /** Each listing in turn; the last is repeated. */
  readonly listings?: ReadonlyArray<readonly ListedPullRequest[] | PullsFailure>;
  /** Keyed by pull request number. */
  readonly files?: Readonly<Record<number, readonly string[]>>;
  readonly addedLines?: Readonly<Record<number, readonly AddedPullLine[] | Failure>>;
  readonly repository?: GhRepository | Failure;
  /** Keyed `"<base>...<head>"`. */
  readonly compares?: Readonly<Record<string, RemoteCompare | SymbolFailure>>;
  /** Keyed `"<sha>:<path>"`. */
  readonly contents?: Readonly<Record<string, string | SymbolFailure>>;
  readonly commitPulls?: Readonly<Record<string, readonly CommitPullRequest[] | Failure>>;
  readonly pullIssueLinks?: Readonly<Record<number, PullIssueLinks | Failure>>;
  readonly linkedIssues?: Readonly<Record<string, LinkedIssueDetails | null | Failure>>;
  readonly linkedIssueFailure?: Failure;
  readonly allowance?: RemoteAllowance;
  readonly searchPage?: IssueSearchPage | Failure;
  readonly remoteBudget?: number;
  readonly remoteTimeoutMs?: number;
}

/** The URL the stand-in gives a comment. */
const commentUrl = (pr: number, id: number) => `https://github.com/o/r/pull/${pr}#issuecomment-${id}`;

export function memoryGh(world: GhWorld = {}): GhPort & {
  readonly reads: { readonly pulls: number; readonly issues: number; readonly search: number };
} {
  const reads = { pulls: 0, issues: 0, search: 0 };
  const pr = world.pr ?? 7;
  const comments: PullComment[] = [...(world.comments ?? [])];
  let nextId: number | undefined;
  let listed = 0;
  const login = world.login ?? "me";
  const notFound = (what: string): Failure<"gh.remote_failed"> => ({ code: "gh.remote_failed", reason: `gh api for ${what} failed: gh: Not Found (HTTP 404)` });

  const remote = boundedRemote({
    timeoutMs: world.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS,
    async commitPullRequests(sha) {
      return world.commitPulls?.[sha] ?? notFound(`pull requests associated with ${sha.slice(0, 12)}`);
    },
    async pullIssueLinks(number) {
      reads.pulls++;
      return world.pullIssueLinks?.[number] ?? notFound("linked issues on pull request #" + number);
    },
    async linkedIssues(repository, numbers) {
      reads.issues++;
      if (world.linkedIssueFailure) return world.linkedIssueFailure;
      return new Map(numbers.map(number => {
        const key = repository + "#" + number;
        const issue = world.linkedIssues?.[key];
        return [number, issue === undefined ? notFound("issue " + key) : issue];
      }));
    },
    async searchOpenIssues() {
      reads.search++;
      return world.searchPage ?? notFound("open issues");
    },
    async compare(base, head) {
      return world.compares?.[`${base}...${head}`] ?? notFound(compareLabel(base, head));
    },
    async content(sha, path) {
      const what = contentLabel(sha, path);
      const c = world.contents?.[`${sha}:${path}`];
      if (c === undefined) return notFound(what);
      if (typeof c === "string" && Buffer.byteLength(c) > MAX_CONTENT_BYTES) return { code: "gh.content_too_large", reason: `${what} is larger than ${MAX_CONTENT_BYTES} bytes, which footprint does not read` };
      return c;
    },
  }, { allowance: world.allowance, budget: world.remoteBudget });
  const rateLimit = () => remote.rateLimit();
  return {
    reads,
    location: world.location ?? "memory:gh",
    async openPullRequests() {
      const refusal = rateLimit();
      if (refusal !== null) return refusal;
      const listings = world.listings ?? [[]];
      const answer = listings[Math.min(listed, listings.length - 1)] ?? [];
      listed += 1;
      if ("code" in answer) remote.recordRateLimit(answer);
      return answer;
    },
    async changedFiles(n) {
      return rateLimit() === null ? world.files?.[n] ?? null : null;
    },
    async addedLines(number) {
      return world.addedLines?.[number] ?? notFound("pull request patch #" + number);
    },
    async repository() {
      const refusal = rateLimit();
      if (refusal !== null) return refusal;
      const answer = world.repository ?? { code: "gh.no_remote", reason: "no git remotes found" };
      if ("code" in answer) remote.recordRateLimit(answer);
      return answer;
    },
    remote,
    rateLimit,
    async login() {
      return login;
    },
    async headCommit(n) {
      if (n !== pr) return { code: "gh.call_failed", reason: `gh pr view ${n} failed: no pull requests found for ${n}` };
      return world.head ?? "0123456789abcdef0123456789abcdef01234567";
    },
    async comments(n) {
      if (n !== pr) return { code: "gh.call_failed", reason: `gh api repos/{owner}/{repo}/issues/${n}/comments --paginate failed: no pull requests found for ${n}` };
      return [...comments];
    },
    async commentBody(id) {
      return comments.find((comment) => comment.id === id)?.body ?? notFound("comment " + id);
    },
    async createComment(n, body): Promise<WrittenComment | GhFailure> {
      if (n !== pr) return { code: "gh.call_failed", reason: `gh api --method POST failed: no pull requests found for ${n}` };
      const id = nextId ?? 1000 + comments.length;
      nextId = id + 1;
      comments.push({ id, login: typeof login === "string" ? login : "", body, url: commentUrl(n, id), created_at: new Date(Date.UTC(2026, 10, 23, 12, 0, comments.length)).toISOString() });
      return { id, url: commentUrl(n, id) };
    },
    async updateComment(id, body): Promise<WrittenComment | GhFailure> {
      const at = comments.findIndex((c) => c.id === id);
      const c = comments[at];
      if (c === undefined) return { code: "gh.call_failed", reason: "gh api --method PATCH failed: gh: Not Found (HTTP 404)" };
      // The stand-in gh refuses another author's comment with a 403. Real GitHub lets a writer edit
      // it, so this is no safety net: footprint's own findTarget refuses before any write.
      if (c.login !== login) return { code: "gh.call_failed", reason: "gh api --method PATCH failed: gh: Must have admin rights to Repository. (HTTP 403)" };
      comments[at] = { ...c, body };
      return { id, url: commentUrl(pr, id) };
    },
  };
}
