import { expect, setDefaultTimeout, test } from "bun:test";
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
  const result = await readNewUses(gh, pulls, 70, null, ["oldName"], 2);
  expect(result?.hits).toEqual([{ number: 7, file: "unshared.ts", line: 18, symbol: "oldName" }]);
  expect(result?.scanned).toEqual([7]);
  expect(result?.unavailable.map(({ number, code }) => [number, code])).toEqual([
    [8, "gh.pull_patch_basis_changed"], [9, "gh.pull_patch_request_budget"],
  ]);
});
