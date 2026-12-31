// The gh adapter's remote reads (flyingrobots/footprint#55, #107): the read-only `gh api` calls
// the symbol level falls back to when a pull request's commits are not in the clone.
//
// Two calls, both GET, both naming only commit ids and the file's own path:
//
//   gh api repos/{owner}/{repo}/compare/<baseRefOid>...<headRefOid>
//   gh api -H 'Accept: application/vnd.github.raw' repos/{owner}/{repo}/contents/<path>?ref=<sha>
//
// The compare is decoded here with zod into a RemoteCompare: `merge_base_commit.sha` is the merge
// base, and each file's `patch` is the diff from that merge base to the head. An answer that does
// not pin the comparison to exact commits is gh.compare_unpinned, never an empty answer. Each call
// runs under a deadline with its stdout capped. The budget, the cache and the stop after a rate
// limit are footprint's own rules, in src/remote.ts.

import { z } from "zod";
import { killGroup, type ByteReader } from "./bounded.ts";
import { FULL_COMMIT, MAX_CONTENT_BYTES, REMOTE_TIMEOUT_MS, boundedRemote, compareLabel, contentLabel,
  type CommitPullRequest, type LinkedIssueBatch, type PullIssueLinks, type Remote, type RemoteAllowance,
  type RemoteApi, type RemoteCompare } from "../remote.ts";
import type { Failure, SymbolFailure } from "../symbols.ts";
import type { TestPort, TestSide } from "../ports/tests.ts";
import { classifyFailure } from "./gh.ts";
import { decodeLinkedIssues, decodePullIssueLinks, LINKED_PULL_QUERY, linkedIssueQuery } from "./gh-issues.ts";
import { decodeOpenIssueSearch, openIssueQuery } from "./gh-issue-search.ts";
import { decodeTestCheck } from "./gh-test-evidence.ts";
import { ISSUE_SEARCH_PAGE_SIZE } from "../open-issue-mentions.ts";

// GitHub's compare. Read in the order footprint has always checked it: the merge base, then the
// file list, then each file, where an entry without a file name is left out.
const MergeBase = z.object({ merge_base_commit: z.object({ sha: z.string().regex(FULL_COMMIT) }) });
const FileList = z.object({ files: z.array(z.unknown()) });
const FileEntry = z.object({ filename: z.string(), status: z.unknown().optional(), patch: z.unknown().optional() });

/** `gh api repos/.../compare/...` as the merge base it pins and the patches of its files. Pure. */
export function parseCompare(text: string): RemoteCompare | SymbolFailure {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { code: "gh.compare_unpinned", reason: "the GitHub compare answered output that is not JSON, so there is no exact merge base" };
  }
  const base = MergeBase.safeParse(v);
  if (!base.success) {
    return { code: "gh.compare_unpinned", reason: "the GitHub compare did not state its merge base as a commit id (merge_base_commit.sha), so the comparison is not pinned to exact commits" };
  }
  const files = FileList.safeParse(v);
  if (!files.success) return { code: "gh.compare_unpinned", reason: "the GitHub compare carried no file list" };
  const patches = new Map<string, string | SymbolFailure>();
  for (const f of files.data.files) {
    const parsed = FileEntry.safeParse(f);
    if (!parsed.success) continue;
    const e = parsed.data;
    if (e.status === "renamed" || e.status === "copied") {
      patches.set(e.filename, { code: "gh.patch_unavailable", reason: `GitHub reports ${e.filename} as ${String(e.status)}, and its patch is against another path; footprint reads renames as unknown rather than guess` });
    } else if (typeof e.patch !== "string") {
      patches.set(e.filename, { code: "gh.patch_unavailable", reason: `GitHub gave no patch for ${e.filename} (it omits one for binary files and very large diffs)` });
    } else {
      patches.set(e.filename, e.patch);
    }
  }
  return { mergeBase: base.data.merge_base_commit.sha, patches };
}

/** The path of a contents read: each segment percent-encoded, so `#`, `?` and `%` in a file name stay in the path. */
export function contentsPath(sha: string, path: string): string {
  return `repos/{owner}/{repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${sha}`;
}

interface Ran { readonly code: number; readonly out: string; readonly err: string }

const activeGh = new Set<ReturnType<typeof Bun.spawn>>();

function stopGhOnExit(exitCode: number): never {
  for (const proc of activeGh) killGroup(proc);
  process.exit(exitCode);
}

const interruptGh = () => stopGhOnExit(130);
const terminateGh = () => stopGhOnExit(143);

