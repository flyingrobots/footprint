// One Footprint comment per pull request (flyingrobots/footprint#59, CM-1 to CM-4 in
// docs/topics/comment/test-plan.md). The comment runner uses the production CLI adapter and
// validates its output with the real schemas. File reads and GitHub state are in memory.
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { SCHEMAS, type MainOptions } from "@flyingrobots/parley-emit";
import { runCli, type CliHooks } from "../src/adapters/output.ts";
import { CHANGELOG_HEADER, CHANGELOG_OPEN, MARKER, buildComment, cellText, commentCommand, parseChangelog, rowLine, type PullComment } from "../src/comment.ts";
import { COMMENT_REPORT_LIMIT, REPORT_LIMIT } from "../src/bound.ts";
import { decodeSummary, encodeSummary } from "../src/adapters/report-summary.ts";
import { readEvaluation, showObservedHead } from "../src/report-freshness.ts";
import { compose } from "../src/footprint.ts";
import { compositionSections, gutCheck } from "../src/render.ts";
import type { ReportSummary } from "../src/report-summary.ts";
import type { GhPort } from "../src/ports/index.ts";
import { memoryGh } from "./fakes/gh.ts";
import { fixedClock, memoryFiles } from "./fakes/system.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const SCRATCH = mkdtempSync(join(tmpdir(), "footprint-comment-"));
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));
const HEAD = "0123456789abcdef0123456789abcdef01234567";
const NEXT_HEAD = "fedcba9876543210fedcba9876543210fedcba98";

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const byPair = new Map<string, ReturnType<typeof ajv.compile>>();
for (const s of SCHEMAS) byPair.set(`${s.id}@${s.version}`, ajv.compile(s.schema));
byPair.set("footprint.comment@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.comment.schema.json"), "utf8"))));

type Line = Record<string, unknown> & { _schema: { id: string; version: string } };
function validateAll(text: string, stream: string): Line[] {
  expect(text === "" || text.endsWith("\n")).toBe(true);
  return text.split("\n").filter((l) => l !== "").map((raw, i) => {
    const obj = JSON.parse(raw) as Line;
    const key = `${obj._schema.id}@${obj._schema.version}`;
    const v = byPair.get(key);
    if (!v) throw new Error(`${stream}:${i + 1} no schema for ${key}`);
    if (!v(obj)) throw new Error(`${stream}:${i + 1} ${key}: ${ajv.errorsText(v.errors)}`);
    return obj;
  });
}

type Readback = "match" | "crlf" | "truncated" | "altered" | "missing";
type CommentCall = { kind: "create" | "update" | "read"; number: number };

function world(comments: PullComment[] = [], login = "me", readback: Readback = "match") {
  const dir = mkdtempSync(join(SCRATCH, "world-"));
  const report = join(dir, "report.md");
  let reportText = "## Footprint\n\n**1 file, +1/-0** · `origin/main...origin/x`\n";
  let head = HEAD;
  let stored: PullComment[] = comments;
  const calls: CommentCall[] = [];
  const backing = memoryGh({ comments, login, pr: 7 });
  const gh: GhPort = {
    ...backing,
    async headCommit(n) { return n === 7 ? head : backing.headCommit(n); },
    async createComment(number, body) {
      calls.push({ kind: "create", number });
      return backing.createComment(number, body);
    },
    async updateComment(number, body) {
      calls.push({ kind: "update", number });
      return backing.updateComment(number, body);
    },
    async commentBody(number) {
      calls.push({ kind: "read", number });
      const body = await backing.commentBody(number);
      if (typeof body !== "string") return body;
      switch (readback) {
        case "match": return body;
        case "crlf": return body.replace(/\n/g, "\r\n");
        case "truncated": return body.slice(0, -5);
        case "altered": return "X" + body.slice(1);
        case "missing": return { code: "gh.remote_failed", reason: "gh: Not Found (HTTP 404)" };
      }
    },
  };
  return {
    dir, report, gh,
    get reportText() { return reportText; },
    writeReport: (value: string) => { reportText = value; },
    setHead: (value: string) => { head = value; },
    state: () => ({ comments: stored, calls: [...calls] }),
    async refresh() {
      const latest = await backing.comments(7);
      if ("code" in latest) throw new Error(latest.reason);
      stored = [...latest];
    },
  };
}

async function comment(w: ReturnType<typeof world>, args: string[], opts: { gh?: boolean } = {}) {
  let stdout = "";
  let stderr = "";
  const hooks: CliHooks & MainOptions = {
    cwd: w.dir,
    env: { XDG_STATE_HOME: join(w.dir, "receipts") },
    stdout: { write: (line) => { stdout += line; } },
    stderr: { write: (line) => { stderr += line; } },
    history: null,
    inputs: () => [],
    resolved: async (resolvedArgs, command) => ({ command, args: resolvedArgs }),
    async prepareCredentials() { throw new Error("The comment fixture entered credential preparation"); },
  };
  const status = await runCli(
    ["comment", ...args],
    {
      async footprint() { throw new Error("The comment fixture entered the wrong command"); },
      async board() { throw new Error("The comment fixture entered the board command"); },
      comment: (ctx, resolvedArgs) => commentCommand(ctx, resolvedArgs, {
        files: memoryFiles({ [w.report]: w.reportText }),
        clock: fixedClock(Date.now()),
        gh: opts.gh === false ? null : w.gh,
      }),
    },
    hooks,
  );
  await w.refresh();
  return { stdout, stderr, status };
}

