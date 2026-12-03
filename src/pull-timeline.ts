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
  readonly subject?: { readonly number: number; readonly parent?: number };
  readonly pulls: readonly PullLifetime[];
  readonly unavailable: readonly { readonly number: number; readonly reason: Failure }[];
}

type TimelineTarget = Pick<PullLifetime, "number" | "group" | "parent">;

function timelineTargets(overlap: Overlap, merged: MergedTarget): readonly TimelineTarget[] {
  const targets = new Map<number, TimelineTarget>();
  if (overlap.available) {
    const stack = overlap.stack?.cycleAt === null ? overlap.stack : null;
    const below = stack?.below ?? [];
    for (const [index, number] of [...below].reverse().entries()) {
      const parent = below[below.length - index];
      targets.set(number, { number, group: "stack", ...(parent === undefined ? {} : { parent }) });
    }
    for (const { number, parent } of stack?.above ?? []) {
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
  const self = overlap.available ? overlap.self : null;
  const stack = overlap.available ? overlap.stack : null;
  const parent = stack?.below[0];
  const relatesToSelf = self !== null && stack !== null && stack.cycleAt === null &&
    (parent !== undefined || stack.above.some((entry) => entry.parent === self));
  return {
    evaluatedAt, pulls, unavailable,
    ...(relatesToSelf ? { subject: { number: self, ...(parent === undefined ? {} : { parent }) } } : {}),
  };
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
    "    dateFormat x",
    "    axisFormat %m-%d %H:%M",
    "    todayMarker off",
  ];
  for (const { group, heading } of TIMELINE_SECTIONS) {
    const pulls = shown.filter((pull) => pull.group === group);
    if (pulls.length === 0) continue;
    lines.push("    section " + heading);
    for (const pull of pulls) {
      const end = Date.parse(pull.mergedAt ?? timeline.evaluatedAt);
      const opened = Date.parse(pull.openedAt);
      const label = "    #" + pull.number + " " + chartLabel(pull.title);
      const tags = pull.mergedAt === null ? "active" : "done";
      if (opened === end) {
        lines.push(label + " :milestone, " + tags + ", pr" + pull.number + ", " + end + ", 0ms");
      } else {
        lines.push(label + " :" + tags + ", pr" + pull.number + ", " + opened + ", " + end);
      }
      if (pull.mergedAt !== null && opened !== end) {
        lines.push("    #" + pull.number + " merged :milestone, merge" + pull.number + ", " + end + ", 0ms");
      }
    }
  }
  const numbers = new Set(shown.map(({ number }) => number));
  const subject = timeline.subject;
  const ordering: string[] = [];
  if (subject !== undefined) {
    const parentVisible = subject.parent !== undefined && numbers.has(subject.parent);
    if (parentVisible || shown.some((pull) => pull.parent === subject.number)) {
      const label = "#" + subject.number + (parentVisible ? " follows #" + subject.parent : " evaluated");
      const when = parentVisible ? "after pr" + subject.parent : Date.parse(timeline.evaluatedAt);
      ordering.push("    " + label + " :milestone, subject" + subject.number + ", " + when + ", 0ms");
    }
  }
  for (const { number, parent } of shown) {
    if (parent === undefined) continue;
    const parentKey = subject?.number === parent ? "subject" + parent : numbers.has(parent) ? "pr" + parent : null;
    if (parentKey !== null) ordering.push("    #" + number + " follows #" + parent + " :milestone, order" + number + ", after " + parentKey + ", 0ms");
  }
  if (ordering.length > 0) lines.push("    section Stack order", ...ordering);
  return lines.join("\n");
}
