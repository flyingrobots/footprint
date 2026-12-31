import type { RemoteAllowance } from "../remote.ts";
// The gh adapter (flyingrobots/footprint#107): the only code that runs gh or reads its JSON.
//
// Every gh call footprint makes is here, all through `gh pr` and `gh api`:
//
//   gh pr list --state open --json number,title,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,baseRefOid --limit <n>
//   gh api repos/<owner>/<repo>/pulls/<number>/files?per_page=100 --hostname <host> --paginate --slurp
//   gh repo view --json nameWithOwner,url
//   gh api repos/{owner}/{repo}/compare/<base>...<head>                       (src/adapters/gh-remote.ts)
//   gh api -H 'Accept: application/vnd.github.raw' repos/{owner}/{repo}/contents/<path>?ref=<sha>
//   gh api user --jq .login
//   gh pr view <pr> --json headRefOid --jq .headRefOid
//   gh api repos/{owner}/{repo}/issues/<pr>/comments --paginate --jq <one JSON object per comment>
//   gh api --method POST  repos/{owner}/{repo}/issues/<pr>/comments --input - --jq <id and url>
//   gh api --method PATCH repos/{owner}/{repo}/issues/comments/<id> --input - --jq <id and url>
//
// Each answer is decoded here with zod into footprint's own types: a listed pull request, a
// repository, a comment, a written comment. The comment body is encoded here, as the JSON gh sends.
// An answer that cannot be decoded is a stated failure with a code, never a throw: the code that
// already named the case where one did (gh.list_unreadable, gh.compare_unpinned, gh.call_failed),
// gh.response_invalid otherwise. `{owner}/{repo}` is gh's own placeholder, filled from the working
// directory's remote.
//
// `gh` missing, unauthenticated or rate-limited is a stated limitation, never an omitted section:
// an absent signal that reads as a clean signal is worse than no signal.
//
// test/gh-adapter.test.ts holds this adapter and test/fakes/gh.ts to one contract.

import { z } from "zod";
import { runBounded } from "./bounded.ts";
import type { PullComment } from "../comment.ts";
import type { ListedPullRequest, PullsFailure } from "../pulls.ts";
import type { GhFailure, GhPort, GhRepository, WrittenComment } from "../ports/index.ts";
import { MAX_CONTENT_BYTES, remoteAllowance, REMOTE_TIMEOUT_MS } from "../remote.ts";
import type { Failure } from "../symbols.ts";
import { ghRemote, runGh } from "./gh-remote.ts";
import { addedPatchLines } from "./pull-patch.ts";

export interface GhCliOptions {
  /** At most this many `gh api` reads of contents and compares per run. */
  readonly remoteBudget?: number;
  readonly allowance?: RemoteAllowance;
  /** Each of those reads is stopped after this long. */
  readonly remoteTimeoutMs?: number;
}

/** `gh` on PATH, or on `path` when it is given, or null. Nothing is installed and nothing is prompted for. */
export function resolveGh(path?: string): string | null {
  return path === undefined ? Bun.which("gh") : Bun.which("gh", { PATH: path });
}

/**
 * Why `gh` could not answer, from what it said. The codes are stable; the reason is gh's own
 * message, because a paraphrase of an authentication failure helps nobody.
 */
export function classifyFailure(stderr: string, exitCode: number): PullsFailure {
  const said = stderr.trim().split("\n").filter((l) => l !== "").join("; ") || `(no message, exit ${exitCode})`;
  if (/rate limit|HTTP 429|too many requests/i.test(said)) return { code: "gh.rate_limited", reason: said };
  if (/auth login|not logged in|requires authentication|authentication failed|bad credentials|HTTP 401/i.test(said)) {
    return { code: "gh.unauthenticated", reason: said };
  }
  if (/no git remotes|not a git repository|known GitHub host|could not determine/i.test(said)) {
    return { code: "gh.no_remote", reason: said };
  }
  return { code: "gh.list_failed", reason: said };
}

const FIELDS = "number,title,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,baseRefOid";
const COMMENTS_JQ = ".[] | {id, login: .user.login, body, created_at, html_url} | @json";
const WRITTEN_JQ = "{id, html_url} | @json";
const COMMENT_BODY_JQ = "{id, body} | @json";
const PullFilePages = z.array(z.array(z.object({ filename: z.string().min(1) }))).min(1);
const CommentBody = z.object({ id: z.number(), body: z.string() });
/** `gh repo view` is stopped after this long. */
const REPO_VIEW_TIMEOUT_MS = 20_000;