const writes = (s: ReturnType<ReturnType<typeof world>["state"]>) => s.calls.filter((call) => call.kind !== "read");
const changelogRows = (body: string) => {
  const at = body.lastIndexOf(CHANGELOG_OPEN);
  return body.slice(at).split("\n").filter((l) => l.startsWith("| ") && !CHANGELOG_HEADER.includes(l));
};
const run1 = ["7", "--change", "First report", "--reason", "Pull request opened", "--remarks", "none"];

test("a fresh posting runner compares the saved comment and honors explicit Change text", async () => {
  const summary: ReportSummary = {
    subject: HEAD, base: NEXT_HEAD, target: NEXT_HEAD, files: 3, added: 12, removed: 4,
    open: null, intersecting: null, exportsAdded: null, exportsRemoved: null, exportsChanged: null, receipt: null,
  };
  const write = (w: ReturnType<typeof world>, value: ReportSummary) =>
    w.writeReport("# Footprint\n\nSaved report.\n\n" + encodeSummary(value) + "\n");
  const args = (w: ReturnType<typeof world>) => ["7", "--report", w.report, "--reason", "Review"];
  const first = world();
  write(first, summary);
  expect((await comment(first, args(first))).status).toBe(0);
  const initial = first.state().comments[0];
  if (initial === undefined) throw Error("expected the initial comment");
  expect(changelogRows(initial.body)[0]).toContain("First report");
  expect(decodeSummary(initial.body)).toEqual(summary);

  const fresh = world([initial]);
  const nextSummary = { ...summary, target: "2".repeat(40), added: 13 };
  write(fresh, nextSummary);
  expect((await comment(fresh, args(fresh))).status).toBe(0);
  const updated = fresh.state().comments[0];
  if (updated === undefined) throw Error("expected the updated comment");
  expect(updated.id).toBe(initial.id);
  expect(changelogRows(updated.body).at(-1)).toContain("Comparison target changed. Added lines 12 → 13");
  expect(decodeSummary(updated.body)).toEqual(nextSummary);

  fresh.writeReport("# Footprint\n\nAn older renderer.\n");
  expect((await comment(fresh, args(fresh))).status).toBe(0);
  expect(changelogRows(fresh.state().comments[0]!.body).at(-1)).toContain("Previous report baseline unavailable");
  expect((await comment(fresh, [...args(fresh), "--change", "Manual observation"])).status).toBe(0);
  expect(changelogRows(fresh.state().comments[0]!.body).at(-1)).toContain("Manual observation");
});

test("a timed-out comment creation is reconciled by reading the saved body", async () => {
  const w = world();
  const create = w.gh.createComment;
  w.gh.createComment = async (number, body) => {
    await create(number, body);
    return { code: "gh.timeout", reason: "write timed out" };
  };
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).toBe(0);
  expect(writes(w.state())).toHaveLength(1);
  expect(validateAll(run.stdout, "stdout").find((line) => line.event === "result")).toMatchObject({
    action: "created", comment: { id: w.state().comments[0]?.id, url: expect.stringContaining("#issuecomment-") },
  });
});

test("a timed-out comment update is reconciled by reading the existing comment ID", async () => {
  const existing = { id: 11, login: "me", body: MARKER + "\n\n# Footprint", url: "https://github.com/o/r/pull/7#issuecomment-11", created_at: "2026-12-01T00:00:00Z" };
  const w = world([existing]);
  const update = w.gh.updateComment;
  w.gh.updateComment = async (id, body) => {
    await update(id, body);
    return { code: "gh.timeout", reason: "write timed out" };
  };
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).toBe(0);
  expect(w.state().calls).toEqual([{ kind: "update", number: existing.id }, { kind: "read", number: existing.id }]);
  expect(validateAll(run.stdout, "stdout").find((line) => line.event === "result")).toMatchObject({
    action: "updated", comment: { id: existing.id, url: existing.url },
  });
});

test("a timed-out creation with no matching saved body requires verification before rerunning", async () => {
  const w = world();
  let attempts = 0;
  w.gh.createComment = async () => {
    attempts += 1;
    return { code: "gh.timeout", reason: "write timed out" };
  };
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).toBe(2);
  expect(attempts).toBe(1);
  expect(validateAll(run.stderr, "stderr")).toMatchObject([{
    code: "gh.timeout", remedy: expect.stringContaining("before rerunning"),
  }]);
  expect(w.state().comments).toEqual([]);
});

