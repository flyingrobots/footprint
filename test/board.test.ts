import { expect, setDefaultTimeout, test } from "bun:test";
import { noMentions } from "../src/cell.ts";
import { REPORT_LIMIT } from "../src/bound.ts";
import { renderIntegrationBoard } from "../src/render-board.ts";
import { numberCaptions } from "../src/report-sources.ts";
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


test("a retarget to another branch at the same commit invalidates the intervening path list", async () => {
  const first = pull(1, ["candidate"]);
  const other = pull(2, ["candidate"]);
  const result = await readIntegrationBoard(
    { async mergeMany() { return [{ result: "clean" }]; } },
    { pullRequests: [first, other], branchSnapshot: [{ ...first, baseBranch: "release" }, other], limit: 8 },
    repository, evaluatedAt, 3,
  );
  expect(result).toMatchObject({
    compared: 0, ungrouped: [1], pulls: [{ revisions: "unconfirmed" }, { revisions: "confirmed" }],
    pairs: [{ paths: { code: "board.revisions_unconfirmed" }, merge: { result: "unavailable" } }],
  });
});

test("an empty initial listing is incomplete when the confirmation request fails", async () => {
  const result = await readIntegrationBoard(
    { async mergeMany() { throw new Error("No pairs were listed"); } },
    { pullRequests: [], branchSnapshot: null, limit: 8 }, repository, evaluatedAt,
  );
  expect(result.listing).toMatchObject({ incomplete: true, unavailable: { code: "board.confirmation_unavailable" } });
  const markdown = renderIntegrationBoard(result);
  expect(markdown).toContain("The confirmation listing was unavailable");
  expect(markdown).not.toContain("No open PRs were observed");
});

test("an empty confirmation retains the initial row without counting it as still listed", async () => {
  const result = await readIntegrationBoard(
    { async mergeMany() { throw new Error("A single row has no pairs"); } },
    { pullRequests: [pull(1, [])], branchSnapshot: [], limit: 8 }, repository, evaluatedAt,
  );
  expect(result).toMatchObject({
    pulls: [{ number: 1, revisions: "unconfirmed" }], ungrouped: [1], pairs: [],
  });
  const markdown = renderIntegrationBoard(result);
  expect(markdown).toContain("The confirmation listing returned 0 open PRs.");
  expect(markdown).toContain("The board retains 1 PR from the combined listings.");
  expect(markdown).toMatch(/\[#1\].*\| Initial listing only \|/);
  expect(markdown).not.toContain("closed");
});

test("the board identifies initial-only and confirmation-only rows when the counts match", async () => {
  const shared = pull(2, []);
  const result = await readIntegrationBoard(
    { async mergeMany() { throw new Error("Only one PR has confirmed revisions"); } },
    { pullRequests: [pull(1, []), shared], branchSnapshot: [shared, pull(3, [])], limit: 8 }, repository, evaluatedAt,
  );
  const markdown = renderIntegrationBoard(result);
  expect(markdown).toContain("The confirmation listing returned 2 open PRs.");
  expect(markdown).toContain("The board retains 3 PRs from the combined listings.");
  expect(markdown).toMatch(/\[#1\].*\| Initial listing only \|/);
  expect(markdown).toMatch(/\[#2\].*\| Both listings \|/);
  expect(markdown).toMatch(/\[#3\].*\| Confirmation listing only \|/);
  expect(result).toMatchObject({
    compared: 0, groups: [[2]], ungrouped: [1, 3],
    pulls: [{ revisions: "unconfirmed" }, { revisions: "confirmed" }, { revisions: "unconfirmed" }],
  });
});

test("the initial count stays dated to its listing when confirmation is unavailable", async () => {
  const result = await readIntegrationBoard(
    { async mergeMany() { throw new Error("A single row has no pairs"); } },
    { pullRequests: [pull(1, [])], branchSnapshot: null, limit: 8 }, repository, evaluatedAt,
  );
  const markdown = renderIntegrationBoard(result);
  expect(markdown).toContain("The confirmation listing was unavailable.");
  expect(markdown).toContain("The initial listing returned 1 open PR.");
  expect(markdown).toMatch(/\[#1\].*\| Initial listing only \|/);
});

test("long Git paths stay available in the result without crowding the human board", async () => {
  const paths = Array.from({ length: 5 }, (_, index) => `dir/${"long".repeat(300)}/${index}`);
  const pulls = Array.from({ length: 8 }, (_, index) => pull(index + 1, paths));
  const result = await readIntegrationBoard(
    { async mergeMany(pairs) { return pairs.map(() => ({ result: "clean" })); } },
    { pullRequests: pulls, branchSnapshot: pulls, limit: 10 }, repository, evaluatedAt, 30,
  );
  const markdown = numberCaptions(renderIntegrationBoard(result), true);
  expect(markdown.length).toBeLessThanOrEqual(REPORT_LIMIT);
  expect(markdown).toContain("5 shared paths in the machine result");
  expect(markdown).toContain("[#8](<https://github.com/example/project/pull/8>)");
  expect(result.pairs[0]?.paths).toEqual({ shared: paths });
});

test("a valid longer repository URL still links each displayed pull request", async () => {
  const host = ["region-" + "a".repeat(52), "ingress-" + "b".repeat(52), "ops-" + "c".repeat(52), "internal-" + "d".repeat(44)].join(".");
  const url = "https://" + host + "/example/project";
  const pulls = [pull(1, ["left"]), pull(2, ["right"])];
  const result = await readIntegrationBoard(
    { async mergeMany() { return [{ result: "clean" }]; } },
    { pullRequests: pulls, branchSnapshot: pulls, limit: 8 }, { ...repository, url }, evaluatedAt,
  );
  const markdown = numberCaptions(renderIntegrationBoard(result), true);
  expect(markdown).toContain(`[#1](<${url}/pull/1>)`);
  expect(markdown).toContain(`[#2](<${url}/pull/2>)`);
  expect(markdown.length).toBeLessThanOrEqual(REPORT_LIMIT);
});

test("PR links escape GFM cells and entity processing in repository paths", async () => {
  const url = "https://github.com/example/project|pipe&commat;@tail";
  const pulls = [pull(1, ["left"]), pull(2, ["right"])];
  const result = await readIntegrationBoard(
    { async mergeMany() { return [{ result: "clean" }]; } },
    { pullRequests: pulls, branchSnapshot: pulls, limit: 8 }, { ...repository, url }, evaluatedAt,
  );
  const markdown = noMentions(numberCaptions(renderIntegrationBoard(result), true));
  const target = "https://github.com/example/project%7Cpipe%26commat;%40tail/pull/";
  expect(markdown.match(/\[#1\]\(</g)).toHaveLength(3);
  expect(markdown.split(`[#1](<${target}1>)`)).toHaveLength(4);
  expect(markdown.split(`[#2](<${target}2>)`)).toHaveLength(4);
});

test("the final table and group fit without charging for unused omission notices", async () => {
  const url = "https://github.com/example/" + "a".repeat(32_117);
  const pulls = [pull(1, ["left"])];
  const result = await readIntegrationBoard(
    { async mergeMany() { return []; } },
    { pullRequests: pulls, branchSnapshot: pulls, limit: 8 }, { ...repository, url }, evaluatedAt,
  );
  const markdown = noMentions(numberCaptions(renderIntegrationBoard(result), true));
  expect(markdown).toContain(`- Group 1 · [#1](<${url}/pull/1>)`);
  expect(markdown).toContain("## Appendix. Sources");
  expect(markdown).not.toContain("omitted here");
  expect(markdown.length).toBeLessThanOrEqual(REPORT_LIMIT);
});