/** gh run from `location`, in the working directory `cwd`. */
export function ghCli(location: string, cwd: string, opts: GhCliOptions = {}): GhPort {
  const timeoutMs = opts.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS;
  const responseLimit = 64 * MAX_CONTENT_BYTES;
  const call = async (args: readonly string[], options: { input?: string; deadline?: number; includeCommand?: boolean } = {}): Promise<string | GhFailure> => {
    const named = `gh ${args.slice(0, 3).join(" ")}`;
    const deadline = options.deadline ?? timeoutMs;
    const r = await runGh(location, cwd, args, deadline, responseLimit, options.input);
    if (r === "timeout") return { code: "gh.timeout", reason: `${named} did not answer within ${deadline} ms and was stopped` };
    if (r === "interrupted") return { code: "gh.interrupted", reason: `${named} was interrupted by a signal` };
    if (r === "too_large") return { code: "gh.content_too_large", reason: `${named} exceeded the ${responseLimit}-byte response limit` };
    if (r.code !== 0) {
      const f = noteFailure(classifyFailure(r.err, r.code));
      return { code: f.code === "gh.list_failed" ? "gh.call_failed" : f.code, reason: options.includeCommand !== false ? `${named} failed: ${f.reason}` : f.reason };
    }
    return r.out;
  };

  const allowance = opts.allowance ?? remoteAllowance(opts.remoteBudget);
  const remote = ghRemote(location, cwd, {
    ...(opts.remoteBudget === undefined ? {} : { budget: opts.remoteBudget }),
    ...(opts.allowance === undefined ? {} : { allowance: opts.allowance }),
    timeoutMs: opts.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS,
  });
  const rateLimit = () => remote.rateLimit();
  const noteFailure = <T extends Failure>(failure: T): T => {
    remote.recordRateLimit(failure);
    return failure;
  };
  let repositoryRead: Promise<GhRepository | Failure> | undefined;

  const repository = () => {
    const refusal = rateLimit();
    if (refusal !== null) return Promise.resolve(refusal);
    return repositoryRead ??= (async () => {
      const view = await call(["repo", "view", "--json", "nameWithOwner,url"], { deadline: opts.remoteTimeoutMs ?? REPO_VIEW_TIMEOUT_MS, includeCommand: false });
      return typeof view === "string" ? decodeRepository(view) : view;
    })();
  };

  const list = async (limit: number): Promise<readonly ListedPullRequest[] | PullsFailure> => {
    const refusal = rateLimit();
    if (refusal !== null) return refusal;
    const listed = await call(["pr", "list", "--state", "open", "--json", FIELDS, "--limit", String(limit)], { includeCommand: false });
    if (typeof listed === "string") return decodePullList(listed);
    const { code, reason } = listed;
    if (code === "gh.rate_limited" || code === "gh.unauthenticated" || code === "gh.no_remote") return { code, reason };
    return { code: "gh.list_failed", reason };
  };

  return {
    location,
    openPullRequests: list,
    async changedFiles(pullRequest) {
      if (rateLimit() !== null) return null;
      const repo = await repository();
      if ("code" in repo) return null;
      const url = z.url({ protocol: /^https?$/ }).safeParse(repo.url);
      if (!url.success) return null;
      const endpoint = `repos/${repo.nameWithOwner}/pulls/${pullRequest}/files?per_page=100`;
      const out = await call(["api", endpoint, "--hostname", new URL(url.data).host, "--paginate", "--slurp"]);
      if (typeof out !== "string") return null;
      const json = parseJson(out);
      const pages = json.ok ? PullFilePages.safeParse(json.value) : null;
      if (!pages?.success) return null;
      const paths = pages.data.flat().map((file) => file.filename);
      // GitHub truncates this endpoint at 3000 files. At the cap, completeness is unknown.
      return paths.length < 3000 ? paths : null;
    },
    async addedLines(pullRequest, maxBytes) {
      const paused = rateLimit();
      if (paused !== null) return paused;
      if (!allowance.tryRead("patches")) return { code: "gh.remote_budget_spent", reason: "No remote reads remained available for patches." };
      const decoder = new TextDecoder();
      let bytes = 0;
      const limited = {
        decode(chunk?: Uint8Array, options?: { stream?: boolean }) {
          bytes += chunk?.byteLength ?? 0;
          return bytes > maxBytes ? "" : decoder.decode(chunk, options);
        },
      };
      const diff = await runBounded([location, "pr", "diff", String(pullRequest), "--color", "never"],
        cwd, opts.remoteTimeoutMs ?? REMOTE_TIMEOUT_MS, `gh pr diff #${pullRequest}`, undefined, limited);
      if (!diff.ok) {
        allowance.recordFailure();
        return { code: "gh.pull_patch_failed", reason: "GitHub did not return the pull request diff within the run limits." };
      }
      if (diff.code !== 0) {
        allowance.recordFailure();
        const failure = noteFailure(classifyFailure(diff.err, diff.code));
        return { code: failure.code, reason: "GitHub could not read the pull request diff." };
      }
      const lines = bytes > maxBytes
        ? { code: "gh.pull_patch_budget", reason: "The pull request diff exceeded the byte limit." }
        : addedPatchLines(diff.out);
      if ("code" in lines) allowance.recordFailure();
      return lines;
    },
    repository,
    remote,
    rateLimit,
    async login() {
      const out = await call(["api", "user", "--jq", ".login"]);
      return typeof out === "string" ? out.trim() : out;
    },
    async headCommit(pullRequest) {
      const out = await call(["pr", "view", String(pullRequest), "--json", "headRefOid", "--jq", ".headRefOid"]);
      if (typeof out !== "string") return out;
      const head = out.trim();
      if (!/^[0-9a-f]{40}$/.test(head)) {
        return { code: "gh.call_failed", reason: `gh pr view ${pullRequest} answered ${JSON.stringify(head)} for the head commit, not a commit id`, remedy: "run gh pr view by hand to see why" };
      }
      return head;
    },
    async comments(pullRequest) {
      const endpoint = `repos/{owner}/{repo}/issues/${pullRequest}/comments`;
      const out = await call(["api", endpoint, "--paginate", "--jq", COMMENTS_JQ]);
      return typeof out === "string" ? decodeComments(out, `gh api ${endpoint}`) : out;
    },
    async commentBody(id) {
      const endpoint = `repos/{owner}/{repo}/issues/comments/${id}`;
      const label = `gh api ${endpoint}`;
      const out = await call(["api", endpoint, "--jq", COMMENT_BODY_JQ]);
      if (typeof out !== "string") return out;
      const json = parseJson(out);
      const parsed = json.ok ? CommentBody.safeParse(json.value) : null;
      if (parsed?.success === true && parsed.data.id === id) return parsed.data.body;
      return { code: "gh.response_invalid", reason: `${label} did not return the requested comment body.` };
    },
    async createComment(pullRequest, body) {
      const out = await call(["api", "--method", "POST", `repos/{owner}/{repo}/issues/${pullRequest}/comments`, "--input", "-", "--jq", WRITTEN_JQ], { input: encodeBody(body) });
      return typeof out === "string" ? decodeWritten(out, "gh api --method POST") : out;
    },
    async updateComment(id, body) {
      const out = await call(["api", "--method", "PATCH", `repos/{owner}/{repo}/issues/comments/${id}`, "--input", "-", "--jq", WRITTEN_JQ], { input: encodeBody(body) });
      return typeof out === "string" ? decodeWritten(out, "gh api --method PATCH") : out;
    },
  };
}