test("verifies saved comment contents by id and keeps a successful write result", async () => {
  for (const mode of ["match", "crlf", "truncated", "altered", "missing"] as const) {
    const w = world([], "me", mode);
    const run = await comment(w, [...run1, "--report", w.report]);
    expect(run.status).toBe(0);
    const stored = w.state().comments[0];
    if (stored === undefined) throw Error("Expected a successful comment write");
    const reads = w.state().calls.filter(({ kind, number }) => kind === "read" && number === stored.id);
    expect(reads).toHaveLength(1);
    expect(writes(w.state())).toHaveLength(1);
    const warnings = validateAll(run.stderr, "stderr");
    if (mode === "match" || mode === "crlf") expect(warnings).toEqual([]);
    if (mode === "missing") expect(warnings).toMatchObject([{ code: "comment.readback_unavailable" }]);
    if (mode === "truncated" || mode === "altered") {
      const size = stored.body.length;
      expect(warnings).toMatchObject([{ code: "comment.readback_mismatch" }]);
      expect(warnings[0]?.problem).toContain(`sent ${size} characters`);
      expect(warnings[0]?.problem).toContain(`read ${mode === "truncated" ? size - 5 : size} characters`);
    }
    expect(validateAll(run.stdout, "stdout").find((line) => line.event === "result")).toMatchObject({
      action: "created", comment: { id: stored.id },
    });
  }
});

