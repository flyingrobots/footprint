// One Footprint comment per pull request (flyingrobots/footprint#59).
//
// `footprint comment <pr> --report <file> --reason <text> [--change <text>] [--remarks <text>]`
// finds the pull request's Footprint comment and updates it in place, or creates it, and appends
// one row to the Changelog at its foot. The comment is identified by a hidden marker on its first
// line. A comment someone else wrote is never edited. GitHub is read and written through the
// GhPort: the login, the head commit, the comments, and one create or update. gh runs, and its
// JSON is decoded, only in the adapter (src/adapters/gh.ts, flyingrobots/footprint#107).
//
// The Changelog's shape and the size bound are pure functions below; the run is `commentCommand`.
import { adoptsRetiredPublication, comparePublications, readEvaluation, readPublication, showObservedHead } from "./report-freshness.ts";
import { resolve } from "node:path";
import { createHash } from "node:crypto";
import type { CommandContext } from "./adapters/output.ts";
import { COMMENT_REPORT_LIMIT, REPORT_LIMIT } from "./bound.ts";
import { parseArgs } from "./args.ts";
import { cellText, noMentions } from "./cell.ts";
import { decodeSummary } from "./adapters/report-summary.ts";
import { compareReports } from "./report-summary.ts";
import type { ClockPort, FilesPort, GhFailure, GhPort, WrittenComment } from "./ports/index.ts";

/** The first line of the Footprint comment, and the only thing that identifies it. */
export const MARKER = "<!-- footprint:report -->";
/** The owner's summary line, byte for byte. */
export const CHANGELOG_OPEN = "<details><summary>Changelog</summary>";
/** The owner's header lines, byte for byte. */
export const CHANGELOG_HEADER: readonly string[] = ["| Timestamp | SHA | Change | Reason | Remarks |", "| --------- | --- | ------ | ------ | ------- |"];
const CHANGELOG_CLOSE = "</details>";
/** How a comment posted before the marker existed is recognised: the report's own first heading. */
const REPORT_HEADING = /^#{1,2} Footprint[ \t]*(?:\r?\n|$)/;
const ADOPTED = "Adopted an earlier Footprint comment that carried no marker.";
export { cellText };

export interface ChangelogRow {
  readonly timestamp: string;
  readonly sha: string;
  readonly change: string;
  readonly reason: string;
  readonly remarks: string;
}

export function rowLine(r: ChangelogRow): string {
  return `| ${[r.timestamp, r.sha, r.change, r.reason, r.remarks].map(cellText).join(" | ")} |`;
}

/** The rows a comment's Changelog already carries, verbatim, and how many it says were dropped. */
export interface Changelog {
  readonly rows: readonly string[];
  readonly dropped: number;
}

const DROPPED = /(\d+) older Changelog rows? dropped/;

function droppedNotice(n: number): string {
  return `<sub>${n} older Changelog row${n === 1 ? "" : "s"} dropped to keep this comment within GitHub's ${REPORT_LIMIT}-character limit.</sub>`;
}

/** The Changelog at the foot of a comment body; none is no rows. */
export function parseChangelog(body: string): Changelog {
  const lines = body.split(/\r?\n/);
  const at = lines.lastIndexOf(CHANGELOG_OPEN);
  if (at < 0) return { rows: [], dropped: 0 };
  const rows: string[] = [];
  let dropped = 0;
  for (const line of lines.slice(at + 1)) {
    if (line === CHANGELOG_CLOSE) break;
    if (line.startsWith("|") && !CHANGELOG_HEADER.includes(line)) rows.push(line);
    const m = DROPPED.exec(line);
    if (m !== null) dropped = Number(m[1]);
  }
  return { rows, dropped };
}

export interface Built {
  readonly body: string;
  /** Every row the body carries, the new one last. */
  readonly rows: readonly string[];
  /** Older rows dropped in all, this run's and every earlier run's. */
  readonly dropped: number;
}

function assemble(report: string, rows: readonly string[], dropped: number): string {
  return [
    MARKER,
    report.trimEnd(),
    "",
    // The blank line after the summary is not in the owner's shape, and is needed: without it
    // GitHub renders the table inside <details> as raw text (checked with `gh api markdown`).
    CHANGELOG_OPEN,
    "",
    ...CHANGELOG_HEADER,
    ...rows,
    ...(dropped > 0 ? ["", droppedNotice(dropped)] : []),
    "",
    CHANGELOG_CLOSE,
  ].join("\n");
}