// --- Encoding and decoding -------------------------------------------------------------------

/** The request body of a comment write, as gh's `--input -` reads it. */
function encodeBody(body: string): string {
  return JSON.stringify({ body });
}

type Json = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

function parseJson(text: string): Json {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : String(e) };
  }
}

/** Where a zod issue is, as `body` or `files[0].patch`. */
function where(issues: readonly z.core.$ZodIssue[]): string {
  const issue = issues[0];
  if (issue === undefined) return "";
  const at = issue.path.reduce<string>((s, k) => (typeof k === "number" ? `${s}[${k}]` : s === "" ? String(k) : `${s}.${String(k)}`), "");
  return `${at === "" ? "" : `${at}: `}${issue.message}`;
}

// gh pr list --json. A row is read field by field, as it always was: a row without a numeric
// `number` is left out, a title that is not text is empty, a draft is only `true`, and any other
// field of the wrong type is absent.
const optional = <T extends z.ZodType>(schema: T) => schema.optional().catch(undefined);
const ListedRow = z.object({
  number: z.number(),
  title: z.string().catch(""),
  isDraft: z.unknown().optional(),
  headRefOid: optional(z.string()),
  headRefName: optional(z.string()),
  isCrossRepository: optional(z.boolean()),
  baseRefName: optional(z.string()),
  baseRefOid: optional(z.string()),
});
const ListedRows = z.array(z.unknown());