describe("the Footprint comment (flyingrobots/footprint#59)", () => {
  // CM-1a
  test("creates one marked comment with a one-row Changelog when the pull request has none", async () => {
    const w = world();
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const s = w.state();
    expect(s.comments).toHaveLength(1);
    const body = s.comments[0]!.body;
    expect(body.split("\n")[0]).toBe(MARKER);
    expect(body).toContain("**1 file, +1/-0**");
    expect(changelogRows(body)).toHaveLength(1);
    expect(writes(s).map((c) => c.kind)).toEqual(["create"]);
    const result = validateAll(r.stdout, "stdout").find((l) => l.event === "result")!;
    expect(result).toMatchObject({ pull_request: 7, action: "created", adopted: false, dry_run: false, head_sha: HEAD.slice(0, 7), comment: { id: s.comments[0]!.id } });
  });

  // CM-2c
  test("the row is a UTC timestamp to the second and the head's 7-character SHA", async () => {
    const w = world();
    // The stamp is taken during the run: no earlier than the second it started, no later than it
    // ended. Bounded by the run itself, not by a guess at how long a run takes.
    const before = Math.floor(Date.now() / 1000) * 1000;
    expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
    const after = Date.now();
    const [row] = changelogRows(w.state().comments[0]!.body);
    const cells = row!.slice(2, -2).split(" | ");
    expect(cells[0]).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
    expect(Date.parse(cells[0]!)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(cells[0]!)).toBeLessThanOrEqual(after);
    expect(cells.slice(1)).toEqual([HEAD.slice(0, 7), "First report", "Pull request opened", "none"]);
  });

  // CM-1b, CM-4a
  test("a second run updates that comment in place: one comment, rows preserved in order, the new row last", async () => {
    const w = world([{ id: 1, login: "someone", body: "LGTM", created_at: "2026-11-20T00:00:00Z" }]);
    const first = await comment(w, [...run1, "--report", w.report]);
    expect(first.status).toBe(0);
    const before = w.state().comments.find((c) => c.body.startsWith(MARKER))!;
    const firstRows = changelogRows(before.body);
    w.setHead(NEXT_HEAD);
    w.writeReport("## Footprint\n\n**2 files, +3/-1** · `origin/main...origin/x`\n");
    const second = await comment(w, ["7", "--report", w.report, "--change", "One more file", "--reason", "New commits pushed", "--remarks", "Review fix"]);
    expect(second.status).toBe(0);
    const s = w.state();
    const marked = s.comments.filter((c) => c.body.startsWith(MARKER));
    expect(marked).toHaveLength(1);
    expect(marked[0]!.id).toBe(before.id);
    expect(s.comments.find((c) => c.id === 1)!.body).toBe("LGTM");
    expect(marked[0]!.body).toContain("**2 files, +3/-1**");
    expect(marked[0]!.body).not.toContain("**1 file, +1/-0**");
    const rows = changelogRows(marked[0]!.body);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(firstRows[0]!);
    expect(rows[1]).toContain(`| ${NEXT_HEAD.slice(0, 7)} | One more file | New commits pushed | Review fix |`);
    expect(writes(s).map((c) => c.kind)).toEqual(["create", "update"]);
    for (const r of [first, second]) { validateAll(r.stdout, "stdout"); validateAll(r.stderr, "stderr"); }
    const result = validateAll(second.stdout, "stdout").find((l) => l.event === "result")!;
    expect(result).toMatchObject({ action: "updated", adopted: false, changelog: { rows: 2, carried: 1, dropped: 0 } });

    const help = await comment(w, ["--help"]);
    expect(help.status).toBe(0);
    const h = validateAll(help.stdout, "stdout");
    expect(h.filter((o) => o.event === "command").map((o) => o.name)).toEqual(["comment"]);
    expect(h.filter((o) => o.event === "schema").map((o) => `${o.id}@${o.version}`)).toContain("footprint.comment@1.0.0");
  });

  // CM-1c
  test("adopts the most recent unmarked Footprint comment by the current user, and says so in Remarks", async () => {
    const w = world([
      { id: 10, login: "me", body: "## Footprint\n\nold", created_at: "2026-11-20T00:00:00Z" },
      { id: 11, login: "me", body: "## Footprint\n\nnewer", created_at: "2026-11-21T00:00:00Z" },
      { id: 12, login: "me", body: "an ordinary comment", created_at: "2026-11-22T00:00:00Z" },
    ]);
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.status).toBe(0);
    const s = w.state();
    expect(s.comments.find((c) => c.id === 10)!.body).toBe("## Footprint\n\nold");
    expect(s.comments.find((c) => c.id === 12)!.body).toBe("an ordinary comment");
    const adopted = s.comments.find((c) => c.id === 11)!;
    expect(adopted.body.split("\n")[0]).toBe(MARKER);
    const rows = changelogRows(adopted.body);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatch(/\| none Adopted an earlier Footprint comment[^|]*\|$/);
    expect(writes(s)).toHaveLength(1);
    expect(writes(s)[0]).toEqual({ kind: "update", number: 11 });
    expect(validateAll(r.stdout, "stdout").find((l) => l.event === "result")).toMatchObject({ action: "updated", adopted: true });
  });

  test("adopts an unmarked report with the current level-one title", async () => {
    const w = world([{ id: 21, login: "me", body: "# Footprint\n\nPrevious report", created_at: "2026-11-21T00:00:00Z" }]);
    const result = await comment(w, [...run1, "--report", w.report]);
    expect(result.status).toBe(0);
    const state = w.state();
    expect(state.comments).toHaveLength(1);
    expect(state.comments[0]).toMatchObject({ id: 21 });
    expect(state.comments[0]?.body).toStartWith(MARKER);
    expect(writes(state)[0]?.kind).toBe("update");
  });

  test("adopting a report whose marker is missing preserves its Changelog", async () => {
    const oldRow = rowLine({
      timestamp: "2026-11-21T00:00:00Z", sha: "abcdef0", change: "Original report", reason: "First review", remarks: "none",
    });
    const body = ["# Footprint", "", "Previous report", "", CHANGELOG_OPEN, "", ...CHANGELOG_HEADER, oldRow, "", "</details>"].join("\n");
    const w = world([{ id: 23, login: "me", body, created_at: "2026-11-21T00:00:00Z" }]);
    const result = await comment(w, [...run1, "--report", w.report]);
    expect(result.status).toBe(0);
    const updated = w.state().comments.find((item) => item.id === 23);
    const rows = changelogRows(updated?.body ?? "");
    expect(rows).toHaveLength(2);
    expect(rows[0]).toBe(oldRow);
  });

  // CM-1d
  test("never edits another user's comment: a marked comment by someone else is refused and nothing is written", async () => {
    const w = world([{ id: 20, login: "someone", body: `${MARKER}\n## Footprint\n\ntheirs`, created_at: "2026-11-20T00:00:00Z" }]);
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.status).toBe(2);
    const err = validateAll(r.stderr, "stderr").find((l) => l.event === "error")!;
    expect(err.code).toBe("comment.other_author");
    expect(String(err.problem)).toContain("someone");
    const s = w.state();
    expect(writes(s)).toEqual([]);
    expect(s.comments).toHaveLength(1);
    expect(s.comments[0]!.body).toBe(`${MARKER}\n## Footprint\n\ntheirs`);
  });

  // CM-1e
  test("an unmarked Footprint comment by another user is left alone and a new one is created", async () => {
    const w = world([{ id: 30, login: "someone", body: "## Footprint\n\ntheirs", created_at: "2026-11-20T00:00:00Z" }]);
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.status).toBe(0);
    const s = w.state();
    expect(s.comments).toHaveLength(2);
    expect(s.comments[0]!.body).toBe("## Footprint\n\ntheirs");
    expect(s.comments[1]!.body.split("\n")[0]).toBe(MARKER);
    expect(writes(s).map((c) => c.kind)).toEqual(["create"]);
  });

  // CM-3c
  test("a report at the 57344 bound with a long Changelog posts at or under 65536", async () => {
    const rows = Array.from({ length: 300 }, (_, i) => rowLine({ timestamp: "2026-11-01T00:00:00Z", sha: "abcdef0", change: `change ${i} ${"c".repeat(80)}`, reason: "New commits pushed", remarks: "r".repeat(60) }));
    const old = buildComment("## Footprint\n\nold", { rows: [], dropped: 0 }, rows[0]!).body.replace(rowLine({ timestamp: "2026-11-01T00:00:00Z", sha: "abcdef0", change: `change 0 ${"c".repeat(80)}`, reason: "New commits pushed", remarks: "r".repeat(60) }), rows.join("\n"));
    const w = world([{ id: 40, login: "me", body: old, created_at: "2026-11-20T00:00:00Z" }]);
    w.writeReport(`## Footprint\n\n${"x".repeat(COMMENT_REPORT_LIMIT - 20)}`);
    expect(w.reportText.length).toBeLessThanOrEqual(COMMENT_REPORT_LIMIT);
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.status).toBe(0);
    const body = w.state().comments[0]!.body;
    expect(body.length).toBeLessThanOrEqual(REPORT_LIMIT);
    expect(body).toMatch(/\d+ older Changelog rows? dropped/);
    expect(changelogRows(body).at(-1)).toContain("| First report | Pull request opened | none |");
  });

  // CM-3d
  test("a report too long to leave room for one row is an error and nothing is written", async () => {
    const w = world();
    w.writeReport("y".repeat(65500));
    const r = await comment(w, [...run1, "--report", w.report]);
    expect(r.status).toBe(2);
    expect(validateAll(r.stderr, "stderr").find((l) => l.event === "error")!.code).toBe("comment.too_long");
    expect(writes(w.state())).toEqual([]);
  });

  // CM-4b
  test("gh absent is an error line, and --dry-run writes nothing", async () => {
    const w = world();
    const absent = await comment(w, [...run1, "--report", w.report], { gh: false });
    expect(absent.status).toBe(2);
    expect(validateAll(absent.stderr, "stderr").find((l) => l.event === "error")!.code).toBe("gh.not_found");

    const dry = await comment(w, [...run1, "--report", w.report, "--dry-run"]);
    expect(dry.status).toBe(0);
    expect(validateAll(dry.stdout, "stdout").find((l) => l.event === "result")).toMatchObject({ action: "created", dry_run: true, comment: { id: null, url: null } });
    expect(writes(w.state())).toEqual([]);
    expect(w.state().comments).toEqual([]);
  });

  // CM-4c
  test("bad arguments are error lines and nothing is written", async () => {
    const w = world();
    const cases: [string[], string][] = [
      [["7", "--change", "c", "--reason", "r"], "args.invalid"],
      [["7", "--report", w.report, "--change", "c"], "args.invalid"],
      [["seven", "--report", w.report, "--change", "c", "--reason", "r"], "args.invalid"],
      [["7", "--report", join(w.dir, "missing.md"), "--change", "c", "--reason", "r"], "report.unreadable"],
    ];
    for (const [args, code] of cases) {
      const r = await comment(w, args);
      expect(r.status).toBe(2);
      expect(validateAll(r.stderr, "stderr").find((l) => l.event === "error")!.code).toBe(code);
    }
    expect(writes(w.state())).toEqual([]);
  });
});

