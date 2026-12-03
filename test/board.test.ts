import { expect, setDefaultTimeout, test } from "bun:test";
import { readIntegrationBoard } from "../src/board.ts";
import type { PullRequest } from "../src/overlap.ts";
import type { MergePair } from "../src/ports/merge-batch.ts";

setDefaultTimeout(0);

const evaluatedAt = "2026-12-03T20:00:00.000Z";
const target = "a".repeat(40);
const repository = { nameWithOwner: "example/project", url: "https://github.com/example/project" };

function pull(number: number, files: readonly string[], baseBranch = "main") {
  const headCommit = number.toString(16).repeat(40);
  return {
    number, title: "Pull " + number, files, isDraft: false, headCommit,
    baseCommit: target, headBranch: "topic-" + number, baseBranch, crossRepository: false,
  } satisfies PullRequest;
}

test("one bounded snapshot shows a stack, a conflict, an independent pair and unknown comparisons", async () => {
  const parent = pull(1, ["shared"]);
  const child = { ...pull(2, ["shared"], "topic-1"), baseCommit: "1".repeat(40) };
  const independent = pull(3, ["separate"]);
  const moved = pull(4, ["shared"]);
  const checked: MergePair[] = [];
  const result = await readIntegrationBoard({
    async mergeMany(pairs) {
      checked.push(...pairs);
      return [{ result: "conflicted", paths: ["shared"] }, { result: "clean" }];
    },
  }, {
    pullRequests: [independent, moved, parent, child],
    branchSnapshot: [parent, child, independent, { ...moved, headCommit: "f".repeat(40) }],
    limit: 8,
  }, repository, evaluatedAt, 2
  );
  expect(result).toMatchObject({
    repository, evaluatedAt, compared: 2, pairBudget: 2,
    pulls: [
      { number: 1, base: target, head: parent.headCommit, revisions: "confirmed" },
      { number: 2, stack: { below: [1] } },
      { number: 3, revisions: "confirmed" },
      { number: 4, head: "f".repeat(40), revisions: "unconfirmed" },
    ],
    groups: [[1, 3], [2]], ungrouped: [4],
  });
  expect(checked).toEqual([
    { a: { pr: 1, commit: parent.headCommit }, b: { pr: 2, commit: child.headCommit } },
    { a: { pr: 1, commit: parent.headCommit }, b: { pr: 3, commit: independent.headCommit } },
  ]);
  expect(result.pairs).toEqual([
    { left: 1, right: 2, paths: { shared: ["shared"] }, merge: { result: "conflicted", paths: ["shared"] } },
    { left: 1, right: 3, paths: { shared: [] }, merge: { result: "clean" } },
    expect.objectContaining({ left: 1, right: 4, merge: expect.objectContaining({ result: "unavailable" }) }),
    expect.objectContaining({ left: 2, right: 3, paths: expect.objectContaining({ code: "board.pair_budget" }) }),
    expect.objectContaining({ left: 2, right: 4, merge: expect.objectContaining({ result: "unavailable" }) }),
    expect.objectContaining({ left: 3, right: 4, merge: expect.objectContaining({ result: "unavailable" }) }),
  ]);
});

test("skipped comparisons do not make disjoint files an independence observation", async () => {
  const pulls = [pull(1, ["left"]), pull(2, ["right"])];
  const result = await readIntegrationBoard({
    async mergeMany() { throw new Error("A skipped pair must not query Git"); },
  }, { pullRequests: pulls, branchSnapshot: pulls, limit: 8 }, repository, evaluatedAt, 0
  );
  expect(result).toMatchObject({
    compared: 0, groups: [[1], [2]],
    pairs: [{ left: 1, right: 2, paths: { code: "board.pair_budget" }, merge: { result: "unavailable" } }],
  });
});
