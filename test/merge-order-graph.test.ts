import { expect, setDefaultTimeout, test } from "bun:test";
import { computeOverlap } from "../src/overlap.ts";
import { numberCaptions } from "../src/report-sources.ts";
import { renderOverlap } from "../src/render.ts";
import { edgeKey } from "../src/symbols.ts";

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

for (const stacked of [true, false]) {
  for (const narrower of [true, false]) {
    test(`wave scope follows listed edges for a ${narrower ? "narrower" : "wider"} local range (stack ${stacked}, #301)`, () => {
      const rows = narrower ? pulls.slice(0, 3).map(p => p.number === 3
        ? { ...p, files: ["subject.ts", "conflict.ts"] } : p) : pulls.slice(0, 4);
      const local = narrower ? ["subject.ts"] : ["subject.ts", "conflict.ts"];
      const o = computeOverlap(local, rows, stacked ? { self: 3 } : { self: 3, stack: null });
      expect(o.conflicts.map(c => [c.a, c.b])).toEqual(narrower ? [[3, 4]] : [[4, 5]]);
      expect(o.overlapping.map(p => p.number)).toEqual(narrower ? [] : [4, 5]);
      for (const budget of [8192, 900]) {
        const md = renderOverlap(o, budget);
        expect(md.length).toBeLessThanOrEqual(budget);
        if (narrower) {
          expect(md).not.toContain("other PRs");
          expect(md).not.toContain("None of the");
          expect(md).toContain("local range");
          expect(md).toContain("2 waves");
          if (budget === 8192) expect(md).toContain("See File-overlap waves");
        } else {
          expect(md).toContain("See Overlap among other PRs");
          expect(md).toContain("local range");
          expect(md).toContain("`conflict.ts`");
        }
        if (budget === 8192 && stacked) expect(md).toContain(narrower
          ? "See how the stack is ordered" : "See the stack order and proposed waves for other PRs");
      }
    });
  }
}

test("different local and listed counts cover only readable file lists (#301)", () => {
  const rows = pulls.slice(0, 4).map(p => p.number === 3
    ? { ...p, files: ["subject.ts", "conflict.ts"] } : p.number === 5 ? { ...p, files: null } : p);
  const overlap = computeOverlap(["subject.ts"], rows, { self: 3 });
  for (const budget of [900, 8192]) {
    const md = renderOverlap(overlap, budget);
    expect(md).toContain("Among readable file lists");
    expect(md).toContain("local range");
    expect(md).toContain("#3 shares paths with 1 other PR.");
    expect(md).toContain("1 pull request's files could not be read.");
    expect(md).not.toContain("See Overlap among other PRs");
  }
});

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
  const graphFold = markdown.split("mainBranchName: wave-proposal")[0]?.split("<summary>").at(-1)?.split("</summary>")[0];
  expect(graphFold).toContain("other PRs");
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

test("the graph fold follows plotted conflicts even when the subject shares a clean edge (#301)", () => {
  const rows = pulls.map(p => p.number === 6 ? { ...p, files: ["subject.ts"] } : p);
  const unresolved = computeOverlap(["subject.ts"], rows, { self: 3 });
  const clean = { result: "clean" } as const;
  const overlap = computeOverlap(["subject.ts"], rows, { self: 3, merges: {
    edges: new Map([[edgeKey(3, 6), clean]]), overlapping: new Map([[6, clean]]),
    base: unresolved.baseMerge, analysis: unresolved.mergeAnalysis,
  } });
  expect(overlap.waves.map(w => w.pullRequests)).toEqual([[2, 3, 4, 6], [5]]);
  const report = renderOverlap(overlap);
  expect(report).toContain("See File-overlap waves (2 waves)");
  expect(diagrams(report)[1]).toContain("branch pr-4");
  expect(diagrams(report)[1]).toContain("branch pr-5");
  expect(diagrams(report)[1]).not.toContain("branch pr-3");
  expect(report).toContain("See the stack order and proposed waves for other PRs");

  const separating = renderOverlap(unresolved);
  expect(diagrams(separating)[1]).toContain("branch pr-3");
  expect(separating).toContain("See how the stack is ordered");
  expect(separating).not.toContain("proposed waves for other PRs");
});

test("the graph fold distinguishes added name matches from plotted conflicts (#301)", () => {
  const newUses = {
    requestLimit: 8, requestsAttempted: 1, listingTruncated: false, waveSubject: 3, possibleSubjects: [3],
    maxPatchBytes: 262144, scanned: [6], unavailable: [],
    hits: [{ number: 6, file: "other.ts", line: 12, symbol: "oldName" }],
  };
  const overlap = computeOverlap(["subject.ts"], pulls, { self: 3, newUses });
  const md = renderOverlap(overlap, 16000, undefined, undefined, undefined, undefined, undefined, newUses);
  expect(md).toContain("See Proposed waves (2 waves)");
  expect(diagrams(md)[1]).toContain("branch pr-4");
  expect(diagrams(md)[1]).not.toContain("branch pr-3");
  expect(md).toContain("See the stack order and proposed waves for other PRs");
});

test("draws no order graph when the listing has waves but no verified dependency", () => {
  const own = { ...pulls[1]!, baseBranch: "main" };
  const independent = [own, pulls[3]!, { ...pulls[4]!, files: ["conflict.ts"] }];
  const markdown = renderOverlap(computeOverlap(["subject.ts"], independent, { self: 3 }));
  expect(diagrams(markdown)).toEqual([]);
  expect(markdown).toContain("The listing shows no required stack order for this pull request.");
  expect(markdown).toContain("Wave 2");
});

test("samples from multiple proposed waves before counting omitted entries", () => {
  const { parent, own, child } = { parent: pulls[0]!, own: pulls[1]!, child: pulls[2]! };
  const peers = Array.from({ length: 8 }, (_, index) => ({
    number: 10 + index, title: "Independent peer " + index, isDraft: false, files: ["file-" + index],
    headBranch: "peer/" + index, baseBranch: "main", crossRepository: false,
  }));
  const lastPeer = {
    number: 50, title: "Conflicts with every peer", isDraft: false, files: peers.flatMap(({ files }) => files),
    headBranch: "peer/final", baseBranch: "main", crossRepository: false,
  };
  const markdown = renderOverlap(computeOverlap(["subject.ts"], [parent, own, child, ...peers, lastPeer], { self: 3 }));
  const figures = diagrams(markdown);
  expect(figures).toHaveLength(2);
  expect(figures[1]).toContain('commit id:"PR 50" tag:"Wave 2"');
  expect(markdown).toContain("Additional proposed wave entries are in the overlap result.");

  const late = { ...own, number: 49, files: ["file-8"] };
  const final = { ...lastPeer, files: [...lastPeer.files, ...late.files] };
  const sampled = renderOverlap(computeOverlap(late.files, [parent, ...peers, late, final], { self: 49 }));
  expect(sampled).toContain("See File-overlap waves (2 waves)");
  expect(diagrams(sampled)[0]).toContain("branch pr-49");
  expect(diagrams(sampled)[1]).toContain("branch pr-50");
  expect(diagrams(sampled)[1]).not.toContain("branch pr-49");
  expect(sampled).toContain("See the stack order and proposed waves for other PRs");
});