/**
 * The comment: the marker, the report, and the Changelog with `row` appended, at most `limit`
 * characters. When every row does not fit, the oldest are dropped and the count is stated, added
 * to whatever earlier runs dropped. Throws when not even the new row fits beside the report.
 */
export function buildComment(report: string, changelog: Changelog, row: string, limit: number = REPORT_LIMIT): Built {
  const content = report.replace(/^(?:[ \t]*\r?\n)+/, "");
  const all = [...changelog.rows, row];
  for (let keep = all.length; keep >= 1; keep--) {
    const rows = all.slice(all.length - keep);
    const dropped = changelog.dropped + (all.length - keep);
    // The whole body, once: text footprint did not write reaches it by many paths, and a backtick
    // in any of them can free a handle (flyingrobots/footprint#78).
    const body = noMentions(assemble(content, rows, dropped));
    if (body.length <= limit) return { body, rows, dropped };
  }
  throw new Error(`the comment is too long: a ${content.length}-character report leaves no room for one Changelog row under ${limit} characters`);
}

export interface PullComment {
  readonly id: number;
  /** Null for a comment by an account GitHub has deleted. */
  readonly login: string | null;
  readonly body: string;
  readonly created_at: string;
  readonly url?: string;
}

export type Target =
  | { readonly kind: "marked"; readonly comment: PullComment; readonly others: readonly PullComment[] }
  | { readonly kind: "legacy"; readonly comment: PullComment; readonly others: readonly PullComment[] }
  | { readonly kind: "foreign"; readonly comment: PullComment }
  | { readonly kind: "none" };

const isMarked = (c: PullComment) => c.body.split(/\r?\n/, 1)[0]!.trim() === MARKER;
const isLegacy = (c: PullComment) => REPORT_HEADING.test(c.body.trimStart());
const newestFirst = (a: PullComment, b: PullComment) => b.created_at.localeCompare(a.created_at) || b.id - a.id;

/**
 * Which comment to write. The most recent marked comment by `login`; failing that, a marked
 * comment by anyone else, which is refused; failing that, the most recent unmarked comment by
 * `login` that opens with the report's heading, which is adopted; failing that, none.
 */
export function findTarget(comments: readonly PullComment[], login: string): Target {
  const marked = comments.filter(isMarked).sort(newestFirst);
  const mine = marked.filter((c) => c.login === login);
  if (mine.length > 0) return { kind: "marked", comment: mine[0]!, others: mine.slice(1) };
  if (marked.length > 0) return { kind: "foreign", comment: marked[0]! };
  const legacy = comments.filter((c) => c.login === login && isLegacy(c)).sort(newestFirst);
  if (legacy.length > 0) return { kind: "legacy", comment: legacy[0]!, others: legacy.slice(1) };
  return { kind: "none" };
}

