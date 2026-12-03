import { expect, setDefaultTimeout, test } from "bun:test";
import { computeOverlap } from "../src/overlap.ts";
import { numberCaptions } from "../src/report-sources.ts";
import { renderOverlap } from "../src/render.ts";

setDefaultTimeout(0);

const pulls = [
  { number: 2, title: "Parent", isDraft: false, files: ["parent.ts"], headBranch: "feature/parent", baseBranch: "release/4.x", crossRepository: false },
  { number: 3, title: "Evaluated", isDraft: false, files: ["subject.ts"], headBranch: "feature/subject", baseBranch: "feature/parent", crossRepository: false },
  { number: 4, title: "Child", isDraft: false, files: ["conflict.ts"], headBranch: "feature/child", baseBranch: "feature/subject", crossRepository: false },
  { number: 5, title: "Peer", isDraft: false, files: ["conflict.ts"], headBranch: "feature/peer", baseBranch: "main", crossRepository: false },
  { number: 6, title: "Unrelated", isDraft: false, files: ["other.ts"], headBranch: "feature/other", baseBranch: "main", crossRepository: false },
];

function diagrams(markdown: string): string[] {
  return [...markdown.matchAll(/```mermaid\n([\s\S]*?gitGraph\n[\s\S]*?)\n```/g)].map((match) => match[1] ?? "");
}

test("draws the stack order and highlights the evaluated PR", () => {
  const markdown = numberCaptions(renderOverlap(computeOverlap(["subject.ts"], pulls.slice(0, 3), { self: 3 })), true);
  expect(diagrams(markdown)).toEqual([[
    "---", "config:", "  gitGraph:", "    mainBranchName: stack-base", "---",
    "gitGraph",
    '    commit id:"Stack base"',
    "    branch pr-2",
    '    commit id:"PR 2"',
    "    branch pr-3",
    '    commit id:"PR 3" type:HIGHLIGHT',
    "    branch pr-4",
    '    commit id:"PR 4"',
  ].join("\n")]);
  expect(markdown).toContain("| Figure 1 | Verified pull request stack order.");
  expect(markdown).toContain("The stack-base node is schematic");
});

test("shows proposed waves on independent branches and excludes unrelated peers", () => {
  const markdown = renderOverlap(computeOverlap(["subject.ts"], pulls, { self: 3 }));
  const figures = diagrams(markdown);
  expect(figures).toHaveLength(2);
  expect(figures[1]).toBe([
    "---", "config:", "  gitGraph:", "    mainBranchName: wave-proposal", "---",
    "gitGraph",
    '    commit id:"Wave proposal"',
    "    checkout wave-proposal",
    "    branch pr-4",
    '    commit id:"PR 4" tag:"Wave 1"',
    "    checkout wave-proposal",
    "    branch pr-5",
    '    commit id:"PR 5" tag:"Wave 2"',
  ].join("\n"));
  expect(markdown).toContain("Proposed conflict waves");
});

test("draws no order graph when the listing has waves but no verified dependency", () => {
  const own = { ...pulls[1]!, baseBranch: "main" };
  const independent = [own, pulls[3]!, { ...pulls[4]!, files: ["conflict.ts"] }];
  const markdown = renderOverlap(computeOverlap(["subject.ts"], independent, { self: 3 }));
  expect(diagrams(markdown)).toEqual([]);
  expect(markdown).toContain("The listing shows no required stack order for this pull request.");
  expect(markdown).toContain("Wave 2");
});
