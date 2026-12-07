import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { conflictOfChange, splitConflictPaths, type MergeAttempt } from "../src/merge-status.ts";

setDefaultTimeout(0);

// Oracle: a path conflicts in a three-way merge only when both sides changed it since the merge
// base. Between two pull request heads, the change's side also carries every target commit after
// the peer branched, so a conflicted path the change never modified is target drift
// (flyingrobots/footprint#291). Against its own base, every path is the change's.
const head = { commit: "h".repeat(40) };
const base = { commit: "b".repeat(40) };
const peer = (n: number) => ({ commit: String(n).repeat(40).slice(0, 40), pr: n });
const own = new Set(["docs/web.md", "src/app.ts"]);

describe("conflictOfChange", () => {
  test("keeps every path of a conflict with the change's own base", () => {
    const attempts: MergeAttempt[] = [{ left: base, right: head, result: { result: "conflicted", paths: ["CHANGELOG.md"] } }];
    expect(conflictOfChange(attempts, own)).toEqual({ left: base.commit, right: head.commit, paths: ["CHANGELOG.md"] });
  });

  test("ignores a peer conflict on paths the change does not modify", () => {
    const attempts: MergeAttempt[] = [
      { left: base, right: head, result: { result: "clean" } },
      { left: head, right: peer(382), peer: 382, result: { result: "conflicted", paths: ["CHANGELOG.md"] } },
    ];
    expect(conflictOfChange(attempts, own)).toBeUndefined();
  });

  test("keeps only the change's own paths of a peer conflict and names the peer", () => {
    const attempts: MergeAttempt[] = [
      { left: head, right: peer(7), peer: 7, result: { result: "conflicted", paths: ["CHANGELOG.md", "src/app.ts"] } },
    ];
    expect(conflictOfChange(attempts, own)).toEqual({ left: head.commit, right: peer(7).commit, peer: 7, paths: ["src/app.ts"] });
  });

  test("takes a later peer when the earlier peer conflicts only outside the change", () => {
    const attempts: MergeAttempt[] = [
      { left: head, right: peer(1), peer: 1, result: { result: "conflicted", paths: ["CHANGELOG.md"] } },
      { left: head, right: peer(2), peer: 2, result: { result: "conflicted", paths: ["docs/web.md"] } },
    ];
    expect(conflictOfChange(attempts, own)?.peer).toBe(2);
  });

  test("keeps a peer conflict whose paths git did not name, since nothing shows it is drift", () => {
    const attempts: MergeAttempt[] = [{ left: head, right: peer(5), peer: 5, result: { result: "conflicted", paths: [] } }];
    expect(conflictOfChange(attempts, own)).toEqual({ left: head.commit, right: peer(5).commit, peer: 5, paths: [] });
  });
});

describe("splitConflictPaths", () => {
  test("separates the paths the change modifies from the rest, in git's order", () => {
    expect(splitConflictPaths(["CHANGELOG.md", "src/app.ts", "z.md"], own)).toEqual({ inside: ["src/app.ts"], outside: ["CHANGELOG.md", "z.md"] });
  });
});