/** UTC ISO-8601 to the second, as the clock reads now. */
export function timestamp(clock: ClockPort): string {
  return new Date(clock.now()).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** GitHub's own short form of a commit id. */
const SHORT_SHA = 7;

class Refused extends Error {
  constructor(readonly code: string, readonly problem: string, readonly remedy: string, readonly target?: string) {
    super(problem);
  }
}

/** A gh answer, or the refusal it is when gh failed. */
function answered<T extends object | string>(r: T | GhFailure, gh: GhPort): T {
  if (typeof r === "object" && "code" in r && "reason" in r) {
    throw new Refused(r.code, r.reason, r.remedy ?? "run the same gh command by hand to see why; nothing was written by this run unless its result line says so", gh.location);
  }
  return r;
}

/** What the comment command reads from the host: the report file, the time for its Changelog row, and GitHub. */
export interface CommentSystem {
  readonly files: FilesPort;
  readonly clock: ClockPort;
  /** Null when gh is not installed. */
  readonly gh: GhPort | null;
  readonly retiredPublicationIssuer?: string;
}

/** The `comment` command. */
export async function commentCommand(ctx: CommandContext, args: readonly string[], system: CommentSystem): Promise<void> {
  try {
    await post(ctx, args, system);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    ctx.out.error({ code: e.code, problem: e.problem, remedy: e.remedy, ...(e.target === undefined ? {} : { remedyTarget: e.target }) });
  }
}

const USAGE = "footprint comment <pr> --report <file> --reason <text> [--change <text>] [--remarks <text>]";

async function post(ctx: CommandContext, argv: readonly string[], system: CommentSystem): Promise<void> {
  const out = ctx.out;
  const parsed = parseArgs(argv, ["--report", "--change", "--reason", "--remarks"]);
  if (!parsed.ok) throw new Refused("args.invalid", parsed.problem, `usage: ${USAGE}`);
  const { positionals, flags } = parsed;
  const pr = positionals[0];
  if (positionals.length !== 1 || pr === undefined || !/^[1-9][0-9]*$/.test(pr)) {
    throw new Refused("args.invalid", `expected one pull request number, got ${JSON.stringify(positionals)}`, `usage: ${USAGE}`);
  }
  for (const f of ["--report", "--reason"]) {
    if (flags[f] === undefined) throw new Refused("args.invalid", `${f} is required`, `usage: ${USAGE}`);
  }
  const reportPath = resolve(ctx.cwd, flags["--report"]!);
  const report = await system.files.readText(reportPath);
  if (typeof report !== "string") {
    throw new Refused("report.unreadable", `the report ${reportPath} could not be read: ${report.reason}`, "write the report with `footprint <range> --human > <file>` first", reportPath);
  }
  if (report.trim() === "") throw new Refused("report.unreadable", `the report ${reportPath} is empty`, "write the report with `footprint <range> --human > <file>` first", reportPath);

  const gh = system.gh;
  if (gh === null) throw new Refused("gh.not_found", "gh is not installed or not on PATH; the comment cannot be read or written without it", "install gh and run gh auth login");
  const number = Number(pr);
  const login = answered(await gh.login(), gh);
  const comments = answered(await gh.comments(number), gh);

  const target = findTarget(comments, login);
  if (target.kind === "foreign") {
    throw new Refused(
      "comment.other_author",
      `the Footprint comment on #${pr} (${target.comment.id}) was written by ${target.comment.login}, not ${login}; footprint never edits another user's comment, and will not post a second one`,
      `run footprint comment as ${target.comment.login}, or ask them to remove the marker line from their comment`,
    );
  }
  out.step(
    target.kind === "none" ? `no Footprint comment on #${pr}: creating one` : `${target.kind === "legacy" ? "adopting" : "updating"} comment ${target.comment.id} on #${pr}`,
    target.kind === "marked"
      ? `its first line is ${MARKER} and ${login} wrote it`
      : target.kind === "legacy"
        ? `no comment carries ${MARKER}; this is the most recent by ${login} that opens with a Footprint report heading`
        : `no comment carries ${MARKER}, and none by ${login} opens with a Footprint report heading`,
  );
  if ((target.kind === "marked" || target.kind === "legacy") && target.others.length > 0) {
    out.warning({
      code: "comment.duplicates",
      problem: `${target.others.length} more Footprint comment${target.others.length === 1 ? "" : "s"} by ${login} on #${pr} left as they are: ${target.others.map((c) => c.id).join(", ")}`,
      remedy: "delete them by hand if they are no longer wanted; footprint updates only the most recent",
    });
  }

  const evaluation = readEvaluation(report);
  const saved = target.kind === "none" ? "" : target.comment.body;
  const previous = readEvaluation(saved);
  const publication = readPublication(report);
  const previousPublication = readPublication(saved);
  const adopts = login === "github-actions[bot]" && publication !== undefined && publication !== "unreadable" &&
    previousPublication !== undefined && previousPublication !== "unreadable" &&
    publication.issuer !== previousPublication.issuer &&
    (adoptsRetiredPublication(publication, previousPublication) ||
      previousPublication.issuer === system.retiredPublicationIssuer);
  if (publication === "unreadable" || previousPublication === "unreadable" ||
      (previousPublication !== undefined && publication?.issuer !== previousPublication.issuer && !adopts)) {
    throw new Refused("comment.publication_unconfirmed",
      "The managed Footprint publisher could not verify a shared workflow identity.",
      "Render and publish from the workflow that owns the comment.");
  }
  if ((previous !== undefined || publication !== undefined) && evaluation === undefined) {
    throw new Refused("comment.evaluation_unidentified",
      "The incoming report has no readable evaluation identity.",
      "Render a report from the current pull request head with this version of Footprint.");
  }
  const older = publication !== undefined && previousPublication !== undefined
    ? !adopts && comparePublications(publication, previousPublication) < 0
    : evaluation !== undefined && previous !== undefined && evaluation.evaluatedAt < previous.evaluatedAt;
  if (older) {
    throw new Refused("comment.evaluation_superseded",
      "A newer Footprint evaluation is already on this pull request.",
      "Render a new report from the current pull request head.");
  }
  const head = answered(await gh.headCommit(number), gh);
  if (previous?.head === head && evaluation?.head !== head) {
    throw new Refused("comment.evaluation_superseded",
      "The existing Footprint already describes the live pull request head.",
      "Render a new report from the current pull request head.");
  }
  const reportForPosting = evaluation === undefined ? report : showObservedHead(report, evaluation, head);
  if (evaluation?.head != null && evaluation.head !== head) {
    out.warning({
      code: "comment.head_moved",
      problem: "GitHub reported head " + head + " after Footprint evaluated " + evaluation.head + ".",
      remedy: "Evaluate the observed pull request head and publish the refreshed report.",
      remedyTarget: head,
    });
  }
  const carried = target.kind === "none" ? { rows: [], dropped: 0 } : parseChangelog(target.comment.body);
  const remarks = [flags["--remarks"] ?? "", target.kind === "legacy" ? ADOPTED : ""].filter((x) => x.trim() !== "").join(" ");
  const change = flags["--change"] ?? compareReports(
    target.kind !== "none",
    target.kind === "none" ? undefined : decodeSummary(target.comment.body),
    decodeSummary(report),
  );
  const row: ChangelogRow = { timestamp: timestamp(system.clock), sha: head.slice(0, SHORT_SHA), change, reason: flags["--reason"]!, remarks };
  let built: Built;
  try {
    built = buildComment(reportForPosting, carried, rowLine(row));
  } catch (e) {
    throw new Refused("comment.too_long", e instanceof Error ? e.message : String(e), `write the report with --max-chars ${COMMENT_REPORT_LIMIT}`, reportPath);
  }
  const dropping = built.dropped - carried.dropped;
  out.step(
    `changelog: ${carried.rows.length} row${carried.rows.length === 1 ? "" : "s"} carried, one appended${dropping > 0 ? `, ${dropping} oldest dropped` : ""}`,
    `rows are append-only and carried verbatim, oldest first; the comment is held to GitHub's ${REPORT_LIMIT} characters, and the newest rows are kept when they do not all fit`,
  );

  let written: WrittenComment | null = null;
  let recovered: PullComment | null = null;
  const normalize = (body: string) => body.replace(/\r\n?/g, "\n");
  if (!ctx.dryRun) {
    const answer = target.kind === "none" ? await gh.createComment(number, built.body) : await gh.updateComment(target.comment.id, built.body);
    if ("code" in answer && (answer.code === "gh.timeout" || answer.code === "gh.content_too_large" || answer.code === "gh.interrupted")) {
      const sent = normalize(built.body);
      if (target.kind === "none") {
        const before = new Set(comments.map((comment) => comment.id));
        const after = await gh.comments(number);
        if (!("code" in after)) {
          const matches = after.filter((comment) => !before.has(comment.id) && comment.login === login && normalize(comment.body) === sent);
          if (matches.length === 1) recovered = matches[0]!;
        }
      } else {
        const saved = await gh.commentBody(target.comment.id);
        if (typeof saved === "string" && normalize(saved) === sent) recovered = target.comment;
      }
      if (recovered === null) {
        throw new Refused(answer.code, `${answer.reason}. Footprint could not confirm the saved comment.`,
          "Check the pull request for the intended comment before rerunning Footprint.", gh.location);
      }
    } else {
      written = answered(answer, gh);
    }
  }
  if (written !== null) {
    const saved = await gh.commentBody(written.id);
    if (typeof saved !== "string") {
      out.warning({
        code: "comment.readback_unavailable",
        problem: `GitHub accepted the write, but Footprint could not read comment ${written.id} (${saved.code}).`,
        remedy: "Open the saved comment and check its contents.",
        remedyTarget: written.url,
      });
    } else {
      const digest = (body: string) => createHash("sha256").update(body).digest("hex");
      const sent = normalize(built.body);
      const returned = normalize(saved);
      if (sent.length !== returned.length || digest(sent) !== digest(returned)) {
        out.warning({
          code: "comment.readback_mismatch",
          problem: `GitHub returned a different body for comment ${written.id}: sent ${built.body.length} characters, read ${saved.length} characters.`,
          remedy: "Open the saved comment and check its contents.",
          remedyTarget: written.url,
        });
      }
    }
  }
  const id = written?.id ?? recovered?.id ?? (target.kind === "none" ? null : target.comment.id);
  out.result({
    kind: "comment",
    outcome: {
      pullRequest: number,
      action: target.kind === "none" ? "created" : "updated",
      adopted: target.kind === "legacy",
      dryRun: ctx.dryRun,
      comment: { id, url: written?.url ?? recovered?.url ?? null },
      headSha: row.sha,
      row,
      changelog: { rows: built.rows.length, carried: carried.rows.length, dropped: built.dropped },
      chars: built.body.length,
      limit: REPORT_LIMIT,
    },
  });
}

