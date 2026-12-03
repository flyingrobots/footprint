import { expect, setDefaultTimeout, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { overlapRecord, OVERLAP_SCHEMA, OVERLAP_TYPE } from "../src/adapters/output.ts";
import { computeOverlap } from "../src/overlap.ts";
import type { MergedTarget } from "../src/merged-target.ts";
import { renderOverlap } from "../src/render.ts";
import { numberCaptions } from "../src/report-sources.ts";
import { pullTimelineChart, readPullTimeline, type PullTimeline } from "../src/pull-timeline.ts";

setDefaultTimeout(0);

const evaluatedAt = "2026-12-02T12:15:00.000Z";
const timeline: PullTimeline = {
  evaluatedAt,
  pulls: [
    { number: 2, title: "Parent", group: "stack", openedAt: "2026-12-01T09:04:00.000Z", mergedAt: null },
    { number: 3, title: "CLI: child", group: "stack", parent: 2, openedAt: "2026-12-01T08:00:00.000Z", mergedAt: null },
    { number: 7, title: "Config", group: "open", openedAt: "2026-12-02T11:00:00.000Z", mergedAt: null },
    { number: 9, title: "Docs", group: "merged", openedAt: "2026-12-02T12:10:08.000Z", mergedAt: "2026-12-02T12:10:32.000Z" },
  ],
  unavailable: [],
};

test("draws measured lifetimes and annotates stack order without moving opening times", () => {
  expect(pullTimelineChart(timeline, 10)).toBe([
    "gantt",
    "    dateFormat x",
    "    axisFormat %m-%d %H:%M",
    "    todayMarker off",
    "    section Stack",
    "    #2 Parent :active, pr2, 1796115840000, 1796213700000",
    "    #3 CLI — child :active, pr3, 1796112000000, 1796213700000",
    "    section Other open work",
    "    #7 Config :active, pr7, 1796209200000, 1796213700000",
    "    section Merged work",
    "    #9 Docs :done, pr9, 1796213408000, 1796213432000",
    "    #9 merged :milestone, merge9, 1796213432000, 0ms",
    "    section Stack order",
    "    #3 follows #2 :milestone, order3, after pr2, 0ms",
  ].join("\n"));
});

test("plots a single same-minute merge and retains its exact endpoints", () => {
  const chart = pullTimelineChart({ ...timeline, pulls: timeline.pulls.slice(-1) }, 1);
  expect(chart).toContain("#9 Docs :done, pr9, 1796213408000, 1796213432000");
  expect(chart).toContain("#9 merged :milestone, merge9, 1796213432000, 0ms");
  expect(chart).not.toContain("section Stack");
});

test("keeps an omitted parent out of chart references", () => {
  const chart = pullTimelineChart(timeline, 1);
  expect(chart).toContain("#2 Parent");
  expect(chart).not.toContain("after pr");
  expect(chart).not.toContain("Other open work");
  expect(pullTimelineChart({ ...timeline, pulls: [] }, 1)).toBe("");
});

test("a lifetime read deduplicates intersecting work and records missing evidence", async () => {
  const open = [
    { number: 2, title: "Parent", isDraft: false, files: ["changed.ts"], headBranch: "parent", baseBranch: "main", crossRepository: false },
    { number: 3, title: "Child", isDraft: false, files: ["changed.ts"], headBranch: "child", baseBranch: "parent", crossRepository: false },
    { number: 7, title: "Other open", isDraft: false, files: ["changed.ts"], headBranch: "other", baseBranch: "main", crossRepository: false },
  ];
  const overlap = computeOverlap(["changed.ts"], open, { self: 3 });
  const merged: MergedTarget = {
    status: "complete", mergeBase: "b".repeat(40), targetCommit: "a".repeat(40), targetRef: "main", targetBranch: "main", repository: "example/footprint",
    pullRequests: [{ number: 9, baseBranch: "main", integrationCommit: "a".repeat(40), sharedFiles: ["changed.ts"] }],
  };
  const calls: number[] = [];
  const read: Parameters<typeof readPullTimeline>[0] = async (number) => {
    calls.push(number);
    const dates = timeline.pulls.find((pull) => pull.number === number);
    if (number === 7 || dates === undefined) return { code: "gh.timeout", reason: "GitHub timed out." };
    return { closing: [], references: [], dates: { openedAt: dates.openedAt, mergedAt: dates.mergedAt, title: dates.title, state: dates.mergedAt === null ? "OPEN" : "MERGED" } };
  };
  const result = await readPullTimeline(read, overlap, merged, evaluatedAt);
  expect(calls).toEqual([2, 7, 9]);
  expect(result).toMatchObject({
    evaluatedAt,
    pulls: [{ number: 2, group: "stack" }, { number: 9, group: "merged" }],
    unavailable: [{ number: 7, reason: { code: "gh.timeout" } }],
  });
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const validate = ajv.compile(OVERLAP_SCHEMA);
  const record = overlapRecord("base..head", overlap, merged, undefined, undefined, undefined, result);
  expect(validate({ ...record, t: 1, seq: 1, run: "r", _schema: OVERLAP_TYPE })).toBe(true);
  expect(record.pull_timeline?.evaluated_at).toBe(evaluatedAt);
  const markdown = numberCaptions(renderOverlap(overlap, 8192, merged, undefined, undefined, undefined, result), true);
  expect(markdown).toContain("```mermaid\ngantt");
  expect(markdown).toContain("Usable dates were unavailable for #7");
  expect(markdown).toContain("| #9 | 2026-12-02T12:10:08.000Z | 2026-12-02T12:10:32.000Z |");
  expect(markdown).toMatch(/\| Figure [1-9]\d* \| When intersecting pull requests were open\./);
  expect(markdown.length).toBeLessThanOrEqual(8192);
});

test("keeps stack edges visible through the subject marker and preserves DST boundaries", () => {
  const openedAt = "2026-03-08T01:59:50.000Z";
  const mergedAt = "2026-03-08T02:00:10.000Z";
  const dates: PullTimeline = {
    evaluatedAt: "2026-03-08T02:03:00.000Z",
    subject: { number: 8, parent: 2 },
    pulls: [
      { number: 2, group: "stack", title: "Parent", openedAt: "2026-03-08T01:58:00.000Z", mergedAt: null },
      { number: 3, group: "stack", title: "Child", parent: 8, openedAt: "2026-03-08T01:56:00.000Z", mergedAt: null },
      { number: 9, group: "merged", title: "DST boundary", openedAt, mergedAt },
    ],
    unavailable: [],
  };
  const chart = pullTimelineChart(dates, 10);
  expect(chart).toContain("#9 DST boundary :done, pr9, " + Date.parse(openedAt) + ", " + Date.parse(mergedAt));
  expect(chart).toContain("#8 follows #2 :milestone, subject8, after pr2, 0ms");
  expect(chart).toContain("#3 follows #8 :milestone, order3, after subject8, 0ms");
  expect(chart).not.toContain("active, pr8");
});

test("keeps a small measured timeline when other overlap sections are present", () => {
  const overlap = computeOverlap([], []);
  const linked = { status: "available" as const, issues: [] };
  const mentions = { status: "available" as const, terms: [] };
  const merged: MergedTarget = {
    status: "complete", mergeBase: null, targetCommit: null, targetRef: "main", targetBranch: null, repository: null, pullRequests: [],
  };
  const report = renderOverlap(overlap, 8192, merged, linked, mentions, { ownership: { status: "missing", base: null }, pulls: [] }, timeline);
  expect(report).toContain("after pr2");
  expect(report).toContain("#7 Config");
  expect(report).toContain("#9 Docs");
  expect(report).toContain("| #9 | 2026-12-02T12:10:08.000Z | 2026-12-02T12:10:32.000Z |");
  expect(report.length).toBeLessThanOrEqual(8192);
});
