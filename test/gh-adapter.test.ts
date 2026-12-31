// The gh adapter and the fake that stands in for it (flyingrobots/footprint#107). One contract, run
// against both, so the fake cannot drift from what the adapter decodes: the real adapter runs the
// stand-in gh in test/fixtures/fake-gh, the fake answers from memory, and each case compares both
// with toEqual against the same expected value. Then the adapter's own failure paths, which only a
// process has: a deadline, an answer that is not JSON, a gh that is not there. No case calls GitHub.
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ghCli, resolveGh } from "../src/adapters/gh.ts";
import { githubTestEvidence } from "../src/adapters/gh-remote.ts";
import { decodeTestCheck } from "../src/adapters/gh-test-evidence.ts";
import { readLinkedIssues } from "../src/linked-issues.ts";
import { readNewUses } from "../src/new-uses.ts";
import { remoteAllowance } from "../src/remote.ts";
import { MARKER, type PullComment } from "../src/comment.ts";
import { computeOverlap } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";
import { listOpenPullRequests, type ListedPullRequest } from "../src/pulls.ts";
import type { GhPort } from "../src/ports/index.ts";
import { MAX_CONTENT_BYTES, type RemoteCompare } from "../src/remote.ts";
import type { Failure, SymbolFailure } from "../src/symbols.ts";
import { memoryGh, type GhWorld } from "./fakes/gh.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const FAKE_GH = join(import.meta.dir, "fixtures", "fake-gh", "gh");
const SCRATCH = mkdtempSync(join(tmpdir(), "footprint-gh-adapter-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));
let made = 0;
function scratch(): string {
  made += 1;
  const dir = join(SCRATCH, String(made));
  mkdirSync(dir);
  return dir;
}

const HEAD = "0123456789abcdef0123456789abcdef01234567";
const BASE = "b".repeat(40);
const TIP = "c".repeat(40);
const MERGE_BASE = "d".repeat(40);
const PATCH = "@@ -1 +1 @@\n-export const a = 1;\n+export const a = 2;";

// --- One scenario, in the stand-in's raw form and the fake's domain form ----------------------

/** gh's own answers to `gh pr list --json`: what the stand-in prints. */
const ROWS = [
  { number: 7, title: "seven", isDraft: false, headRefOid: HEAD, headRefName: "feat/x", isCrossRepository: false, baseRefName: "main", baseRefOid: BASE },
  { number: 8, title: "eight", isDraft: true, headRefOid: TIP, headRefName: "y", isCrossRepository: true, baseRefName: "main", baseRefOid: BASE },
];
/** The same rows in footprint's types (oracle: src/overlap.ts PullRequest, field by field from gh's names). */
const LISTED: readonly ListedPullRequest[] = [
  { number: 7, title: "seven", isDraft: false, headCommit: HEAD, headBranch: "feat/x", crossRepository: false, baseBranch: "main", baseCommit: BASE },
  { number: 8, title: "eight", isDraft: true, headCommit: TIP, headBranch: "y", crossRepository: true, baseBranch: "main", baseCommit: BASE },
];
const FILES: Readonly<Record<number, readonly string[]>> = { 7: ["src/a.ts", "src/b.ts"], 8: ["src/a.ts"] };
const REPOSITORY = { nameWithOwner: "o/r", url: "https://github.com/o/r" };

const comparePath = (base: string, head: string) => `repos/{owner}/{repo}/compare/${base}...${head}`;
const contentsPath = (sha: string, path: string) => `repos/{owner}/{repo}/contents/${path}?ref=${sha}`;
/** GitHub's compare of BASE...TIP: a patch, a file it gives no patch for, and a rename. */
const COMPARE_ANSWER = JSON.stringify({
  status: "ahead",
  merge_base_commit: { sha: MERGE_BASE },
  files: [
    { filename: "src/a.ts", status: "modified", patch: PATCH },
    { filename: "logo.png", status: "modified" },
    { filename: "src/new.ts", previous_filename: "src/old.ts", status: "renamed", patch: PATCH },
  ],
});
/** The same compare as footprint reads it (oracle: the codes and reasons src/remote.ts has always stated). */
const COMPARE: RemoteCompare = {
  mergeBase: MERGE_BASE,
  patches: new Map<string, string | SymbolFailure>([
    ["src/a.ts", PATCH],
    ["logo.png", { code: "gh.patch_unavailable", reason: "GitHub gave no patch for logo.png (it omits one for binary files and very large diffs)" }],
    ["src/new.ts", { code: "gh.patch_unavailable", reason: "GitHub reports src/new.ts as renamed, and its patch is against another path; footprint reads renames as unknown rather than guess" }],
  ]),
};
const CONTENT = "export const a = 2;\n";

const MINE: PullComment = { id: 11, login: "me", body: `${MARKER}\n## Footprint\n\nold`, created_at: "2026-11-01T00:00:00Z" };
const LEGACY: PullComment = { id: 12, login: "me", body: "## Footprint\n\nposted before the marker", created_at: "2026-11-02T00:00:00Z" };
const THEIRS: PullComment = { id: 13, login: "someone-else", body: `${MARKER}\nnot mine`, created_at: "2026-11-03T00:00:00Z" };

const RATE_LIMIT = "gh: API rate limit exceeded for user ID 1. (HTTP 403)";
const NOT_LOGGED_IN = "To get started with GitHub CLI, please run:  gh auth login";

/** What a case sets up, in both forms where they differ. */
interface Scenario {
  readonly comments?: readonly PullComment[];
  readonly lists?: boolean;
  readonly files?: Readonly<Record<number, readonly string[]>>;
  readonly repository?: boolean;
  readonly repositoryOverride?: { nameWithOwner: string; url: string };
  /** The stand-in's `api` answers, and the fake's compares and contents for the same calls. */
  readonly api?: Pick<GhWorld, "compares" | "contents" | "commitPulls" | "linkedIssues" | "pullIssueLinks" | "linkedIssueFailure"> & {
    readonly raw: Record<string, { out?: string; err?: string; code?: number; sleep?: number }>;
  };
  /** A call that fails: the stand-in's argument list and stderr, and the fake's answer for it. */
  readonly fail?: { readonly args: string; readonly err: string; readonly code?: number; readonly world: GhWorld };
  readonly remoteBudget?: number;
}

const GOLDEN_API: NonNullable<Scenario["api"]> = {
  raw: { [comparePath(BASE, TIP)]: { out: COMPARE_ANSWER }, [contentsPath(TIP, "src/a.ts")]: { out: CONTENT } },
  compares: { [`${BASE}...${TIP}`]: COMPARE },
  contents: { [`${TIP}:src/a.ts`]: CONTENT },
};

/** The stand-in gh for a scenario: a script that runs test/fixtures/fake-gh over its own state file. */
function standIn(s: Scenario): { gh: string; dir: string } {
  const dir = scratch();
  const state = join(dir, "state.json");
  writeFileSync(state, JSON.stringify({
    login: "me", head: HEAD, pr: 7, comments: s.comments ?? [], calls: [],
    ...(s.lists === true ? { pulls: ROWS, files: Object.fromEntries(Object.entries(s.files ?? FILES).map(([n, f]) => [n, [...f]])) } : {}),
    ...(s.repositoryOverride !== undefined || s.repository === true || s.lists === true ? { repository: s.repositoryOverride ?? REPOSITORY } : {}),
    ...(s.api === undefined ? {} : { api: s.api.raw }),
    ...(s.fail === undefined ? {} : { fail: { [s.fail.args]: { err: s.fail.err, code: s.fail.code ?? 1 } } }),
  }));
  const gh = join(dir, "gh");
  writeFileSync(gh, `#!/bin/sh\nFAKE_GH_STATE='${state}' exec '${process.execPath}' '${FAKE_GH}' "$@"\n`);
  chmodSync(gh, 0o755);
  return { gh, dir };
}

function real(s: Scenario): GhPort {
  const { gh, dir } = standIn(s);
  return ghCli(gh, dir, s.remoteBudget === undefined ? {} : { remoteBudget: s.remoteBudget });
}

function fake(s: Scenario): GhPort {
  return memoryGh({
    location: "memory:gh",
    comments: s.comments ?? [],
    ...(s.lists === true ? { listings: [LISTED], files: FILES } : {}),
    ...(s.repository === true ? { repository: REPOSITORY } : {}),
    linkedIssues: s.api?.linkedIssues, pullIssueLinks: s.api?.pullIssueLinks, linkedIssueFailure: s.api?.linkedIssueFailure,
    compares: s.api?.compares, contents: s.api?.contents, commitPulls: s.api?.commitPulls,
    ...(s.remoteBudget === undefined ? {} : { remoteBudget: s.remoteBudget }),
    ...s.fail?.world,
  });
}

const PORTS: Array<[string, (s: Scenario) => GhPort]> = [
  ["the in-memory fake", fake],
  ["the real adapter over the stand-in gh", real],
];

test.each([
  { code: 1, data: { repository: { i1: null } }, pull: false },
  { code: 0, data: { repository: { i1: null } }, pull: false },
  { code: 1, data: null, pull: true },
])("structured GraphQL rate limit stops subsequent reads with generic stderr %j", async ({ code, data, pull }) => {
  const port = real({ api: { raw: {
    [pull ? "graphql:7" : "issueOrPullRequest(number: 1)"]: {
      out: JSON.stringify({ data, errors: [{ type: "RATE_LIMITED" }] }), err: "gh: GraphQL error", code,
    },
  } } });
  const first = pull ? await port.remote.pullIssueLinks(7) : await port.remote.linkedIssues("o/r", [1]);
  const second = await port.remote.linkedIssues("o/r", [2]);
  const search = await port.remote.searchOpenIssues("o/r", "file");
  expect(port.remote.stats().calls).toBe(1);
  for (const result of [first, second, search]) expect(result).toMatchObject({ code: "gh.rate_limited" });
});

test("two patch attempts with one grant distinguish the scan limit from remote reads", async () => {
  const { gh, dir } = standIn({ fail: { args: "pr diff 7 --color never", err: "HTTP 404", world: {} } });
  const allowance = remoteAllowance();
  allowance.finish("tests");
  for (let i = 0; i < 16; i++) expect(allowance.tryRead("symbols")).toBe(true);
  const port = ghCli(gh, dir, { allowance });
  const pullRequests = LISTED.map(peer => ({ ...peer, files: ["src/a.ts"] }));
  const uses = await readNewUses(port, { pullRequests, branchSnapshot: LISTED, limit: 70 },
    { commit: null, branch: null }, ["oldName"]);
  expect(uses?.requestsAttempted).toBe(2);
  expect(uses?.unavailable[1]).toMatchObject({ number: 8, code: "gh.remote_budget_spent" });
  const md = renderOverlap(computeOverlap(["src/a.ts"], pullRequests), 16384, undefined, undefined, undefined,
    undefined, undefined, uses, undefined, undefined, allowance.usage());
  expect(md.match(/Remote reads/g) ?? []).toHaveLength(1);
  expect(md).toContain("symbols 16, patches 1, merged 0");
  expect(md).not.toContain("2 of 8 patch requests used");
  expect(md).toContain("2 of 8 patch requests attempted");
});

test.each(["tests", "patches"])("a failed %s read alone triggers a breakdown", async consumer => {
  const { gh, dir } = standIn({ api: { raw: {} } });
  const allowance = remoteAllowance();
  if (consumer === "tests") {
    await githubTestEvidence(gh, dir, { app: 20, head: 93 }, allowance).read({ repository: "o/r", base: BASE, head: HEAD });
  } else {
    await ghCli(gh, dir, { allowance }).addedLines(7, 1024);
  }
  const md = renderOverlap(computeOverlap([], []), 8192, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, allowance.usage());
  expect(md.match(/Remote reads/g) ?? []).toHaveLength(1);
  expect(md).toContain("1 of 32 used");
  expect(md).toContain(consumer + " 1");
});

for (const [name, make] of PORTS) {
  describe(`GhPort: ${name}`, () => {
    test("a rate-limited batch stops later batches and searches", async () => {
      const port = make({ api: {
        raw: { "issueOrPullRequest(number: 1)": {
          out: JSON.stringify({ data: { repository: { i1: null } }, errors: [{ type: "RATE_LIMITED" }] }),
          err: "gh: API rate limit exceeded", code: 1,
        } },
        linkedIssueFailure: { code: "gh.rate_limited", reason: "gh: API rate limit exceeded" },
      } });
      expect(await port.remote.linkedIssues("o/r", [1])).toMatchObject({ code: "gh.rate_limited" });
      expect(await port.remote.linkedIssues("o/r", [2])).toMatchObject({ code: "gh.rate_limited" });
      expect(await port.remote.searchOpenIssues("o/r", "file")).toMatchObject({ code: "gh.rate_limited" });
      expect(port.remote.stats().calls).toBe(1);
    });

    test("a partial GraphQL batch preserves sibling states and excludes pull requests", async () => {
      const references = [1, 2, 3].map(number => ({ number, repository: "o/r" }));
      const closingIssuesReferences = { nodes: references.map(({ number }) => ({ number, repository: REPOSITORY })),
        pageInfo: { hasNextPage: false } };
      const pullRequest = { bodyHTML: "", closingIssuesReferences };
      const repository = {
        i1: { __typename: "Issue", number: 4, repository: REPOSITORY, state: "CLOSED", body: "" },
        i2: null, i3: { __typename: "PullRequest" },
      };
      const port = make({ api: {
        raw: {
          "graphql:7": { out: JSON.stringify({ data: { repository: { pullRequest } } }) },
          "issueOrPullRequest(number: 1),issueOrPullRequest(number: 2),issueOrPullRequest(number: 3)": {
            out: JSON.stringify({ data: { repository }, errors: [{ path: ["repository", "i2"], message: "missing" }] }),
            err: "gh: missing", code: 1,
          },
        },
        pullIssueLinks: { 7: { closing: references, references: [] } },
        linkedIssues: {
          "o/r#1": { state: "closed", identity: { repository: "o/r", number: 4 } },
          "o/r#2": { code: "gh.issue_links_invalid", reason: "Missing issue." }, "o/r#3": null,
        },
      } });
      const report = await readLinkedIssues(port, [7]);
      expect(report).toMatchObject({ status: "partial", issues: [
        { number: 2, state: null, unavailable: { code: "gh.issue_links_invalid" } },
        { number: 4, state: "closed" },
      ] });
      expect(port.remote.stats().calls).toBe(2);
    });

    test("names the gh that answers", () => {
      const s: Scenario = {};
      const port = make(s);
      expect(port.location).toEqual(name === "the in-memory fake" ? "memory:gh" : expect.stringMatching(/\/gh$/));
    });

    test("golden: one listing of the open pull requests, in footprint's types", async () => {
      expect(await make({ lists: true }).openPullRequests(100)).toEqual(LISTED);
    });

    test("the paths a pull request changes; null for one gh will not list", async () => {
      const port = make({ lists: true });
      expect(await port.changedFiles(7)).toEqual(["src/a.ts", "src/b.ts"]);
      expect(await port.changedFiles(9)).toBeNull();
    });

    test("the repository gh lists pull requests from", async () => {
      expect(await make({ repository: true }).repository()).toEqual(REPOSITORY);
    });

    test("a clone gh finds no remote in is gh.no_remote", async () => {
      expect(await make({}).repository()).toEqual({ code: "gh.no_remote", reason: "no git remotes found" });
    });

    test("golden: the login, the head commit and the comments of the pull request", async () => {
      const port = make({ comments: [MINE, LEGACY, THEIRS] });
      expect(await port.login()).toBe("me");
      expect(await port.headCommit(7)).toBe(HEAD);
      expect(await port.comments(7)).toEqual([MINE, LEGACY, THEIRS]);
    });

    test("the head of a pull request gh does not have is gh.call_failed, with gh's message", async () => {
      expect(await make({}).headCommit(8)).toEqual({ code: "gh.call_failed", reason: "gh pr view 8 failed: no pull requests found for 8" });
    });

    test("golden: create writes the body byte for byte, and the comment is then listed", async () => {
      const port = make({ comments: [THEIRS] });
      const body = `${MARKER}\n## Footprint\n\n"quoted" \\ back\\slash, \`code\`, tab\there, ünïcødé — and a | pipe\n`;
      expect(await port.createComment(7, body)).toEqual({ id: 1001, url: "https://github.com/o/r/pull/7#issuecomment-1001" });
      expect(await port.commentBody(1001)).toBe(body);
      expect(await port.comments(7)).toEqual([THEIRS, { id: 1001, login: "me", body, url: "https://github.com/o/r/pull/7#issuecomment-1001", created_at: "2026-11-23T12:00:01.000Z" }]);
    });

    test("golden: update rewrites the user's own comment in place", async () => {
      const port = make({ comments: [MINE, THEIRS] });
      expect(await port.updateComment(MINE.id, `${MARKER}\nnew`)).toEqual({ id: MINE.id, url: `https://github.com/o/r/pull/7#issuecomment-${MINE.id}` });
      expect(await port.comments(7)).toEqual([{ ...MINE, body: `${MARKER}\nnew` }, THEIRS]);
    });

    test("golden: adopting rewrites the user's unmarked Footprint comment in place", async () => {
      const port = make({ comments: [LEGACY] });
      expect(await port.updateComment(LEGACY.id, `${MARKER}\n${LEGACY.body}`)).toEqual({ id: LEGACY.id, url: `https://github.com/o/r/pull/7#issuecomment-${LEGACY.id}` });
      expect(await port.comments(7)).toEqual([{ ...LEGACY, body: `${MARKER}\n${LEGACY.body}` }]);
    });

    test("comments and a new comment on a pull request gh does not have are gh.call_failed", async () => {
      const port = make({});
      expect(await port.comments(8)).toMatchObject({ code: "gh.call_failed" });
      expect(await port.createComment(8, "x")).toMatchObject({ code: "gh.call_failed" });
    });

    test("a comment that does not exist is not found", async () => {
      expect(await make({}).updateComment(999, "x")).toEqual({ code: "gh.call_failed", reason: "gh api --method PATCH failed: gh: Not Found (HTTP 404)" });
    });

    test("unauthenticated: the login is gh.unauthenticated, with gh's message", async () => {
      const failure = { code: "gh.unauthenticated" as const, reason: `gh api user --jq failed: ${NOT_LOGGED_IN}` };
      expect(await make({ fail: { args: "api user --jq .login", err: NOT_LOGGED_IN, code: 4, world: { login: failure } } }).login()).toEqual(failure);
    });

    test("unauthenticated: the listing is gh.unauthenticated, with gh's message", async () => {
      const failure = { code: "gh.unauthenticated" as const, reason: NOT_LOGGED_IN };
      const s: Scenario = { lists: true, fail: { args: "pr list --state open --json number,title,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,baseRefOid --limit 100", err: NOT_LOGGED_IN, code: 4, world: { listings: [failure] } } };
      expect(await make(s).openPullRequests(100)).toEqual(failure);
    });

    test("a rate-limited listing is gh.rate_limited", async () => {
      const failure = { code: "gh.rate_limited" as const, reason: RATE_LIMIT };
      const s: Scenario = { lists: true, fail: { args: "pr list --state open --json number,title,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,baseRefOid --limit 100", err: RATE_LIMIT, world: { listings: [failure] } } };
      expect(await make(s).openPullRequests(100)).toEqual(failure);
    });

    test("golden: a compare by exact commit ids, as its merge base and each file's patch or why it has none", async () => {
      expect(await make({ api: GOLDEN_API }).remote.compare(BASE, TIP)).toEqual(COMPARE);
    });

    test("golden: a file's contents at a commit, and one call per distinct read", async () => {
      const port = make({ api: GOLDEN_API });
      expect(await port.remote.content(TIP, "src/a.ts")).toBe(CONTENT);
      expect(await port.remote.content(TIP, "src/a.ts")).toBe(CONTENT);
      expect(port.remote.stats()).toEqual({ calls: 1, budget: 32, timeoutMs: 20_000 });
    });

    test("commit associations retain merged destinations and share the compare budget", async () => {
      const expected = [{ number: 7, baseRepository: "o/r", baseBranch: "main", mergeCommit: TIP }];
      const target = { ref: "main", repo: { full_name: "o/r" } };
      const api = { ...GOLDEN_API, raw: {
        ...GOLDEN_API.raw,
        [`repos/{owner}/{repo}/commits/${TIP}/pulls?per_page=100`]: { out: JSON.stringify([
          { number: 7, merged_at: "2026-11-01T00:00:00Z", merge_commit_sha: TIP, base: target },
          { number: 8, merged_at: null, merge_commit_sha: null, base: target },
        ]) },
      }, commitPulls: { [TIP]: expected } };
      const port = make({ api, remoteBudget: 1 });
      expect(await port.remote.commitPullRequests(TIP)).toEqual(expected);
      expect(await port.remote.commitPullRequests(TIP)).toEqual(expected);
      expect(await port.remote.compare(BASE, TIP)).toMatchObject({ code: "gh.budget_spent" });
      expect(port.remote.stats().calls).toBe(1);
    });

    test("a compare GitHub does not have is gh.remote_failed, with its 404", async () => {
      expect(await make({ api: { raw: {} } }).remote.compare(BASE, TIP)).toEqual({ code: "gh.remote_failed", reason: `gh api for the compare ${BASE.slice(0, 12)}...${TIP.slice(0, 12)} failed: gh: Not Found (HTTP 404)` });
    });

    test("contents over 1 MiB are gh.content_too_large", async () => {
      const big = "x".repeat(MAX_CONTENT_BYTES + 1);
      const api = { raw: { [contentsPath(TIP, "big.txt")]: { out: big } }, contents: { [`${TIP}:big.txt`]: big } };
      expect(await make({ api }).remote.content(TIP, "big.txt")).toEqual({ code: "gh.content_too_large", reason: `big.txt at ${TIP.slice(0, 12)} is larger than ${MAX_CONTENT_BYTES} bytes, which footprint does not read` });
    });

    test("a rate limit is gh.rate_limited, and no further call is made", async () => {
      const failure = { code: "gh.rate_limited" as const, reason: RATE_LIMIT };
      const api = { raw: { [comparePath(BASE, TIP)]: { err: RATE_LIMIT, code: 1 }, [contentsPath(TIP, "src/a.ts")]: { out: CONTENT } }, compares: { [`${BASE}...${TIP}`]: failure }, contents: { [`${TIP}:src/a.ts`]: CONTENT } };
      const port = make({ api });
      expect(await port.remote.compare(BASE, TIP)).toEqual(failure);
      expect(await port.remote.content(TIP, "src/a.ts")).toEqual(failure);
      expect(port.remote.stats().calls).toBe(1);
    });

    test("a repository metadata rate limit also refuses the uncached symbol reader", async () => {
      const failure = { code: "gh.rate_limited" as const, reason: RATE_LIMIT };
      const port = make({
        api: GOLDEN_API,
        fail: { args: "repo view --json nameWithOwner,url", err: RATE_LIMIT, world: { repository: failure } },
      });
      expect(await port.repository()).toEqual(failure);
      expect(await port.remote.compare(BASE, TIP)).toEqual(failure);
      expect(await port.remote.commitPullRequests(TIP)).toEqual(failure);
      expect(port.remote.stats().calls).toBe(0);
    });

    test("past the budget a read is gh.budget_spent, and makes no call", async () => {
      const port = make({ api: GOLDEN_API, remoteBudget: 1 });
      expect(await port.remote.compare(BASE, TIP)).toEqual(COMPARE);
      expect(await port.remote.content(TIP, "src/a.ts")).toEqual({ code: "gh.budget_spent", reason: `the run's budget of 1 gh api call was spent before src/a.ts at ${TIP.slice(0, 12)} was read` });
      expect(port.remote.stats()).toEqual({ calls: 1, budget: 1, timeoutMs: 20_000 });
    });

    test("a revision that is not a full commit id is gh.compare_unpinned, and makes no call", async () => {
      const port = make({ api: GOLDEN_API });
      expect(await port.remote.compare("main", TIP)).toEqual({ code: "gh.compare_unpinned", reason: "the base or head is not a full commit id, so the compare is not pinned to exact commits" });
      expect(await port.remote.content("main", "src/a.ts")).toEqual({ code: "gh.compare_unpinned", reason: "the revision is not a full commit id, so its content is not pinned" });
      expect(port.remote.stats().calls).toBe(0);
    });
  });
}

// --- What only a process can do -------------------------------------------------------------

/** A stand-in gh that prints `answer` to every call and exits 0, so the adapter must decode it. */
function answering(answer: string): GhPort {
  const dir = scratch();
  writeFileSync(join(dir, "answer.txt"), answer);
  const gh = join(dir, "gh");
  writeFileSync(gh, `#!/bin/sh\n/bin/cat '${join(dir, "answer.txt")}'\n`);
  chmodSync(gh, 0o755);
  return ghCli(gh, dir);
}

describe("the gh adapter states an answer it cannot read; it never throws (flyingrobots/footprint#107)", () => {
  test("a compare that never answers is stopped at the deadline, gh.timeout", async () => {
    const { gh, dir } = standIn({ api: { raw: { [comparePath(BASE, TIP)]: { out: COMPARE_ANSWER, sleep: 2_000_000_000 } } } });
    const port = ghCli(gh, dir, { remoteTimeoutMs: 300 });
    expect(await port.remote.compare(BASE, TIP)).toEqual({ code: "gh.timeout", reason: `gh api for the compare ${BASE.slice(0, 12)}...${TIP.slice(0, 12)} did not answer within 300 ms and was stopped` });
    expect(port.remote.stats()).toEqual({ calls: 1, budget: 32, timeoutMs: 300 });
  });

  test("a listing that is not JSON is gh.list_unreadable, naming the parse error", async () => {
    expect(await answering("not json").openPullRequests(100)).toMatchObject({ code: "gh.list_unreadable", reason: expect.stringMatching(/^gh pr list --json returned output footprint could not read: ./) });
  });

  test("a row that is not an object, or a number that is not finite, makes the listing gh.list_unreadable, not shorter", async () => {
    expect(await answering("[null]").openPullRequests(100)).toMatchObject({ code: "gh.list_unreadable", reason: expect.stringContaining("row 1 is not an object") });
    expect(await answering("[{\"number\":7,\"title\":\"a\"},[]]").openPullRequests(100)).toMatchObject({ code: "gh.list_unreadable", reason: expect.stringContaining("row 2 is not an object") });
    expect(await answering('[{"number":7,"title":"a"},{"number":1e999,"title":"b"}]').openPullRequests(100)).toMatchObject({ code: "gh.list_unreadable", reason: expect.stringContaining("row 2's number is not a finite number") });
  });

  test("a listing that is not an array is gh.list_unreadable, with today's reason", async () => {
    expect(await answering("{}").openPullRequests(100)).toEqual({ code: "gh.list_unreadable", reason: "gh pr list --json returned output footprint could not read: gh pr list did not return an array" });
  });

  test("a row without a number is left out, and a field of the wrong type is read as absent, as before", async () => {
    const rows = [{ number: "7", title: "string number" }, { number: 9, title: 3, isDraft: "yes", headRefOid: 1, isCrossRepository: "no" }, { number: 10 }];
    expect(await answering(JSON.stringify(rows)).openPullRequests(100)).toEqual([{ number: 9, title: "", isDraft: false }, { number: 10, title: "", isDraft: false }]);
  });

  test("a compare that is not JSON is gh.compare_unpinned, with today's reason", async () => {
    expect(await answering("not json").remote.compare(BASE, TIP)).toEqual({ code: "gh.compare_unpinned", reason: "the GitHub compare answered output that is not JSON, so there is no exact merge base" });
  });

  test("a compare without a commit-id merge base, or without a file list, is gh.compare_unpinned", async () => {
    expect(await answering(JSON.stringify({ merge_base_commit: { sha: "main" }, files: [] })).remote.compare(BASE, TIP)).toEqual({ code: "gh.compare_unpinned", reason: "the GitHub compare did not state its merge base as a commit id (merge_base_commit.sha), so the comparison is not pinned to exact commits" });
    expect(await answering(JSON.stringify({ merge_base_commit: { sha: MERGE_BASE } })).remote.compare(BASE, TIP)).toEqual({ code: "gh.compare_unpinned", reason: "the GitHub compare carried no file list" });
  });

  test("a comment line that is not JSON is gh.response_invalid", async () => {
    expect(await answering("{\"id\": 1,\n").comments(7)).toMatchObject({ code: "gh.response_invalid", reason: expect.stringContaining("issues/7/comments") });
  });

  test("a comment without a body is gh.response_invalid, naming the field", async () => {
    expect(await answering(`${JSON.stringify({ id: 1, login: "me", created_at: "2026-11-01T00:00:00Z" })}\n`).comments(7)).toMatchObject({ code: "gh.response_invalid", reason: expect.stringContaining("body") });
  });

  test("a comment by a deleted account (login null) is read, not refused", async () => {
    const ghost = { id: 1, login: null, body: "x", created_at: "2026-11-01T00:00:00Z" };
    expect(await answering(`${JSON.stringify(ghost)}\n`).comments(7)).toEqual([ghost]);
  });

  test("a written comment GitHub answers for without an id and URL is gh.response_invalid, saying it may have been written", async () => {
    const r = await answering("{}").createComment(7, "x");
    expect(r).toMatchObject({ code: "gh.response_invalid", remedy: expect.stringContaining("may have been written") });
  });

  test("a head that is not a commit id is gh.call_failed, with today's reason and remedy", async () => {
    expect(await answering("main\n").headCommit(7)).toEqual({ code: "gh.call_failed", reason: "gh pr view 7 answered \"main\" for the head commit, not a commit id", remedy: "run gh pr view by hand to see why" });
  });

  test("a repository answer without its name is gh.response_invalid", async () => {
    expect(await answering(JSON.stringify({ url: "https://github.com/o/r" })).repository()).toMatchObject({ code: "gh.response_invalid" });
  });

  test("the comment body goes to gh as JSON on stdin, encoded in the adapter", async () => {
    const { gh, dir } = standIn({});
    const body = "line one\n\"two\"";
    await ghCli(gh, dir).createComment(7, body);
    const calls = (JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as { calls: { args: string[]; stdin?: string }[] }).calls;
    expect(calls).toEqual([{ args: ["api", "--method", "POST", "repos/{owner}/{repo}/issues/7/comments", "--input", "-", "--jq", "{id, html_url} | @json"], stdin: JSON.stringify({ body }) }]);
  });

  test("updating and reading back a comment address its exact issue-comment ID", async () => {
    const { gh, dir } = standIn({ comments: [{ ...LEGACY, id: 11 }] });
    const port = ghCli(gh, dir);
    const body = "updated Footprint";
    await port.updateComment(11, body);
    await port.commentBody(11);
    const calls = (JSON.parse(readFileSync(join(dir, "state.json"), "utf8")) as { calls: { args: string[]; stdin?: string }[] }).calls;
    expect(calls).toEqual([
      { args: ["api", "--method", "PATCH", "repos/{owner}/{repo}/issues/comments/11", "--input", "-", "--jq", "{id, html_url} | @json"], stdin: JSON.stringify({ body }) },
      { args: ["api", "repos/{owner}/{repo}/issues/comments/11", "--jq", "{id, body} | @json"] },
    ]);
  });

  test("a gh that is not there is a stated failure on every call", async () => {
    const port = ghCli(join(SCRATCH, "no-such-gh", "gh"), SCRATCH);
    expect(await port.login()).toMatchObject({ code: "gh.call_failed", reason: expect.stringContaining("could not start") });
    expect(await port.openPullRequests(100)).toMatchObject({ code: "gh.list_failed" });
    expect(await port.changedFiles(7)).toBeNull();
    expect(await port.repository()).toMatchObject({ code: expect.stringMatching(/^gh\./) });
    expect(await port.remote.content(TIP, "src/a.ts")).toMatchObject({ code: "gh.remote_failed", reason: expect.stringContaining("could not start") });
  });
});

test("pull request overlap preserves leading and trailing spaces in changed filenames", async () => {
  const paths = [" leading.ts", "trailing.ts "];
  const fillers = Array.from({ length: 99 }, (_, index) => `unrelated-${index}.ts`);
  const { gh, dir } = standIn({ lists: true, files: { 7: [paths[0]!, ...fillers, paths[1]!], 9: [] } });
  const result = await listOpenPullRequests(ghCli(gh, dir));
  if ("code" in result) throw new Error(result.reason);
  expect(computeOverlap(paths, result.pullRequests).overlapping.map((pull) => pull.sharedFiles)).toEqual([paths]);
});

test("changed files are read from the host and repository selected by gh", async () => {
  const { gh, dir } = standIn({
    lists: true,
    repositoryOverride: { nameWithOwner: "enterprise/project", url: "https://ghe.example/enterprise/project" },
  });
  expect(await ghCli(gh, dir).changedFiles(7)).toEqual(["src/a.ts", "src/b.ts"]);
  const calls = JSON.parse(readFileSync(join(dir, "state.json"), "utf8")).calls;
  expect(calls).toContainEqual({ args: ["api", "repos/enterprise/project/pulls/7/files?per_page=100", "--hostname", "ghe.example", "--paginate", "--slurp"] });
});

test("open pull request listings and comment writes fail at the configured deadline", async () => {
  const dir = scratch();
  const gh = join(dir, "gh");
  writeFileSync(gh, "#!/bin/sh\nexec /bin/sleep 1\n", { mode: 0o755 });
  const port = ghCli(gh, dir, { remoteTimeoutMs: 50 });
  expect(await port.openPullRequests(5)).toMatchObject({ code: "gh.list_failed", reason: expect.stringContaining("50 ms") });
  expect(await port.createComment(7, "a report")).toMatchObject({ code: "gh.timeout" });
});

test("an immediate subprocess signal is reported as an interruption", async () => {
  const dir = scratch();
  const gh = join(dir, "gh");
  writeFileSync(gh, "#!/bin/sh\nkill -TERM $$\n", { mode: 0o755 });
  const port = ghCli(gh, dir, { remoteTimeoutMs: 1500 });
  expect(await port.createComment(7, "a report")).toMatchObject({ code: "gh.interrupted" });
});

test("terminating Footprint stops a detached gh command before it can finish", async () => {
  const dir = scratch();
  const ready = join(dir, "ready");
  const finished = join(dir, "finished");
  const gh = join(dir, "gh");
  writeFileSync(gh, '#!/bin/sh\n: > "$1"\n/bin/sleep 0.7\n: > "$2"\n', { mode: 0o755 });
  const runner = join(import.meta.dir, "../src/adapters/gh-remote.ts");
  const source = `import { runGh } from ${JSON.stringify(runner)};
await runGh(${JSON.stringify(gh)}, ${JSON.stringify(dir)}, ${JSON.stringify([ready, finished])}, 3000, 1024);`;
  const parent = Bun.spawn([process.execPath, "-e", source], { cwd: dir, stdout: "ignore", stderr: "ignore" });
  try {
    for (let i = 0; i < 300 && !existsSync(ready); i += 1) await Bun.sleep(10);
    expect(existsSync(ready)).toBe(true);
    parent.kill("SIGTERM");
    await parent.exited;
    await Bun.sleep(800);
    expect(existsSync(finished)).toBe(false);
  } finally {
    if (parent.exitCode === null && parent.signalCode === null) parent.kill("SIGKILL");
  }
});

describe("finding gh", () => {
  test("a PATH without gh resolves to null; one with it, to its path", () => {
    const empty = scratch();
    expect(resolveGh(empty)).toBeNull();
    const { gh, dir } = standIn({});
    expect(resolveGh(dir)).toBe(gh);
  });
});

describe("the open pull requests over the fake (src/pulls.ts)", () => {
  test("each listed pull request carries its changed files, or null when gh would not list them", async () => {
    const r = await listOpenPullRequests(memoryGh({ listings: [LISTED], files: { 7: FILES[7]! } }), 100);
    expect(r).toEqual({ branchSnapshot: LISTED, pullRequests: [{ ...LISTED[0]!, files: FILES[7]! }, { ...LISTED[1]!, files: null }], limit: 100 });
  });

  test("a head that is another commit in the second listing is marked moved", async () => {
    const moved = [LISTED[0]!, { ...LISTED[1]!, headCommit: HEAD }];
    const r = await listOpenPullRequests(memoryGh({ listings: [LISTED, moved], files: FILES }), 100);
    expect(r).toMatchObject({ pullRequests: [{ number: 7 }, { number: 8, headMoved: true }] });
    expect("pullRequests" in r && "headMoved" in r.pullRequests[0]!).toBe(false);
  });

  test("a second listing that fails confirms no head, so every head counts as moved", async () => {
    const r = await listOpenPullRequests(memoryGh({ listings: [LISTED, { code: "gh.rate_limited", reason: RATE_LIMIT }], files: FILES }), 100);
    expect(r).toMatchObject({ pullRequests: [{ number: 7, headMoved: true }, { number: 8, headMoved: true }] });
  });

  test("a first listing that fails is the result", async () => {
    expect(await listOpenPullRequests(memoryGh({ listings: [{ code: "gh.unauthenticated", reason: NOT_LOGGED_IN }] }), 100)).toEqual({ code: "gh.unauthenticated", reason: NOT_LOGGED_IN });
  });
});

describe("GitHub CI test evidence", () => {
  const request = { repository: "o/r", base: BASE, head: HEAD };
  const runPath = (check: number) => `repos/o/r/check-runs/${check}`;
  const context = {
    target: "cli", suite: "test", shard: "shard-1", options: ["--verbose"],
    matrix: [{ name: "runner", value: "linux" }],
  };
  const payload = {
    version: 1,
    checkedOutCommit: HEAD,
    run: "ci-43",
    jobs: [
      { job: "linux-1", attempt: 1, context, result: { state: "results", cases: [{ name: "parse", parameters: ["empty"], outcomes: ["failed", "passed"] }] } },
      { job: "arm-1", attempt: 1, context: { ...context, shard: "shard-2" }, result: { state: "absent-shard" } },
    ],
  } as const;
  const check = {
    id: 93,
    app: { id: 20 },
    head_sha: HEAD,
    status: "completed",
    output: { summary: JSON.stringify(payload) },
  };
  const read = (raw: NonNullable<Scenario["api"]>["raw"], base?: number, budget?: number) => {
    const { gh, dir } = standIn({ api: { raw } });
    return githubTestEvidence(gh, dir, { app: 20, head: 93, ...(base === undefined ? {} : { base }) }, remoteAllowance(budget)).read(request);
  };
  const supplied = (data: object) => ({ [runPath(93)]: { out: JSON.stringify(data) } });

  test("attributes results to the trusted check ID, app and actual checkout", async () => {
    const evidence = await read(supplied(check));
    expect(evidence).toEqual({
      base: { state: "unavailable", reason: "not-found" },
      head: {
        state: "observed", revision: {
          repository: "o/r", checkedOutCommit: HEAD, run: "ci-43",
          source: "https://github.com/o/r/runs/93", jobs: payload.jobs,
        },
      },
    });
  });

  const decode = (data: object) => decodeTestCheck(JSON.stringify(data), request.repository, 93, 20);

  test("refuses evidence from another app with the same apparent checkout", () => {
    expect(decode({ ...check, app: { id: 21 } })).toEqual({ state: "unavailable", reason: "untrusted-publisher" });
  });

  test("refuses a result claiming a different checkout from the authenticated source", () => {
    expect(decode({ ...check, head_sha: TIP })).toEqual({ state: "unavailable", reason: "unreadable" });
  });

  test("retains an authenticated synthetic merge revision accurately", () => {
    const evidence = decode({ ...check, head_sha: TIP,
      output: { summary: JSON.stringify({ ...payload, checkedOutCommit: TIP }) },
    });
    expect(evidence).toMatchObject({ state: "observed", revision: { checkedOutCommit: TIP } });
  });

  test("reports an unreadable versioned payload", () => {
    const evidence = decode({ ...check, output: { summary: '{"version":2}' } });
    expect(evidence).toEqual({ state: "unavailable", reason: "unreadable" });
  });

  test("retains valid jobs when another job's results are unreadable", () => {
    const invalid = { ...payload.jobs[1], result: { state: "results", cases: [{ name: "bad", parameters: [], outcomes: ["bogus"] }] } };
    const evidence = decode({ ...check,
      output: { summary: JSON.stringify({ ...payload, jobs: [payload.jobs[0], invalid] }) },
    });
    expect(evidence).toMatchObject({
      state: "observed", revision: { jobs: [
        payload.jobs[0],
        { context: { shard: "shard-2" }, result: { state: "unreadable" } },
      ] },
    });
  });

  test("keeps an identifiable retry whose result is missing", () => {
    const later = { job: "linux-2", attempt: 2, context };
    const evidence = decode({ ...check,
      output: { summary: JSON.stringify({ ...payload, jobs: [payload.jobs[0], later] }) },
    });
    expect(evidence).toMatchObject({
      state: "observed", revision: { jobs: [
        payload.jobs[0], { ...later, result: { state: "unreadable" } },
      ] },
    });
  });

  test("reports unidentifiable jobs without losing an attributable sibling", () => {
    const evidence = decode({ ...check,
      output: { summary: JSON.stringify({ ...payload, jobs: [payload.jobs[0], { job: "no-context" }] }) },
    });
    expect(evidence).toMatchObject({
      state: "observed", revision: { jobs: [payload.jobs[0]], unattributedJobs: 1 },
    });
  });

  test("reports an uncompleted publisher check as pending", () => {
    expect(decode({ ...check, status: "in_progress" })).toEqual({ state: "unavailable", reason: "pending" });
  });

  test("shares the remote allowance across both revisions", async () => {
    const evidence = await read({ ...supplied(check), [runPath(91)]: { err: "gh: Not Found (HTTP 404)", code: 1 } }, 91, 1);
    expect(evidence).toEqual({
      base: { state: "unavailable", reason: "not-found" },
      head: { state: "unavailable", reason: "budget-exhausted" },
    });
  });
});
