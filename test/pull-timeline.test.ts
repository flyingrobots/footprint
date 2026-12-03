import { expect, setDefaultTimeout, test } from "bun:test";
import { pullTimelineChart, type PullTimeline } from "../src/pull-timeline.ts";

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
    "    dateFormat YYYY-MM-DDTHH:mm:ss.SSS[Z]",
    "    axisFormat %m-%d %H:%M",
    "    todayMarker off",
    "    section Stack",
    "    #2 Parent :active, pr2, 2026-12-01T09:04:00.000Z, 2026-12-02T12:15:00.000Z",
    "    #3 CLI — child :active, pr3, 2026-12-01T08:00:00.000Z, 2026-12-02T12:15:00.000Z",
    "    section Other open work",
    "    #7 Config :active, pr7, 2026-12-02T11:00:00.000Z, 2026-12-02T12:15:00.000Z",
    "    section Merged work",
    "    #9 Docs :done, pr9, 2026-12-02T12:10:08.000Z, 2026-12-02T12:10:32.000Z",
    "    #9 merged :milestone, merge9, 2026-12-02T12:10:32.000Z, 0ms",
    "    section Stack order",
    "    #3 follows #2 :milestone, order3, after pr2, 0ms",
  ].join("\n"));
});

test("plots a single same-minute merge and retains its exact endpoints", () => {
  const chart = pullTimelineChart({ ...timeline, pulls: timeline.pulls.slice(-1) }, 1);
  expect(chart).toContain("#9 Docs :done, pr9, 2026-12-02T12:10:08.000Z, 2026-12-02T12:10:32.000Z");
  expect(chart).toContain("#9 merged :milestone, merge9, 2026-12-02T12:10:32.000Z, 0ms");
  expect(chart).not.toContain("section Stack");
});

test("keeps an omitted parent out of chart references", () => {
  const chart = pullTimelineChart(timeline, 1);
  expect(chart).toContain("#2 Parent");
  expect(chart).not.toContain("after pr");
  expect(chart).not.toContain("Other open work");
  expect(pullTimelineChart({ ...timeline, pulls: [] }, 1)).toBe("");
});
