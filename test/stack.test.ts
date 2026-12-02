import { expect, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020.js";
import { overlapRecord, OVERLAP_SCHEMA, OVERLAP_TYPE } from "../src/adapters/output.ts";
import { computeOverlap } from "../src/overlap.ts";
import { listOpenPullRequests, type ListedPullRequest } from "../src/pulls.ts";
import { renderOverlap } from "../src/render.ts";
import { memoryGh } from "./fakes/gh.ts";

function listed(number: number, headBranch: string, baseBranch: string, crossRepository = false): ListedPullRequest {
  return {
    number,
    title: "Pull request " + number,
    isDraft: false,
    headCommit: number.toString(16).padStart(40, "0"),
    headBranch,
    baseBranch,
    crossRepository,
  };
}

async function overlapFor(self: number, rows: readonly ListedPullRequest[], limit?: number) {
  const result = await listOpenPullRequests(memoryGh({
    listings: [rows],
    files: Object.fromEntries(rows.map((row) => [row.number, []])),
  }), limit);
  if ("code" in result) throw Error(result.reason);
  return computeOverlap([], result.pullRequests, { self, limit: result.limit });
}

test("a three-deep stack reports both directions and the unlisted base branch", async () => {
  const overlap = await overlapFor(8, [
    listed(9, "top", "middle"),
    listed(7, "bottom", "main"),
    listed(8, "middle", "bottom"),
  ]);

  expect(overlap.stack).toEqual({
    below: [7],
    above: [{ number: 9, parent: 8 }],
    base: { branch: "main", match: "none" },
    cycleAt: null,
  });

  const validate = new Ajv2020({ strict: false }).compile(OVERLAP_SCHEMA);
  expect(validate({
    t: 1, seq: 2, run: "r", _schema: OVERLAP_TYPE,
    ...overlapRecord("base...head", overlap),
  })).toBe(true);

  const opening = renderOverlap(overlap).split("<details>", 1)[0];
  expect(opening).toContain("⏳ Waits on #7");
  expect(opening).toContain("🧱 Stacked");
  expect(opening).toContain("#9");
  expect(opening).toContain("`main` has no open pull request");
});

test("the stack walk reports cycles without listing the current pull request as a dependency", async () => {
  const overlap = await overlapFor(7, [
    listed(7, "alpha", "beta"),
    listed(8, "beta", "alpha"),
  ]);

  expect(overlap.stack).toEqual({
    below: [8],
    above: [],
    base: null,
    cycleAt: 7,
  });
  expect(renderOverlap(overlap)).toContain("cycle at #7");
});

test("a fork branch with the same name cannot act as another pull request's base", async () => {
  const rows = [
    listed(7, "shared", "main", true),
    listed(8, "next", "shared"),
    listed(9, "same-repo", "main"),
    listed(10, "fork-child", "same-repo", true),
  ];

  const target = await overlapFor(8, rows);
  expect(target.stack).toEqual({
    below: [],
    above: [],
    base: { branch: "shared", match: "none" },
    cycleAt: null,
  });

  expect((await overlapFor(7, rows)).stack?.above).toEqual([]);
  expect((await overlapFor(9, rows)).stack?.above).toEqual([{ number: 10, parent: 9 }]);
  expect((await overlapFor(10, rows)).stack?.below).toEqual([9]);
});

test("multiple observed parents leave a base ambiguous", async () => {
  const overlap = await overlapFor(9, [
    listed(7, "shared", "main"),
    listed(8, "shared", "release"),
    listed(9, "top", "shared"),
  ]);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "shared", match: "ambiguous" });
});

test("a listing at its limit leaves an unmatched base unconfirmed", async () => {
  const overlap = await overlapFor(9, [listed(9, "top", "finding-base")], 1);
  expect(overlap.stack?.base).toEqual({ branch: "finding-base", match: "unconfirmed" });
});

test("seeded branch graphs terminate without repeating pull requests", async () => {
  let seed = 601;
  const size = 30;
  for (let sample = 0; sample < 20; sample += 1) {
    const rows = Array.from({ length: size }, (_, index) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const parent = seed % (size + 1);
      const base = parent === size ? "main" : "topic-" + parent;
      return listed(index + 1, "topic-" + index, base);
    });
    const self = sample + 1;
    const overlap = await overlapFor(self, rows);
    const reversed = await overlapFor(self, [...rows].reverse());
    expect(overlap.stack).toEqual(reversed.stack);
    const related = [...(overlap.stack?.below ?? []), ...(overlap.stack?.above ?? []).map((node) => node.number)];
    expect(overlap.stack).toBeDefined();
    expect(related).not.toContain(self);
    expect(new Set(related).size).toBe(related.length);
  }
});

test("a matching head with no repository identity leaves the base unconfirmed", async () => {
  const { crossRepository: _unknown, ...legacy } = listed(7, "possible-parent", "main");
  const overlap = await overlapFor(8, [legacy, listed(8, "child", "possible-parent")]);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "possible-parent", match: "unconfirmed" });
  expect(renderOverlap(overlap)).not.toContain("⏳ Waits on");
});
