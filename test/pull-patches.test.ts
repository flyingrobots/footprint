import { expect, setDefaultTimeout, test } from "bun:test";
import type { PullRequest } from "../src/overlap.ts";
import { renderPullPatchComparisons } from "../src/pull-patch-render.ts";
import { readPullPatchComparisons } from "../src/pull-patches.ts";

setDefaultTimeout(0);

const base = "a".repeat(40);
const subject = "b".repeat(40);
const peer = "c".repeat(40);
const newBase = "d".repeat(40);

test("compares only PRs whose revisions are confirmed and identifies every skipped peer", async () => {
  const listed = (number: number, headCommit: string, baseCommit = base): PullRequest => ({
    number, title: "PR " + number, isDraft: false, files: [], headCommit, baseCommit,
  });
  const author = listed(1, subject);
  const confirmed = listed(2, peer);
  const advancedTarget = listed(3, "e".repeat(40));
  const overBudget = listed(4, "f".repeat(40));
  const newPeer = listed(5, "0".repeat(40));
  const attempted: number[] = [];
  const reads: Parameters<typeof readPullPatchComparisons>[0] = {
    async peerRange({ number, head }) {
      attempted.push(number);
      return { base, head };
    },
    async commitRanges({ head }) {
      return { entries: [{ parent: base, commit: head }], limited: false };
    },
    async patchId() { return "stable-id"; },
  };
  const pulls = {
    pullRequests: [overBudget, author, advancedTarget, confirmed],
    branchSnapshot: [author, confirmed, { ...advancedTarget, baseCommit: newBase }, overBudget, newPeer],
    limit: 5,
  };
  const observed = await readPullPatchComparisons(
    reads, pulls, { commit: subject, branch: null }, { base, head: subject }, { peers: 1, commits: 2, bytes: 128 },
  );
  expect(attempted).toEqual([2]);
  expect(observed).toMatchObject({
    listingTruncated: true,
    possibleSubjects: [1],
    comparisons: [{ number: 2, patch: {
      commits: { status: "complete", matches: [{ subject, peer }] }, complete: { status: "matched" },
    } }],
    skipped: [
      { number: 3, reason: { code: "gh.patch_basis_unconfirmed" } },
      { number: 4, reason: { code: "git.patch_peer_budget" } },
      { number: 5, reason: { code: "gh.patch_basis_unconfirmed" } },
    ],
  });
});


test("unavailable Git reads never turn into a no-match finding", async () => {
  const failed = { code: "git.patch_unavailable", reason: "The Git objects were unavailable." };
  const pointed = { number: 2, title: "Peer", isDraft: false, files: [], headCommit: peer, baseCommit: base };
  const reads: Parameters<typeof readPullPatchComparisons>[0] = {
    async peerRange() { return { base, head: peer }; },
    async commitRanges() { return failed; },
    async patchId() { return failed; },
  };
  const result = await readPullPatchComparisons(
    reads, { pullRequests: [pointed], branchSnapshot: [pointed], limit: 5 },
    { commit: subject, branch: null }, { base, head: subject },
  );
  const report = renderPullPatchComparisons(result);
  expect(report).toContain("Commit evidence was incomplete or unavailable for 1 compared PR.");
  expect(report).toContain("Complete patches were unavailable for 1");
  expect(report).not.toContain("No patch matches were found");
});