/** `gh` with its stdout capped; killed at the deadline, or when stdout passes the cap. */
export async function runGh(gh: string, cwd: string, args: readonly string[], timeoutMs: number, maxBytes: number, input?: string): Promise<Ran | "timeout" | "too_large" | "interrupted"> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([gh, ...args], { cwd, stdout: "pipe", stderr: "pipe", stdin: input === undefined ? "ignore" : new Blob([input]), detached: true });
  } catch (e) {
    return { code: 127, out: "", err: `gh could not start: ${e instanceof Error ? e.message : String(e)}` };
  }
  if (activeGh.size === 0) {
    process.on("SIGINT", interruptGh);
    process.on("SIGTERM", terminateGh);
  }
  activeGh.add(proc);
  try {
    const outReader = (proc.stdout as ReadableStream<Uint8Array>).getReader();
    const errReader = (proc.stderr as ReadableStream<Uint8Array>).getReader();
    let tooLarge = false;
    const drain = async (reader: ByteReader, cap: number, isOut: boolean): Promise<string> => {
      const decoder = new TextDecoder();
      let text = "";
      let bytes = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.length;
        if (bytes > cap) {
          if (isOut) { tooLarge = true; killGroup(proc); }
          reader.cancel().catch(() => {});
          return text;
        }
        text += decoder.decode(value, { stream: true });
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<"timeout">((resolve) => { timer = setTimeout(() => resolve("timeout"), timeoutMs); });
    const done = Promise.all([proc.exited, drain(outReader, maxBytes, true), drain(errReader, 64 * 1024, false)]);
    const settled = await Promise.race([done, deadline]);
    clearTimeout(timer);
    if (settled === "timeout") {
      killGroup(proc);
      outReader.cancel().catch(() => {}); errReader.cancel().catch(() => {});
      done.catch(() => {});
      return "timeout";
    }
    if (tooLarge) return "too_large";
    const [code, out, err] = settled;
    if (proc.signalCode !== null && proc.signalCode !== undefined) {
      killGroup(proc);
      return "interrupted";
    }
    return { code, out, err };
  } finally {
    activeGh.delete(proc);
    if (activeGh.size === 0) {
      process.off("SIGINT", interruptGh);
      process.off("SIGTERM", terminateGh);
    }
  }
}

/** The two reads over `gh api`, unbounded: each call runs, under its deadline, when asked. */
const CommitPulls = z.array(z.object({
  number: z.int().positive(),
  merged_at: z.string().nullable(),
  merge_commit_sha: z.string().regex(FULL_COMMIT).nullable(),
  base: z.object({ ref: z.string().min(1), repo: z.object({ full_name: z.string().min(1) }) }),
}));

function decodeCommitPulls(text: string): readonly CommitPullRequest[] | Failure {
  let data: unknown;
  try { data = JSON.parse(text); } catch {
    return { code: "gh.response_invalid", reason: "GitHub's commit pull request response was not JSON." };
  }
  const pulls = CommitPulls.safeParse(data);
  if (!pulls.success) return { code: "gh.response_invalid", reason: "GitHub returned invalid commit pull request associations." };
  if (pulls.data.length >= 100) return { code: "gh.commit_pulls_truncated", reason: "GitHub reached the commit pull request response limit." };
  return pulls.data.filter((pull) => pull.merged_at !== null).map((pull) => ({
    number: pull.number, baseRepository: pull.base.repo.full_name, baseBranch: pull.base.ref, mergeCommit: pull.merge_commit_sha,
  }));
}

