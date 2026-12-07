import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { attributeConflictPaths, conflictOfChange, driftOnlyConflicts, type MergeAttempt } from "../src/merge-status.ts";

setDefaultTimeout(0);

// Oracle: a path conflicts in a three-way merge only when both sides changed it since the merge
// base. Between two pull request heads, the change's side also carries every target commit after
// the peer branched. A conflicted path the change does not modify, on which the peer also
// conflicts with the change's base alone, conflicts with or without the change: target drift
// (flyingrobots/footprint#291). Against its own base, every path is the change's.
const head = { commit: "h".repeat(40) };
const base = { commit: "b".repeat(40) };
const peer = (n: number) => ({ commit: String(n).repeat(40).slice(0, 40), pr: n });
const own = new Set(["docs/web.md", "src/app.ts"]);
const conflicted = (...paths: string[]) => ({ result: "conflicted", paths }) as const;

describe("conflictOfChange", () => {
  test("keeps every path of a conflict with the change's own base", () => {
    const attempts: MergeAttempt[] = [{ left: base, right: head, result: conflicted("CHANGELOG.md") }];
    expect(conflictOfChange(attempts, own)).toEqual({ left: base.commit, right: head.commit, paths: ["CHANGELOG.md"] });
  });

  test("ignores a peer conflict wholly on paths the peer also conflicts on against the base", () => {
    const attempts: MergeAttempt[] = [
      { left: base, right: head, result: { result: "clean" } },
      { left: head, right: peer(382), peer: 382, result: conflicted("CHANGELOG.md"), peerAgainstBase: conflicted("CHANGELOG.md") },
    ];
    expect(conflictOfChange(attempts, own)).toBeUndefined();
  });

  test("keeps a peer conflict on a path the change does not name when the peer merges cleanly with the base", () => {
    // A peer that renamed src/app.ts to src/main.ts conflicts with the change at the new name.
    const attempts: MergeAttempt[] = [{ left: head, right: peer(7), peer: 7, result: conflicted("src/main.ts"), peerAgainstBase: { result: "clean" } }];
    expect(conflictOfChange(attempts, own)).toEqual({ left: head.commit, right: peer(7).commit, peer: 7, paths: ["src/main.ts"], drift: [] });
  });

  test("keeps a drift path the change also modifies", () => {
    const attempts: MergeAttempt[] = [{ left: head, right: peer(7), peer: 7, result: conflicted("CHANGELOG.md", "src/app.ts"), peerAgainstBase: conflicted("CHANGELOG.md", "src/app.ts") }];
    expect(conflictOfChange(attempts, own)?.paths).toEqual(["src/app.ts"]);
  });

  test("names the paths it left out as drift", () => {
    const attempts: MergeAttempt[] = [{ left: head, right: peer(7), peer: 7, result: conflicted("CHANGELOG.md", "src/app.ts"), peerAgainstBase: conflicted("CHANGELOG.md") }];
    expect(conflictOfChange(attempts, own)?.drift).toEqual(["CHANGELOG.md"]);
  });

  test("keeps every path when the peer's merge with the base was not measured", () => {
    const attempts: MergeAttempt[] = [{ left: head, right: peer(7), peer: 7, result: conflicted("CHANGELOG.md"),
      peerAgainstBase: { result: "unavailable", code: "merge.budget_spent", reason: "budget" } }];
    expect(conflictOfChange(attempts, own)?.paths).toEqual(["CHANGELOG.md"]);
  });

  test("takes a later peer when the earlier peer conflicts only on drift", () => {
    const attempts: MergeAttempt[] = [
      { left: head, right: peer(1), peer: 1, result: conflicted("CHANGELOG.md"), peerAgainstBase: conflicted("CHANGELOG.md") },
      { left: head, right: peer(2), peer: 2, result: conflicted("docs/web.md"), peerAgainstBase: { result: "clean" } },
    ];
    expect(conflictOfChange(attempts, own)?.peer).toBe(2);
  });

  test("keeps a peer conflict whose paths git did not name, since nothing shows it is drift", () => {
    const attempts: MergeAttempt[] = [{ left: head, right: peer(5), peer: 5, result: conflicted() }];
    expect(conflictOfChange(attempts, own)).toEqual({ left: head.commit, right: peer(5).commit, peer: 5, paths: [], drift: [] });
  });
});

describe("attributeConflictPaths", () => {
  test("separates drift from the change's paths, in git's order", () => {
    expect(attributeConflictPaths(["CHANGELOG.md", "src/app.ts", "z.md"], own, conflicted("z.md", "CHANGELOG.md", "src/app.ts")))
      .toEqual({ inside: ["src/app.ts"], outside: ["CHANGELOG.md", "z.md"] });
  });
});

describe("driftOnlyConflicts", () => {
  test("names each peer whose conflict is wholly drift, and no other", () => {
    const attempts: MergeAttempt[] = [
      { left: base, right: head, result: conflicted("x.md") },
      { left: head, right: peer(1), peer: 1, result: conflicted("CHANGELOG.md"), peerAgainstBase: conflicted("CHANGELOG.md") },
      { left: head, right: peer(2), peer: 2, result: conflicted("CHANGELOG.md", "src/app.ts"), peerAgainstBase: conflicted("CHANGELOG.md") },
    ];
    expect([...driftOnlyConflicts(attempts, own)]).toEqual([[1, ["CHANGELOG.md"]]]);
  });
});
