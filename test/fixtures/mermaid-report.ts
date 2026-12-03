import { computeOverlap } from "../../src/overlap.ts";
import { renderOverlap } from "../../src/render.ts";
import type { PullTimeline } from "../../src/pull-timeline.ts";

const title = 'end ["東京"]\nsection : #123; %%\n```';
const parentBranch = 'feature/["東京"]';
const subjectBranch = "feature/gitGraph";

export function mermaidReport(): string {
  const pulls = [
    { number: 2, title, isDraft: false, files: ["parent.ts"], headBranch: parentBranch, baseBranch: "main", crossRepository: false },
    { number: 3, title: "Subject", isDraft: false, files: ["subject.ts"], headBranch: subjectBranch, baseBranch: parentBranch, crossRepository: false },
    { number: 4, title: "Child", isDraft: false, files: ["shared.ts"], headBranch: "child", baseBranch: subjectBranch, crossRepository: false },
    { number: 5, title: "Peer", isDraft: false, files: ["shared.ts"], headBranch: "peer", baseBranch: "main", crossRepository: false },
  ];
  const timeline: PullTimeline = {
    evaluatedAt: "2026-12-03T12:00:00.000Z",
    subject: { number: 3, parent: 2 },
    pulls: [
      { number: 2, title, group: "stack", openedAt: "2026-12-01T12:00:00.000Z", mergedAt: null },
      { number: 4, title: "Child", group: "stack", parent: 3, openedAt: "2026-12-02T12:00:00.000Z", mergedAt: null },
      { number: 6, title: "Merged", group: "merged", openedAt: "2026-12-01T12:00:00.000Z", mergedAt: "2026-12-02T12:00:00.000Z" },
    ],
    unavailable: [],
  };
  const overlap = computeOverlap(["subject.ts"], pulls, { self: 3 });
  return renderOverlap(overlap, 65_536, undefined, undefined, undefined, undefined, timeline);
}

export function mermaidDiagrams(): string[] {
  return Array.from(mermaidReport().matchAll(/^```mermaid\n([\s\S]*?)^```$/gm), ([, source]) => source ?? "");
}
