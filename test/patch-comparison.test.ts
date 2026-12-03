import { expect, setDefaultTimeout, test } from "bun:test";
import { comparePatchEvidence, type PatchEvidence } from "../src/patch-comparison.ts";

setDefaultTimeout(0);

const base = "a".repeat(40);
const cherry = "b".repeat(40);
const reverted = "c".repeat(40);
const peer = "d".repeat(40);
const regrouped = "e".repeat(40);
const failure = { code: "git.patch_unavailable", reason: "The commit object was unavailable." };

test("a shared commit patch does not imply a matching complete PR patch after a revert", () => {
  const subject: PatchEvidence = {
    range: { base, head: reverted },
    commits: { limited: false, entries: [{ commit: cherry, patch: "add" }, { commit: reverted, patch: "revert" }] },
    complete: null,
  };
  const other: PatchEvidence = {
    range: { base, head: peer },
    commits: { limited: false, entries: [{ commit: peer, patch: "add" }] },
    complete: "add",
  };
  expect(comparePatchEvidence(subject, other)).toMatchObject({
    mode: "stable", subject: subject.range, peer: other.range,
    commits: { status: "complete", matches: [{ subject: cherry, peer }] },
    complete: { status: "empty" },
  });
});

test("a regrouped complete patch can match without sharing any historical commit patches", () => {
  const subject: PatchEvidence = {
    range: { base, head: reverted },
    commits: { limited: false, entries: [{ commit: cherry, patch: "first" }, { commit: reverted, patch: "second" }] },
    complete: "combined",
  };
  const other: PatchEvidence = {
    range: { base, head: regrouped },
    commits: { limited: false, entries: [{ commit: regrouped, patch: "combined" }] },
    complete: "combined",
  };
  const result = comparePatchEvidence(subject, other);
  expect(result.commits).toMatchObject({ status: "complete", matches: [] });
  expect(result.complete).toEqual({ status: "matched" });
});

test("a budget or missing commit retains verified matches and keeps the complete comparison independent", () => {
  const subject: PatchEvidence = {
    range: { base, head: reverted },
    commits: { limited: true, entries: [{ commit: cherry, patch: "add" }, { commit: reverted, patch: failure }] },
    complete: "subject",
  };
  const other: PatchEvidence = {
    range: { base, head: peer },
    commits: { limited: false, entries: [{ commit: peer, patch: "add" }] },
    complete: failure,
  };
  expect(comparePatchEvidence(subject, other)).toMatchObject({
    commits: { status: "partial", matches: [{ subject: cherry, peer }], subject: subject.commits },
    complete: { status: "unavailable", subject: null, peer: failure },
  });
});

test("unavailable commit history leaves a measured complete-patch result", () => {
  const subject: PatchEvidence = {
    range: { base, head: reverted },
    commits: failure,
    complete: "subject",
  };
  const other: PatchEvidence = {
    range: { base, head: peer },
    commits: { limited: false, entries: [] },
    complete: "peer",
  };
  expect(comparePatchEvidence(subject, other)).toMatchObject({
    commits: { status: "unavailable", matches: [], subject: failure },
    complete: { status: "different" },
  });
});
