// The output adapter's encoders (flyingrobots/footprint#109): the wire shapes the logic's domain
// values become. Key order is part of the bytes a consumer sees, so it is checked exactly. The
// whole CLI's output is held to the schemas by test/cli.test.ts.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { canonical, sha256 } from "@flyingrobots/parley-emit";
import { commentProse, commentRecord, landingRecord, overlapRecord, problem, stepDetail } from "../src/adapters/output.ts";
import type { CommentOutcome } from "../src/ports/index.ts";
import { unavailableOverlap } from "../src/overlap.ts";
import { landingPlan } from "../src/landing.ts";
import { memoryOutput } from "./fakes/output.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

describe("the output adapter's encoders", () => {
  test("a problem keeps parley's field order: code, problem, measured, limit, remedy, remedy_target", () => {
    expect(Object.keys(problem({ code: "c", problem: "p", remedy: "r", measured: 3, limit: 3, remedyTarget: "t" }))).toEqual(["code", "problem", "measured", "limit", "remedy", "remedy_target"]);
    expect(problem({ code: "c", problem: "p", remedy: "r" })).toEqual({ code: "c", problem: "p", remedy: "r" });
  });

  test("a step's detail is its wire shape", () => {
    expect(stepDetail({ kind: "call_sites", filesScanned: 4, filesSkipped: { binary: 1, unreadable: 0 } })).toEqual({ files_scanned: 4, files_skipped: { binary: 1, unreadable: 0 } });
    expect(stepDetail({ kind: "landing", read: [], guards: [] })).toEqual({ read: [], guards: [] });
  });

  test("a result's digest covers its semantic content and nothing else", () => {
    const overlap = unavailableOverlap("gh.not_found", "gh is not on PATH");
    const merged = { status: "unavailable", mergeBase: null, targetCommit: null, targetRef: "base", targetBranch: null, repository: null, pullRequests: [], reason: { code: "git.target_merge_base", reason: "unresolved" } } as const;
    const r = overlapRecord("a..b", overlap, merged);
    expect(Object.keys(r)).toEqual(["event", "range", "overlap", "merged_since_base", "digest"]);
    expect(r.digest).toBe(sha256(canonical({ range: "a..b", overlap, merged_since_base: r.merged_since_base })));
    expect(overlapRecord("a..b", overlap, merged).digest).toBe(r.digest);
    expect(Object.keys(landingRecord("a..b", landingPlan([], [])))).toEqual(["event", "range", "before_merge", "after_merge", "digest"]);
  });

  test("the comment result is footprint.comment's shape, and --human says what was done", () => {
    const o: CommentOutcome = { pullRequest: 7, action: "updated", adopted: true, dryRun: false, comment: { id: 9, url: "https://x/9" }, headSha: "abcdef0", row: { timestamp: "2026-01-02T03:04:05Z", sha: "abcdef0", change: "c", reason: "r", remarks: "" }, changelog: { rows: 2, carried: 1, dropped: 0 }, chars: 10, limit: 65536 };
    expect(Object.keys(commentRecord(o))).toEqual(["event", "pull_request", "action", "adopted", "dry_run", "comment", "head_sha", "row", "changelog", "chars", "limit"]);
    expect(commentProse(o)).toBe("Updated the Footprint comment on #7: https://x/9 (adopted an unmarked one) — 2 Changelog rows.");
    expect(commentProse({ ...o, dryRun: true, action: "created", adopted: false, comment: { id: null, url: null }, changelog: { rows: 1, carried: 0, dropped: 3 } })).toBe("Would create the Footprint comment on #7 — 1 Changelog row, 3 older dropped.");
  });
});

describe("the in-memory output port", () => {
  test("records what it is told, in order", () => {
    const out = memoryOutput();
    out.step("d", "w");
    out.warning({ code: "c", problem: "p", remedy: "r" });
    expect(out.reported.map((r) => r.kind)).toEqual(["step", "warning"]);
  });
});
