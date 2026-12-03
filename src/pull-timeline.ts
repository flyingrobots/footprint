import type { MergedTarget } from "./merged-target.ts";
import type { Overlap } from "./overlap.ts";
import type { PullIssueLinks } from "./remote.ts";
import type { Failure } from "./symbols.ts";

export interface PullDates {
  readonly title: string;
  readonly openedAt: string;
  readonly mergedAt: string | null;
  readonly state: "OPEN" | "CLOSED" | "MERGED";
}

export interface PullLifetime {
  readonly number: number;
  readonly title: string;
  readonly group: "stack" | "open" | "merged";
  readonly openedAt: string;
  readonly mergedAt: string | null;
  readonly parent?: number;
}

export interface PullTimeline {
  readonly evaluatedAt: string;
  readonly pulls: readonly PullLifetime[];
  readonly unavailable: readonly { readonly number: number; readonly reason: Failure }[];
}

type TimelineTarget = Pick<PullLifetime, "number" | "group" | "parent">;

function timelineTargets(overlap: Overlap, merged: MergedTarget): readonly TimelineTarget[] {
  const targets = new Map<number, TimelineTarget>();
  if (overlap.available) {
    const below = overlap.stack?.below ?? [];
    for (const [index, number] of [...below].reverse().entries()) {
      const parent = below[below.length - index];
      targets.set(number, { number, group: "stack", ...(parent === undefined ? {} : { parent }) });
    }
    for (const { number, parent } of overlap.stack?.above ?? []) {
      targets.set(number, { number, group: "stack", parent });
    }
    for (const { number } of overlap.overlapping) {
      if (!targets.has(number)) targets.set(number, { number, group: "open" });
    }
  }
  for (const { number } of merged.pullRequests) {
    targets.set(number, { number, group: "merged" });
  }
  return [...targets.values()];
}

export async function readPullTimeline(
  read: (number: number) => Promise<PullIssueLinks | Failure>, overlap: Overlap, merged: MergedTarget, evaluatedAt: string,
): Promise<PullTimeline | undefined> {
  const targets = timelineTargets(overlap, merged);
  if (targets.length === 0) return undefined;
  const pulls: PullLifetime[] = [];
  const unavailable: PullTimeline["unavailable"][number][] = [];
  for (const target of targets) {
    const result = await read(target.number);
    if ("code" in result) {
      unavailable.push({ number: target.number, reason: result });
      continue;
    }
    const dates = result.dates;
    if (dates === undefined || dates.openedAt > evaluatedAt ||
      (target.group === "merged" ? dates.state !== "MERGED" || dates.mergedAt === null || dates.mergedAt > evaluatedAt : dates.state !== "OPEN" || dates.mergedAt !== null) ||
      (dates.mergedAt !== null && dates.openedAt > dates.mergedAt)) {
      unavailable.push({ number: target.number, reason: {
        code: "gh.pull_lifetime_unavailable", reason: "GitHub did not supply dates consistent with this evaluation and relation.",
      } });
      continue;
    }
    pulls.push({ ...target, title: dates.title, openedAt: dates.openedAt, mergedAt: dates.mergedAt });
  }
  return { evaluatedAt, pulls, unavailable };
}

const TIMELINE_SECTIONS = [
  { group: "stack", heading: "Stack" },
  { group: "open", heading: "Other open work" },
  { group: "merged", heading: "Merged work" },
] as const;

function chartLabel(title: string): string {
  const clean = title.replace(/\s*:\s*/g, " — ").replace(/[\p{Cc}\p{Cf}`<>&%;]/gu, " ").trim().replace(/\s+/g, " ");
  const characters = [...clean];
  return characters.length <= 72 ? clean : characters.slice(0, 71).join("") + "…";
}

export function pullTimelineChart(timeline: PullTimeline, limit: number): string {
  const shown = timeline.pulls.slice(0, limit);
  if (shown.length === 0) return "";
  const lines = [
    "gantt",
    "    dateFormat YYYY-MM-DDTHH:mm:ss.SSS[Z]",
    "    axisFormat %m-%d %H:%M",
    "    todayMarker off",
  ];
  for (const { group, heading } of TIMELINE_SECTIONS) {
    const pulls = shown.filter((pull) => pull.group === group);
    if (pulls.length === 0) continue;
    lines.push("    section " + heading);
    for (const pull of pulls) {
      const end = pull.mergedAt ?? timeline.evaluatedAt;
      const label = "    #" + pull.number + " " + chartLabel(pull.title);
      const tags = pull.mergedAt === null ? "active" : "done";
      if (pull.openedAt === end) {
        lines.push(label + " :milestone, " + tags + ", pr" + pull.number + ", " + end + ", 0ms");
      } else {
        lines.push(label + " :" + tags + ", pr" + pull.number + ", " + pull.openedAt + ", " + end);
      }
      if (pull.mergedAt !== null && pull.openedAt !== end) {
        lines.push("    #" + pull.number + " merged :milestone, merge" + pull.number + ", " + end + ", 0ms");
      }
    }
  }
  const numbers = new Set(shown.map(({ number }) => number));
  const ordering = shown.flatMap(({ number, parent }) => parent !== undefined && numbers.has(parent)
    ? ["    #" + number + " follows #" + parent + " :milestone, order" + number + ", after pr" + parent + ", 0ms"]
    : []);
  if (ordering.length > 0) lines.push("    section Stack order", ...ordering);
  return lines.join("\n");
}