export function ghApi(gh: string, cwd: string, timeoutMs: number = REMOTE_TIMEOUT_MS): RemoteApi {
  const read = async (args: string[], what: string, maxBytes: number,
    decodePartial?: (out: string) => LinkedIssueBatch | PullIssueLinks | Failure,
  ): Promise<string | SymbolFailure> => {
    const r = await runGh(gh, cwd, args, timeoutMs, maxBytes);
    if (r === "timeout") return { code: "gh.timeout", reason: `gh api for ${what} did not answer within ${timeoutMs} ms and was stopped` };
    if (r === "interrupted") return { code: "gh.remote_failed", reason: `gh api for ${what} was interrupted by a signal` };
    if (r === "too_large") return { code: "gh.content_too_large", reason: `${what} is larger than ${maxBytes} bytes, which footprint does not read` };
    if (r.code !== 0) {
      const f = classifyFailure(r.err, r.code);
      if (f.code === "gh.rate_limited") return { ...f, code: f.code };
      const partial = decodePartial?.(r.out);
      if (partial !== undefined) {
        if (!("code" in partial)) return r.out;
        if (partial.code === "gh.rate_limited") return { code: partial.code, reason: partial.reason };
      }
      return { code: "gh.remote_failed", reason: `gh api for ${what} failed: ${f.reason}` };
    }
    return r.out;
  };
  return {
    timeoutMs,
    async compare(base, head) {
      const out = await read(["api", `repos/{owner}/{repo}/compare/${base}...${head}`], compareLabel(base, head), 64 * MAX_CONTENT_BYTES);
      return typeof out === "string" ? parseCompare(out) : out;
    },
    async commitPullRequests(commit) {
      const out = await read(["api", `repos/{owner}/{repo}/commits/${commit}/pulls?per_page=100`], `pull requests associated with ${commit.slice(0, 12)}`, 8 * MAX_CONTENT_BYTES);
      return typeof out === "string" ? decodeCommitPulls(out) : out;
    },
    async pullIssueLinks(number) {
      const out = await read([
        "api", "graphql", "-f", "query=" + LINKED_PULL_QUERY, "-F", "owner={owner}", "-F", "name={repo}",
        "-F", "number=" + number,
      ], "links on pull request #" + number, MAX_CONTENT_BYTES, decodePullIssueLinks);
      return typeof out === "string" ? decodePullIssueLinks(out) : out;
    },
    async linkedIssues(repository, numbers) {
      const query = linkedIssueQuery(repository, numbers);
      if (typeof query !== "string") return query;
      const [owner, name] = repository.split("/");
      const out = await read([
        "api", "graphql", "-f", "query=" + query, "-f", "owner=" + owner, "-f", "name=" + name,
      ], "linked issues in " + repository, 8 * MAX_CONTENT_BYTES,
      text => decodeLinkedIssues(text, numbers));
      return typeof out === "string" ? decodeLinkedIssues(out, numbers) : out;
    },
    async searchOpenIssues(repository, term) {
      const query = openIssueQuery(repository, term);
      if (typeof query !== "string") return query;
      const out = await read([
        "api", "search/issues", "--method", "GET", "-f", "q=" + query,
        "-F", "per_page=" + ISSUE_SEARCH_PAGE_SIZE,
      ], "open issues in " + repository, 4 * MAX_CONTENT_BYTES);
      return typeof out === "string" ? decodeOpenIssueSearch(out) : out;
    },
    content: (sha, path) => read(["api", "-H", "Accept: application/vnd.github.raw", contentsPath(sha, path)], contentLabel(sha, path), MAX_CONTENT_BYTES),
  };
}

/**
 * The real remote reader, over `gh`: `budget` calls per run (counted when started, cached by
 * request), `timeoutMs` each, and no further call after a rate limit.
 */
export function ghRemote(gh: string, cwd: string, opts: { budget?: number; timeoutMs?: number; allowance?: RemoteAllowance } = {}): Remote {
  return boundedRemote(ghApi(gh, cwd, opts.timeoutMs ?? REMOTE_TIMEOUT_MS), { ...(opts.budget === undefined ? {} : { budget: opts.budget }), ...(opts.allowance === undefined ? {} : { allowance: opts.allowance }) });
}

/** Read exact check IDs from an operator-approved GitHub App. The report cannot select its publisher. */
export function githubTestEvidence(
  gh: string, cwd: string, selection: TestCheckSelection, allowance: RemoteAllowance,
  shared?: Pick<Remote, "rateLimit" | "recordRateLimit">,
): TestPort {
  let rateLimited = false;
  const read = async (repository: string, id: number | undefined): Promise<TestSide> => {
    if (id === undefined) return { state: "unavailable", reason: "not-found" };
    if (rateLimited || shared?.rateLimit()) return { state: "unavailable", reason: "rate-limited" };
    if (!allowance.tryRead("tests")) return { state: "unavailable", reason: "budget-exhausted" };
    const args = ["api", `repos/${repository}/check-runs/${id}`, "--hostname", "github.com"];
    const result = await runGh(gh, cwd, args, REMOTE_TIMEOUT_MS, MAX_CONTENT_BYTES);
    if (typeof result !== "string" && result.code === 0) {
      const check = decodeTestCheck(result.out, repository, id, selection.app);
      if (check.state === "unavailable" && check.reason !== "pending") allowance.recordFailure();
      return check;
    }
    allowance.recordFailure();
    if (result === "timeout" || result === "interrupted") return { state: "unavailable", reason: "provider-error" };
    if (result === "too_large") return { state: "unavailable", reason: "unreadable" };
    const failure = classifyFailure(result.err, result.code);
    if (failure.code === "gh.rate_limited") {
      rateLimited = true;
      shared?.recordRateLimit(failure);
      return { state: "unavailable", reason: "rate-limited" };
    }
    return { state: "unavailable", reason: /HTTP 404/.test(result.err) ? "not-found" : "provider-error" };
  };
  return {
    async read({ repository }) {
      // A refused or rate-limited base read can stop the head read.
      const base = await read(repository, selection.base);
      const head = await read(repository, selection.head);
      return { base, head };
    },
  };
}

export interface TestCheckSelection {
  readonly app: number;
  readonly base?: number;
  readonly head?: number;
}