describe("the Changelog", () => {
  const row = (i: number, width = 300) => rowLine({ timestamp: "2026-11-01T00:00:00Z", sha: "abcdef0", change: `c${i} ${"x".repeat(width)}`, reason: "r", remarks: "m" });

  // CM-2a
  test("cell text has pipes escaped and newlines as <br>", () => {
    expect(cellText("a | b\r\nc\nd")).toBe("a \\| b<br>c<br>d");
    expect(cellText("  ")).toBe("—");
    const line = rowLine({ timestamp: "2026-11-23T00:00:00Z", sha: "abcdef0", change: "x|y", reason: "one\ntwo", remarks: "" });
    expect(line).toBe("| 2026-11-23T00:00:00Z | abcdef0 | x\\|y | one<br>two | — |");
    expect(line.split(/(?<!\\)\|/).length - 2).toBe(5);
  });

  // CM-2b
  test("the Changelog is the last thing in the comment, in the owner's shape", () => {
    const { body } = buildComment("## Footprint\n\nreport", { rows: [], dropped: 0 }, row(1, 5));
    const lines = body.split("\n");
    expect(lines[0]).toBe(MARKER);
    expect(lines.at(-1)).toBe("</details>");
    expect(CHANGELOG_OPEN).toBe("<details><summary>Changelog</summary>");
    expect(CHANGELOG_HEADER).toEqual(["| Timestamp | SHA | Change | Reason | Remarks |", "| --------- | --- | ------ | ------ | ------- |"]);
    const at = lines.indexOf(CHANGELOG_OPEN);
    expect(lines.slice(at)).toEqual([CHANGELOG_OPEN, "", ...CHANGELOG_HEADER, row(1, 5), "", "</details>"]);
    expect(parseChangelog(body)).toEqual({ rows: [row(1, 5)], dropped: 0 });
  });

  // CM-3a
  test("a Changelog too long to fit keeps the newest rows and states how many were dropped", () => {
    const earlier = Array.from({ length: 400 }, (_, i) => row(i));
    const report = "r".repeat(COMMENT_REPORT_LIMIT);
    const built = buildComment(report, { rows: earlier, dropped: 0 }, row(400));
    expect(built.body.length).toBeLessThanOrEqual(REPORT_LIMIT);
    const parsed = parseChangelog(built.body);
    expect(parsed.rows.at(-1)).toBe(row(400));
    expect(parsed.rows).toEqual([...earlier.slice(earlier.length - (parsed.rows.length - 1)), row(400)]);
    expect(parsed.dropped).toBe(401 - parsed.rows.length);
    expect(built.dropped).toBe(parsed.dropped);
    expect(built.body).toContain(`${parsed.dropped} older Changelog rows dropped`);
    // Nothing is dropped when it fits.
    expect(buildComment("short", { rows: earlier.slice(0, 3), dropped: 0 }, row(3)).dropped).toBe(0);
  });

  // CM-3b
  test("the dropped count accumulates across runs", () => {
    const earlier = Array.from({ length: 40 }, (_, i) => row(i));
    const first = buildComment("r".repeat(COMMENT_REPORT_LIMIT), { rows: earlier, dropped: 12 }, row(40));
    const kept = parseChangelog(first.body);
    expect(kept.dropped).toBe(12 + (41 - kept.rows.length));
    const reportLen = REPORT_LIMIT - first.body.length + COMMENT_REPORT_LIMIT;
    // Five more rows than fit: the count goes up by exactly the rows dropped this time.
    const again = buildComment("r".repeat(reportLen), kept, row(41));
    const after = parseChangelog(again.body);
    expect(after.dropped).toBe(kept.dropped + (kept.rows.length + 1 - after.rows.length));
    expect(buildComment("short", { rows: [row(1)], dropped: 12 }, row(2)).body).toContain("12 older Changelog rows dropped");
    expect(() => buildComment("y".repeat(65500), { rows: [], dropped: 0 }, row(1))).toThrow(/too long/);
  });
});