/** `gh pr list --json` as the pull requests it lists, or gh.list_unreadable. Pure. */
export function decodePullList(text: string): readonly ListedPullRequest[] | PullsFailure {
  const unreadable = (why: string): PullsFailure => ({ code: "gh.list_unreadable", reason: `gh pr list --json returned output footprint could not read: ${why}` });
  const json = parseJson(text);
  if (!json.ok) return unreadable(json.message);
  const rows = ListedRows.safeParse(json.value);
  if (!rows.success) return unreadable("gh pr list did not return an array");
  // A row that is not an object (which used to throw), or a number that is not finite (which used to
  // be listed as null), means gh answered something footprint does not understand: the whole listing
  // is unreadable, never a shorter one. A row with no numeric number is skipped, as it always was.
  for (const [i, value] of rows.data.entries()) {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return unreadable(`row ${i + 1} is not an object`);
    if ("number" in value && typeof value.number === "number" && !Number.isFinite(value.number)) return unreadable(`row ${i + 1}'s number is not a finite number`);
  }
  return rows.data.flatMap((value) => {
    const row = ListedRow.safeParse(value);
    if (!row.success) return [];
    const r = row.data;
    return [{
      number: r.number,
      title: r.title,
      isDraft: r.isDraft === true,
      ...(r.headRefOid === undefined ? {} : { headCommit: r.headRefOid }),
      ...(r.headRefName === undefined ? {} : { headBranch: r.headRefName }),
      ...(r.isCrossRepository === undefined ? {} : { crossRepository: r.isCrossRepository }),
      ...(r.baseRefName === undefined ? {} : { baseBranch: r.baseRefName }),
      ...(r.baseRefOid === undefined ? {} : { baseCommit: r.baseRefOid }),
    }];
  });
}

const Repository = z.object({ nameWithOwner: z.string(), url: z.string() });

/** `gh repo view --json nameWithOwner,url` as the repository, or gh.response_invalid. Pure. */
export function decodeRepository(text: string): GhRepository | Failure {
  const json = parseJson(text);
  if (!json.ok) return { code: "gh.response_invalid", reason: `gh repo view did not answer with JSON: ${json.message}` };
  const repo = Repository.safeParse(json.value);
  if (!repo.success) return { code: "gh.response_invalid", reason: `gh repo view answered a repository footprint could not read: ${where(repo.error.issues)}` };
  return { nameWithOwner: repo.data.nameWithOwner, url: repo.data.url };
}

// One comment per line, as COMMENTS_JQ prints it. `login` is null for a deleted account.
const Comment = z.object({ id: z.number(), login: z.string().nullable(), body: z.string(), created_at: z.string(), html_url: z.string().optional() });

/** The comments listing as comments, or gh.response_invalid naming the line. Pure. */
export function decodeComments(text: string, label: string): readonly PullComment[] | GhFailure {
  const comments: PullComment[] = [];
  const lines = text.split("\n");
  for (const [i, line] of lines.entries()) {
    if (line.trim() === "") continue;
    const invalid = (why: string): GhFailure => ({ code: "gh.response_invalid", reason: `${label} answered a comment footprint could not read, on line ${i + 1}: ${why}` });
    const json = parseJson(line);
    if (!json.ok) return invalid(json.message);
    const c = Comment.safeParse(json.value);
    if (!c.success) return invalid(where(c.error.issues));
    comments.push({ id: c.data.id, login: c.data.login, body: c.data.body, created_at: c.data.created_at, ...(c.data.html_url === undefined ? {} : { url: c.data.html_url }) });
  }
  return comments;
}

const Written = z.object({ id: z.number(), html_url: z.string() });

/** A comment write's answer as the comment GitHub stored, or gh.response_invalid. Pure. */
export function decodeWritten(text: string, label: string): WrittenComment | GhFailure {
  const remedy = "the comment may have been written: look at the pull request before running footprint comment again";
  const json = parseJson(text.trim());
  if (!json.ok) return { code: "gh.response_invalid", reason: `${label} did not answer with JSON: ${json.message}`, remedy };
  const w = Written.safeParse(json.value);
  if (!w.success) return { code: "gh.response_invalid", reason: `${label} answered a comment footprint could not read: ${where(w.error.issues)}`, remedy };
  return { id: w.data.id, url: w.data.html_url };
}
