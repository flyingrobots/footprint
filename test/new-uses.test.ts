import { expect, setDefaultTimeout, test } from "bun:test";
import { computeOverlap } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";
import { readNewUses } from "../src/new-uses.ts";
import { memoryGh } from "./fakes/gh.ts";

setDefaultTimeout(0);

const BASE = "b".repeat(40);
const HEAD = "a".repeat(40);
const NEXT = "c".repeat(40);

test("reports lexical added-line hits and names unconfirmed or over-budget peers", async () => {
  const listed = [7, 8, 9].map((number) => ({
    number, title: "peer", isDraft: false, headCommit: HEAD, baseCommit: BASE,
  }));
  const last = listed.map((peer) => peer.number === 8 ? { ...peer, headCommit: NEXT } : peer);
  const lines = {
    7: [{ file: "unshared.ts", line: 12, text: "longer_oldName()" }, { file: "unshared.ts", line: 18, text: "oldName()" }],
    8: [{ file: "unknown.ts", line: 1, text: "oldName()" }],
  };
  const gh = memoryGh({ listings: [last], addedLines: lines });
  const pulls = listed.map((peer) => ({ ...peer, files: ["unshared.ts"] }));
  const result = await readNewUses(gh, { pullRequests: pulls, branchSnapshot: listed, limit: 70 }, { commit: null, branch: null }, ["oldName"], 2);
  expect(result?.hits).toEqual([{ number: 7, file: "unshared.ts", line: 18, symbol: "oldName" }]);
  expect(result?.scanned).toEqual([7]);
  expect(result?.unavailable.map(({ number, code }) => [number, code])).toEqual([
    [8, "gh.pull_patch_basis_changed"], [9, "gh.pull_patch_request_budget"],
  ]);
});

test("an added-line name match separates otherwise disjoint pull requests", () => {
  const prs = [
    { number: 7, title: "Remove export", isDraft: false, files: ["export.ts"] },
    { number: 9, title: "Mention export", isDraft: false, files: ["consumer.ts"] },
  ];
  const newUses = {
    requestLimit: 8, requestsAttempted: 1, listingTruncated: false, waveSubject: 7, possibleSubjects: [7], maxPatchBytes: 262144, scanned: [9],
    hits: [{ number: 9, file: "consumer.ts", line: 12, symbol: "oldName" }],
    unavailable: [{ number: 10, code: "gh.pull_patch_request_budget", reason: "Request limit reached." }],
  };
  const overlap = computeOverlap(["export.ts"], prs, { self: 7, newUses });
  expect(overlap.conflicts).toEqual([]);
  expect(overlap.waves.map(({ pullRequests }) => pullRequests)).toEqual([[7], [9]]);
  const report = renderOverlap(overlap, 16000, undefined, undefined, undefined, undefined, undefined, newUses);
  expect(report).toContain("consumer.ts:12");
  expect(report).toContain("#10");
  expect(report).toContain("Whole-word");
  expect(report).toContain("See Proposed waves (2 waves)");
  const missing = computeOverlap(["export.ts"], prs.map(p => p.number === 7 ? { ...p, files: null } : p), { self: 7, newUses });
  const unplaced = renderOverlap(missing, 16000, undefined, undefined, undefined, undefined, undefined, newUses);
  expect(unplaced).toContain("See Overlap among other PRs (1 wave)");
  expect(unplaced).not.toContain("Added-line export name matches also inform these waves.");
});

test("many listed peers stay within the request budget with named omissions", async () => {
  const listed = Array.from({ length: 70 }, (_, index) => ({
    number: index + 1, title: "peer", isDraft: false, headCommit: HEAD, baseCommit: BASE, headBranch: "peer-" + (index + 1), crossRepository: false,
  }));
  const gh = memoryGh({ listings: [listed], addedLines: Object.fromEntries(listed.map(({ number }) => [number, []])) });
  const result = await readNewUses(gh, { pullRequests: listed.map((peer) => ({ ...peer, files: [] })), branchSnapshot: listed, limit: 70 }, { commit: HEAD, branch: "peer-1" }, ["oldName"]);
  expect(result?.requestsAttempted).toBe(8);
  expect(result?.scanned).toEqual([2, 3, 4, 5, 6, 7, 8, 9]);
  expect(result?.listingTruncated).toBe(true);
  expect(result?.unavailable.map(({ number }) => number)).toEqual(listed.slice(9).map(({ number }) => number));
});

test("a moved subject keeps the pinned name hits and leaves live waves unchanged", async () => {
  const listed = [
    { number: 7, title: "Subject", isDraft: false, headCommit: HEAD, baseCommit: BASE, files: ["export.ts"] },
    { number: 9, title: "Peer", isDraft: false, headCommit: NEXT, baseCommit: BASE, files: ["consumer.ts"] },
  ];
  const moved = { ...listed[0]!, headCommit: "d".repeat(40) };
  const gh = memoryGh({
    listings: [[moved, listed[1]!]],
    addedLines: { 9: [{ file: "consumer.ts", line: 12, text: "oldName()" }] },
  });
  const result = await readNewUses(gh, { pullRequests: listed, branchSnapshot: listed, limit: 100 }, { commit: HEAD, branch: null }, ["oldName"]);
  expect(result?.hits).toHaveLength(1);
  expect(result?.waveSubject).toBeNull();
  expect(computeOverlap(["export.ts"], listed, { self: 7, newUses: result }).waves)
    .toEqual([{ wave: 1, pullRequests: [7, 9] }]);
});