test("a stale saved report shows the verified live head and keeps its evaluation time", async () => {
  const w = world();
  const time = "2026-12-02T08:07:06.123Z";
  w.writeReport("# Footprint\n\n## Status and facts\n\n**Saved evidence.**\n\nEvaluated head `" + NEXT_HEAD + "` · `" + time + "`\n");
  const first = await comment(w, [...run1, "--report", w.report]);
  expect(first.status).toBe(0);
  const body = w.state().comments[0]?.body;
  expect(body).toContain("PR head moved since evaluation");
  expect(body).toContain(HEAD);
  expect(body).toContain(NEXT_HEAD);
  expect(changelogRows(body!)[0]).not.toContain(time);
  w.setHead(NEXT_HEAD);
  expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
  const last = w.state().comments[0]?.body;
  expect(last).toContain(time);
  expect(last).not.toContain("PR head moved since evaluation");
});

test("an older evaluation cannot replace the already published newer one", async () => {
  const newer = "# Footprint\n\n## Status and facts\n\n**Newer evidence.**\n\nEvaluated head `" + NEXT_HEAD + "` · `2026-12-02T08:08:06.123Z`\n";
  const existing: PullComment = { id: 1001, login: "me", body: MARKER + "\n" + newer, created_at: "2026-12-02T10:08:06Z" };
  const w = world([existing]);
  w.writeReport("# Footprint\n\n## Status and facts\n\n**Older evidence.**\n\nEvaluated head `" + HEAD + "` · `2026-12-02T08:07:06.123Z`\n");
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).not.toBe(0);
  expect(validateAll(run.stderr, "stderr")).toMatchObject([{ code: "comment.evaluation_superseded" }]);
  expect(w.state().comments).toEqual([existing]);
  expect(writes(w.state())).toHaveLength(0);
});

test("an unversioned report cannot erase a published evaluation identity", async () => {
  const newer = "# Footprint\n\n## Status and facts\n\n**Newer evidence.**\n\nEvaluated head `" + NEXT_HEAD + "` · `2026-12-02T08:08:06.123Z`\n";
  const existing: PullComment = { id: 1001, login: "me", body: MARKER + "\n" + newer, created_at: "2026-12-02T10:08:06Z" };
  const w = world([existing]);
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).not.toBe(0);
  expect(validateAll(run.stderr, "stderr")).toMatchObject([{ code: "comment.evaluation_unidentified" }]);
  expect(w.state().comments).toEqual([existing]);
  expect(writes(w.state())).toHaveLength(0);
});

test("a stale evaluation cannot replace a report of the live head", async () => {
  const live = "# Footprint\n\n## Status and facts\n\n**Live evidence.**\n\nEvaluated head `" + HEAD + "` · `2026-12-02T08:07:06.123Z`\n";
  const existing: PullComment = { id: 1001, login: "me", body: MARKER + "\n" + live, created_at: "2026-12-02T10:08:06Z" };
  const w = world([existing]);
  const stale = "# Footprint\n\n## Status and facts\n\n**Stale evidence.**\n\nEvaluated head `" + NEXT_HEAD + "` · `2026-12-02T08:08:06.123Z`\n";
  w.writeReport(stale);
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).not.toBe(0);
  expect(validateAll(run.stderr, "stderr")).toMatchObject([{ code: "comment.evaluation_superseded" }]);
  expect(w.state().comments).toEqual([existing]);
  expect(writes(w.state())).toHaveLength(0);
});

test("leading blank lines do not turn an indented example into report metadata", () => {
  const evaluatedAt = "2026-12-02T08:07:06.123Z";
  const identity = "Evaluated head `" + HEAD + "` · `" + evaluatedAt + "`";
  const preamble = "\r\n \t\r\n".repeat(9);
  expect(readEvaluation(preamble + identity)).toEqual({ head: HEAD, evaluatedAt });
  expect(readEvaluation("    " + identity)).toBeUndefined();
  expect(readEvaluation(preamble + "    " + identity)).toBeUndefined();
  expect(readEvaluation(preamble + "\t" + identity)).toBeUndefined();
});

test("the managed publisher accepts a full status opening with evaluation identity", async () => {
  const w = world([], "github-actions[bot]");
  const time = "2026-12-02T08:07:06.123Z";
  const changes = [{ path: "src/example.ts", added: 1, removed: 0, binary: false }];
  const review = { files: [], breakingChanges: ["removed exported function"] };
  const opening = compositionSections(
    compose(changes), changes, "base..head", review,
    undefined, undefined, undefined, undefined, undefined, undefined, { head: HEAD, evaluatedAt: time },
  ).opening;
  // Parley's deferred human rendering places one blank before the report for each previous result.
  const envelope = "\n".repeat(7) + opening + `\n\n<!-- footprint:publication/1: ${"e".repeat(64)} 10 1 0 -->\n`;
  w.writeReport(envelope);
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.stderr).toBe("");
  expect(run.status).toBe(0);
  const published = w.state().comments[0]?.body;
  expect(published).toContain("## 💥 Breaking changes");
  expect(published).toContain("**Also found** · 😱 No test files changed");
  expect(published).toContain("Test results and target mergeability were unavailable.");
  expect(published).toContain(`Evaluated head \`${HEAD}\` · \`${time}\``);
});

test("a withheld evaluation head retains its timestamp through rendering and managed publishing", async () => {
  const w = world([], "github-actions[bot]");
  const evaluatedAt = "2026-12-02T08:07:06.123Z";
  const files = [{ path: "src/example.ts", added: 1, removed: 0, binary: false }];
  const composition = compose(files);
  const placements = { baseCommit: NEXT_HEAD, headCommit: HEAD, files: [] };
  const sections = compositionSections(
    composition, files, "base..head", null,
    undefined, undefined, undefined, undefined, undefined, undefined, { head: HEAD, evaluatedAt },
  );
  const emptyMeasure = { status: "available", added: 0, removed: 0, files: [] } as const;
  const reports = [];
  for (const match of [false, true]) {
    let stdout = "";
    const status = await runCli(["base..head", "--human"], {
      async footprint({ out }) {
        out.result({
          kind: "composition", range: "base..head", composition, gut: gutCheck(composition), review: null,
          hunkPlacements: { ...placements, outlineBudget: 0, outlinesRun: 0 },
          markdownPlacements: placements, configPlacements: placements,
          testDeclarations: { added: [], removed: [], unavailable: [] },
          containment: {
            targetRef: "base", targetCommit: NEXT_HEAD, comparedRange: null, status: "no_changes",
            containedFiles: [], unavailableFiles: [], mergedPullRequests: [],
            addedLines: { status: "no_additions", matchedPaths: [], unavailablePaths: [], introducingPullRequests: [] },
          },
          moves: { ...emptyMeasure, unmeasured: [] }, whitespace: emptyMeasure, files, sections,
        });
      },
      async board() { throw new Error("Unexpected board command"); },
      async comment() { throw new Error("Unexpected command"); },
    }, {
      cwd: w.dir, env: { XDG_STATE_HOME: join(w.dir, "receipts") }, history: null,
      stdout: { write: (line) => { stdout += line; } },
      inputs: () => [], resolved: async () => ({ command: "footprint" }),
      async prepareCredentials(_args, _cwd, detector) {
        if (match) expect(detector.onAddedLine("Bearer " + HEAD)).toEqual(["http.bearer_token"]);
      },
    });
    expect(status).toBe(0);
    reports.push(stdout);
  }
  const [ordinary, withheld] = reports;
  expect(readEvaluation(ordinary ?? "")).toEqual({ head: HEAD, evaluatedAt });
  expect(withheld?.split("\n")).toContain(`Evaluated head unavailable · \`${evaluatedAt}\``);
  expect(readEvaluation(withheld ?? "")).toEqual({ head: null, evaluatedAt });
  expect(withheld?.includes(HEAD)).toBe(false);
  expect(decodeSummary(withheld ?? "")?.subject).toBeNull();

  w.writeReport(withheld + `\n\n<!-- footprint:publication/1: ${"e".repeat(64)} 10 1 0 -->\n`);
  expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
  expect(readEvaluation(w.state().comments[0]?.body ?? "")).toEqual({ head: null, evaluatedAt });
});

test("a delayed managed run cannot replace a later publication generation", async () => {
  const issuer = "e".repeat(64);
  const saved = (time: string, generation: string) =>
    "# Footprint\n\n## Status and facts\n\n**Managed evidence.**\n\nEvaluated head `" + HEAD + "` · `" + time +
    "`\n\n<!-- footprint:publication/1: " + issuer + " " + generation + " -->\n";
  const existing: PullComment = {
    id: 1001, login: "me", created_at: "2026-12-02T10:08:06Z",
    body: MARKER + "\n" + saved("2026-12-02T08:08:06.123Z", "11 1 0"),
  };
  const w = world([existing]);
  w.writeReport(saved("2026-12-02T08:09:06.123Z", "10 2 1"));
  const old = await comment(w, [...run1, "--report", w.report]);
  expect(old.status).not.toBe(0);
  expect(validateAll(old.stderr, "stderr")).toMatchObject([{ code: "comment.evaluation_superseded" }]);
  expect(w.state().comments).toEqual([existing]);
  expect(writes(w.state())).toHaveLength(0);

  w.writeReport(saved("2026-12-02T08:08:06.124Z", "11 1 1"));
  expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
  expect(w.state().comments[0]?.body).toContain("11 1 1 -->");
});


test("rerunning the original base cannot replace a refresh of the same head", async () => {
  const issuer = "e".repeat(64);
  const originalBase = "a".repeat(40);
  const observedBase = "b".repeat(40);
  const saved = (base: string, time: string, attempt: number, phase: number) => [
    "# Footprint",
    "",
    "## Status and facts",
    "",
    `**1 file, +1/-0** · \`${base}...${HEAD}\``,
    "",
    `Evaluated head \`${HEAD}\` · \`${time}\``,
    "",
    `<!-- footprint:publication/1: ${issuer} 10 ${attempt} ${phase} -->`,
  ].join("\n");
  const existing: PullComment = {
    id: 1001, login: "me", created_at: "2026-12-02T10:08:06Z",
    body: MARKER + "\n" + saved(observedBase, "2026-12-02T08:08:06.123Z", 1, 1),
  };
  const w = world([existing]);
  w.writeReport(saved(originalBase, "2026-12-02T08:09:06.123Z", 2, 0));
  const rerun = await comment(w, [...run1, "--report", w.report]);
  expect(rerun.status).not.toBe(0);
  expect(validateAll(rerun.stderr, "stderr")).toMatchObject([{ code: "comment.evaluation_superseded" }]);
  expect(w.state().comments).toEqual([existing]);
  expect(writes(w.state())).toHaveLength(0);

  w.writeReport(saved(observedBase, "2026-12-02T08:10:06.123Z", 2, 1));
  expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
  expect(w.state().comments[0]?.body).toContain("10 2 1 -->");
});

test("the managed workflow adopts a retired preview issuer once", async () => {
  const preview = "8112b6ccbba657ad5e559f55d913e5451de55401078dcbd5877f64d0a3e0bfb8";
  const current = "208c59d6865d92547a3f17420f2015077f36c1ce89d9bbbd6c463e61be03e5f6";
  const report = (issuer: string, run: number) => [
    "# Footprint",
    "",
    `Evaluated head \`${HEAD}\` · \`2026-12-02T08:08:06.123Z\``,
    "",
    `<!-- footprint:publication/1: ${issuer} ${run} 1 0 -->`,
  ].join("\n");
  const original = {
    id: 1001, login: "github-actions[bot]", created_at: "2026-12-02T10:08:06Z",
    body: MARKER + "\n" + report(preview, 12),
  } satisfies PullComment;
  const w = world([original], original.login);
  w.writeReport(report(current, 1));
  expect((await comment(w, [...run1, "--report", w.report])).status).toBe(0);
  const adopted = w.state().comments;
  expect(adopted).toHaveLength(1);
  expect(adopted[0]?.id).toBe(original.id);
  expect(adopted[0]?.body).toContain(current);

  w.writeReport(report(preview, 13));
  const replay = await comment(w, [...run1, "--report", w.report]);
  expect(replay.status).not.toBe(0);
  expect(validateAll(replay.stderr, "stderr")).toMatchObject([{ code: "comment.publication_unconfirmed" }]);
  expect(w.state().comments).toEqual(adopted);
});

test("reusing a saved report replaces a prior movement notice", () => {
  const evaluation = { head: HEAD, evaluatedAt: "2026-12-02T08:07:06.123Z" };
  const third = "c".repeat(40);
  const report = "# Footprint\n\nEvaluated head `" + HEAD + "` · `" + evaluation.evaluatedAt + "`\n";
  const first = showObservedHead(report, evaluation, NEXT_HEAD);
  const second = showObservedHead(first, evaluation, third);
  expect(second.match(/PR head moved since evaluation/g)).toHaveLength(1);
  expect(second).toContain(third);
  expect(second).not.toContain(NEXT_HEAD);
  expect(showObservedHead(second, evaluation, HEAD)).toBe(report);
});


test("a saved report starts immediately after the Footprint marker", async () => {
  const w = world();
  w.writeReport("\n \r\n\n# Footprint\n\nSaved report.\n");
  const run = await comment(w, [...run1, "--report", w.report]);
  expect(run.status).toBe(0);
  expect(w.state().comments[0]?.body).toStartWith(MARKER + "\n# Footprint\n");
});
