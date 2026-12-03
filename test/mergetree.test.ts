// git merge-tree on overlap edges (flyingrobots/footprint#80). The fixture is real git: a bare
// "origin" holding pull request heads as refs/pull/<n>/head, as GitHub does, and a clone that, like
// any plain clone, does not have them (cloned over file://, so git copies only the objects the
// cloned refs reach, as a network clone does; a plain path clone hard-links the whole store). The oracle for clean and conflicted is git itself on a
// throwaway merge: the fixture's branches are built to conflict, or not, on purpose.
import { beforeAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { homedir } from "node:os";
import { defaultCacheDir, fetchConfigEnv, fetchSourceFor, isPartialClone, mergeRunner, ownedScratch, pullSide, redactUrl, SCRATCH_MARKER, type Side } from "../src/mergetree.ts";
import { measureReverts, renderRevertScenarios, REVERT_MARKDOWN_BUDGET, type RevertScenarios } from "../src/revert-scenarios.ts";
import { gitMergeBatches } from "../src/adapters/git/merge-batch.ts";
import { gitHeadFetch, unlocated } from "../src/adapters/fetch/git.ts";
import type { FetchPort } from "../src/ports/fetch.ts";
import type { MergeResult } from "../src/merge.ts";
import type { MergeBatchPort } from "../src/ports/merge-batch.ts";
import { FakeFetch } from "./fakes/fetch.ts";
import { FakeMergeBatches } from "./fakes/merge-batches.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

// No inherited GIT_DIR or kin (bot review of #98): git init would initialize the caller's repository.
const INHERITED = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|PREFIX|CEILING_DIRECTORIES)$/.test(k)));
const ENV = { ...INHERITED, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
let origin = "";
let clone = "";
let work = "";
const head: Record<number, string> = {};

function git(cwd: string, ...a: string[]): string {
  const r = Bun.spawnSync(["git", "-c", "user.name=f", "-c", "user.email=f@example.invalid", "-c", "commit.gpgsign=false", ...a], { cwd, env: ENV, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`git ${a.join(" ")}: ${r.stderr}`);
  return r.stdout.toString().trim();
}
const lines = (tag: string, at: number) => Array.from({ length: 10 }, (_, i) => (i === at ? `${tag}\n` : `line ${i}\n`)).join("");

beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "footprint-mt-work-"));
  origin = mkdtempSync(join(tmpdir(), "footprint-mt-origin-"));
  git(origin, "init", "-q", "--bare", "-b", "main");
  git(work, "init", "-q", "-b", "main");
  writeFileSync(join(work, "f.txt"), lines("", -1));
  writeFileSync(join(work, "g.txt"), lines("", -1));
  writeFileSync(join(work, "h.txt"), lines("", -1));
  // Committed attributes are the repository's own merge rules and must be honored (ADR 0001):
  // h.txt merges by union. g.txt names a driver no configuration footprint reads defines, so git's
  // built-in text merge applies, unless a user's configuration leaks in and defines it.
  writeFileSync(join(work, ".gitattributes"), "h.txt merge=union\ng.txt merge=custom\n");
  git(work, "add", "-A");
  git(work, "commit", "-q", "-m", "base");
  git(work, "push", "-q", origin, "main");
  // #1 and #2 change the same line of f.txt: they conflict. #3 and #4 change different lines of
  // g.txt: they share the file and merge cleanly.
  for (const [n, file, tag, at] of [[1, "f.txt", "one", 0], [2, "f.txt", "two", 0], [3, "g.txt", "three", 0], [4, "g.txt", "four", 9], [5, "h.txt", "five", 0], [6, "h.txt", "six", 0]] as const) {
    git(work, "checkout", "-q", "-B", `b${n}`, "main");
    writeFileSync(join(work, file), lines(tag, at));
    git(work, "commit", "-q", "-am", `pr ${n}`);
    head[n] = git(work, "rev-parse", "HEAD");
    git(work, "push", "-q", origin, `HEAD:refs/pull/${n}/head`);
  }
  clone = mkdtempSync(join(tmpdir(), "footprint-mt-clone-"));
  git(clone, "clone", "-q", `file://${origin}`, ".");
});

const pr = (n: number): Side => ({ commit: head[n]!, pr: n });
// Every runner gets its own cache, so no test writes to the real ~/.cache or sees another's refs.
const cache = () => mkdtempSync(join(tmpdir(), "footprint-mt-cache-"));
const run = (fetch = true) => mergeRunner({ repo: clone, fetch, cacheDir: cache() });

test("reverts the integrated subject while preserving unrelated target and wave work", async () => {
  const repository = mkdtempSync(join(tmpdir(), "footprint-revert-target-"));
  git(repository, "init", "-qb", "main");
  function commit(message: string): string {
    git(repository, "add", "-A");
    git(repository, "commit", "-qm", message);
    return git(repository, "rev-parse", "HEAD");
  }
  writeFileSync(join(repository, "subject.txt"), "before\n");
  writeFileSync(join(repository, "elsewhere.txt"), "original\n");
  const base = commit("base");
  git(repository, "switch", "-qc", "subject");
  writeFileSync(join(repository, "subject.txt"), "before\nadded\n");
  const subject = commit("subject additions");
  git(repository, "switch", "-q", "main");
  writeFileSync(join(repository, "elsewhere.txt"), "target\n");
  const target = commit("unrelated target update");
  git(repository, "switch", "-qc", "peer");
  writeFileSync(join(repository, "elsewhere.txt"), "later wave\n");
  const peer = commit("later target update");
  git(repository, "switch", "-qc", "dependent", subject);
  writeFileSync(join(repository, "subject.txt"), "before\nchanged by peer\n");
  const dependent = commit("peer modifies the added line");
  const runner = mergeRunner({ repo: repository, fetch: false, cacheDir: cache() });
  const integrated = await runner.integrate({ commit: target }, { commit: subject });
  if (!("commit" in integrated)) throw Error("The pinned target and subject should integrate");
  const afterPeer = await runner.integrate(integrated, { commit: peer });
  if (!("commit" in afterPeer)) throw Error("The disjoint peer should integrate");
  const reverted = await runner.revert(afterPeer, integrated, { commit: target });
  expect(reverted.result).toBe("clean");
  if (reverted.result !== "clean") throw Error("Expected a clean revert tree");
  expect(git(runner.scratchDir, "show", reverted.tree + ":subject.txt")).toBe("before");
  expect(git(runner.scratchDir, "show", reverted.tree + ":elsewhere.txt")).toBe("later wave");
  const afterDependent = await runner.integrate(afterPeer, { commit: dependent });
  if (!("commit" in afterDependent)) throw Error("The dependent peer should integrate");
  expect(await runner.revert(afterDependent, integrated, { commit: target })).toEqual({
    result: "conflicted", paths: ["subject.txt"],
  });
  expect(git(repository, "merge-base", subject, target)).toBe(base);
  expect(git(repository, "rev-parse", "HEAD")).toBe(dependent);
});

test("reverts an added file and names peers skipped by the merge budget", async () => {
  const repository = mkdtempSync(join(tmpdir(), "footprint-revert-add-"));
  git(repository, "init", "-qb", "main");
  git(repository, "commit", "-q", "--allow-empty", "-m", "base");
  const target = { commit: git(repository, "rev-parse", "HEAD") };
  writeFileSync(join(repository, "added.txt"), "new file\n");
  git(repository, "add", "added.txt");
  git(repository, "commit", "-qm", "add");
  const subject = { commit: git(repository, "rev-parse", "HEAD") };
  const runner = mergeRunner({ repo: repository, fetch: false, cacheDir: cache(), mergeBudget: 4 });
  const integrated = await runner.integrate(target, subject);
  if (!("commit" in integrated)) throw Error("Expected the subject to integrate");
  const reverted = await runner.revert(integrated, integrated, target);
  if (reverted.result !== "clean") throw Error("Expected a clean revert tree");
  expect(git(runner.scratchDir, "ls-tree", "--name-only", reverted.tree)).toBe("");
  const waves = [{ wave: 1, pullRequests: [73] }, { wave: 2, pullRequests: [74] }];
  const report = await measureReverts(runner, target, subject, waves, () => subject, [], null);
  expect(report.checkpoints.map(({ result }) => result.result)).toEqual(["clean", "unavailable", "unavailable"]);
  expect(report.excluded.map(({ number }) => number)).toEqual([73, 74]);
  expect(renderRevertScenarios(report)).toContain("#73");
  expect(renderRevertScenarios(report)).toContain("#74");
});

test("revert scenarios exclude the evaluated subject from the proposed later waves", async () => {
  const repository = mkdtempSync(join(tmpdir(), "footprint-revert-self-"));
  git(repository, "init", "-qb", "main");
  git(repository, "commit", "-q", "--allow-empty", "-m", "base");
  const target = { commit: git(repository, "rev-parse", "HEAD") };
  writeFileSync(join(repository, "added.txt"), "new file\n");
  git(repository, "add", "added.txt");
  git(repository, "commit", "-qm", "add");
  const subject = { commit: git(repository, "rev-parse", "HEAD"), pr: 19 };
  const runner = mergeRunner({ repo: repository, fetch: false, cacheDir: cache() });
  const waves = [{ wave: 1, pullRequests: [19] }];
  const report = await measureReverts(runner, target, subject, waves, () => subject, [], null);
  expect(report.checkpoints).toEqual([{ wave: 0, pullRequests: [], result: { result: "clean" } }]);
  expect(runner.analysis().mergesRun).toBe(2);
});

test("a wave that edits a deleted file leaves its revert checkpoint unavailable", async () => {
  const repository = mkdtempSync(join(tmpdir(), "footprint-revert-delete-"));
  git(repository, "init", "-qb", "main");
  writeFileSync(join(repository, "conflict.txt"), "original\n");
  git(repository, "add", "conflict.txt");
  git(repository, "commit", "-qm", "base");
  const target = { commit: git(repository, "rev-parse", "HEAD") };
  git(repository, "switch", "-qc", "subject");
  git(repository, "rm", "-q", "conflict.txt");
  git(repository, "commit", "-qm", "delete file");
  const subject = { commit: git(repository, "rev-parse", "HEAD") };
  git(repository, "switch", "-q", "main");
  writeFileSync(join(repository, "conflict.txt"), "peer edits file\n");
  git(repository, "commit", "-qam", "edit");
  const peer = { commit: git(repository, "rev-parse", "HEAD") };
  const runner = mergeRunner({ repo: repository, fetch: false, cacheDir: cache() });
  const waves = [{ wave: 1, pullRequests: [75] }];
  const report = await measureReverts(runner, target, subject, waves, () => peer, [], null);
  expect(report.checkpoints.map(({ result }) => result.result)).toEqual(["clean", "unavailable"]);
  expect(report.excluded).toEqual([{ number: 75, reason: "#75: The forward integration conflicts in conflict.txt." }]);
});

test("a long upstream diagnostic keeps the missing-wave qualifier within the report budget", () => {
  const report: RevertScenarios = {
    target: null, subject: null, excluded: [],
    checkpoints: [{ wave: 0, pullRequests: [], result: { result: "clean" } }],
    wavesLimitation: "GitHub could not list the proposed waves. ".repeat(3000),
  };
  const markdown = renderRevertScenarios(report);
  expect(markdown.length).toBeLessThanOrEqual(REVERT_MARKDOWN_BUDGET);
  expect(markdown).toContain("Proposed waves were unavailable");
  expect(markdown).toContain("| Target alone |");
  expect(markdown).toContain("</details>");
});

describe("git merge-tree on two pull request heads (flyingrobots/footprint#80)", () => {
  test("the fixture's clone lacks the pull request heads, as a plain clone does", () => {
    const r = Bun.spawnSync(["git", "cat-file", "-e", `${head[1]}^{commit}`], { cwd: clone, env: ENV });
    expect(r.exitCode).not.toBe(0);
  });

  test("same-base comparisons use one merge-tree process and retain ordered results", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-batch-"));
    const executable = join(bin, "git");
    const calls = join(bin, "merge-calls");
    const real = Bun.which("git")!;
    writeFileSync(executable, `#!/bin/sh\ncase " $* " in *" merge-tree "*) printf '%s\\n' "$*" >> "${calls}";; esac\nexec "${real}" "$@"\n`);
    chmodSync(executable, 0o755);
    const runner = mergeRunner({ repo: clone, fetch: true, cacheDir: cache(), git: executable });
    const results = await runner.mergeMany([
      { a: pr(1), b: pr(2) }, { a: pr(3), b: pr(4) }, { a: pr(5), b: pr(6) },
    ]);
    expect(results).toEqual([{ result: "conflicted", paths: ["f.txt"] }, { result: "clean" }, { result: "clean" }]);
    const invocations = () => readFileSync(calls, "utf8").trim().split("\n");
    expect(invocations()).toEqual([expect.stringContaining("--stdin")]);
    expect(invocations()[0]).toContain(`--attr-source=${git(work, "rev-parse", "main")}`);
    expect(runner.analysis().mergesRun).toBe(3);
    expect(await runner.mergeMany([{ a: pr(2), b: pr(1) }, { a: pr(2), b: pr(2) }]))
      .toEqual([{ result: "conflicted", paths: ["f.txt"] }, { result: "clean" }]);
    expect(invocations()).toHaveLength(2);
    expect(invocations()[1]).toContain(`--attr-source=${pr(2).commit}`);
    expect(runner.analysis().mergesRun).toBe(4);
  });

  test("the merge batch port preserves pair order and conflict paths", async () => {
    const base = git(work, "rev-parse", "main");
    const pairs = [{ a: pr(1), b: pr(2) }, { a: pr(3), b: pr(4) }];
    const conflicted = { result: "conflicted", paths: ["f.txt"] } as const;
    const clean = { result: "clean" } as const;
    const real = gitMergeBatches(work, "git", 10_000, ENV);
    const fake = new FakeMergeBatches(new Map<string, MergeResult>([
      [`${base} ${head[1]} ${head[2]}`, conflicted],
      [`${base} ${head[3]} ${head[4]}`, clean],
    ]));
    for (const port of [real, fake] satisfies readonly MergeBatchPort[]) {
      expect(await port.compare(base, pairs)).toEqual([conflicted, clean]);
    }
  });

  test("the fetch port caches a fetched head and names peers beyond its budget", async () => {
    const remote = new Map([[1, pr(1).commit], [2, pr(2).commit]]);
    const scratch = mkdtempSync(join(tmpdir(), "footprint-fetch-contract-"));
    git(scratch, "init", "-q", "--bare");
    const real = gitHeadFetch({ repo: clone, scratchDir: scratch, top: clone, git: "git", userEnv: unlocated(ENV), iso: ENV,
      fetch: true, fetchFrom: `file://${origin}`, fetchBudget: 1, fetchTimeoutMs: 10_000, ready: async () => null, isSimulated: () => false });
    const fake = new FakeFetch([], remote, 1, 10_000);
    for (const port of [real, fake] satisfies readonly FetchPort[]) {
      expect(await port.ensure(pr(1))).toBeNull();
      expect(await port.ensure(pr(1))).toBeNull();
      expect(await port.ensure(pr(2))).toMatchObject({ result: "unavailable", code: "git.head_missing" });
      expect(port.analysis()).toEqual({ fetch: true, fetched: 1, fetchBudget: 1, fetchTimeoutMs: 10_000 });
    }
  });

  test("two heads that change the same line conflict, with the path named", async () => {
    expect(await run().merge(pr(1), pr(2))).toEqual({ result: "conflicted", paths: ["f.txt"] });
  });

  test("two heads that change different lines of one file merge cleanly", async () => {
    expect(await run().merge(pr(3), pr(4))).toEqual({ result: "clean" });
  });

  test("a missing head is fetched into the scratch repository, never into the clone (ADR 0001)", async () => {
    const fresh = mkdtempSync(join(tmpdir(), "footprint-mt-untouched-"));
    git(fresh, "clone", "-q", `file://${origin}`, ".");
    const refsBefore = git(fresh, "for-each-ref");
    const objectsBefore = git(fresh, "count-objects", "-v");
    const r = mergeRunner({ repo: fresh, fetch: true, cacheDir: cache() });
    expect(await r.merge(pr(3), pr(4))).toEqual({ result: "clean" });
    expect(git(r.scratchDir, "rev-parse", "refs/footprint/pull/3")).toBe(head[3]!);
    expect(git(fresh, "for-each-ref")).toBe(refsBefore);
    expect(git(fresh, "count-objects", "-v")).toBe(objectsBefore);
    expect(r.analysis()).toMatchObject({ fetched: 2, mergesRun: 1 });
  });

  test("the repository's committed .gitattributes are honored: a union merge is clean", async () => {
    expect(await run().merge(pr(5), pr(6))).toEqual({ result: "clean" });
  });

  test("the user's personal attributes do not reach the merge", async () => {
    const personal = mkdtempSync(join(tmpdir(), "footprint-mt-personal-"));
    git(personal, "clone", "-q", `file://${origin}`, ".");
    writeFileSync(join(personal, ".git", "info", "attributes"), "g.txt -merge\nh.txt -merge\n");
    const r = mergeRunner({ repo: personal, fetch: true, cacheDir: cache() });
    expect(await r.merge(pr(3), pr(4))).toEqual({ result: "clean" });
    expect(await r.merge(pr(5), pr(6))).toEqual({ result: "clean" });
  });

  test("the user's global configuration does not reach the merge", async () => {
    const home = mkdtempSync(join(tmpdir(), "footprint-mt-home-"));
    const config = join(home, "gitconfig");
    writeFileSync(config, "[merge \"custom\"]\n\tdriver = false\n");
    const leaky = { ...process.env, GIT_CONFIG_GLOBAL: config };
    // The oracle: with that configuration, git in a checkout holding both heads conflicts on g.txt.
    const inClone = Bun.spawnSync(["git", "merge-tree", "--write-tree", "--name-only", head[3]!, head[4]!], { cwd: work, env: leaky });
    expect(inClone.exitCode).toBe(1);
    const r = mergeRunner({ repo: clone, fetch: true, cacheDir: cache(), env: leaky });
    expect(await r.merge(pr(3), pr(4))).toEqual({ result: "clean" });
  });

  test("refs of pull requests no longer open are pruned from the scratch repository", async () => {
    const r = run();
    await r.merge(pr(1), pr(2));
    expect(await r.prune([2])).toEqual({ pruned: [1] });
    expect(Bun.spawnSync(["git", "rev-parse", "--verify", "--quiet", "refs/footprint/pull/1"], { cwd: r.scratchDir }).exitCode).not.toBe(0);
    expect(git(r.scratchDir, "rev-parse", "refs/footprint/pull/2")).toBe(head[2]!);
  });

  test("scratch pruning uses one deletion transaction as the ref count grows", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-prune-batch-"));
    const executable = join(bin, "git");
    const calls = join(bin, "update-ref-calls");
    const real = Bun.which("git")!;
    writeFileSync(executable, `#!/bin/sh\nif [ "$1" = update-ref ]; then printf '%s\\n' "$*" >> "${calls}"; fi\nexec "${real}" "$@"\n`);
    chmodSync(executable, 0o755);
    const base = git(clone, "rev-parse", "main");
    for (const count of [1, 40]) {
      const r = mergeRunner({ repo: clone, fetch: false, cacheDir: cache(), git: executable });
      expect(await r.ensure({ commit: base })).toBeNull();
      git(r.scratchDir, "update-ref", "refs/footprint/pull/1", base);
      const stale = Array.from({ length: count }, (_, i) => i + 2);
      for (const n of stale) git(r.scratchDir, "update-ref", `refs/footprint/pull/${n}`, base);
      writeFileSync(calls, "");
      expect(await r.prune([1])).toEqual({ pruned: stale });
      expect(git(r.scratchDir, "for-each-ref", "--format=%(refname)", "refs/footprint/pull/")).toBe("refs/footprint/pull/1");
      expect(readFileSync(calls, "utf8").trim().split("\n")).toHaveLength(1);
    }
  });

  test("a ref moved between listing and pruning aborts the transaction", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-prune-race-"));
    const executable = join(bin, "git");
    const real = Bun.which("git")!;
    const base = git(clone, "rev-parse", "main");
    writeFileSync(executable, `#!/bin/sh\nif [ "$1 $2" = 'update-ref --stdin' ]; then "${real}" update-ref refs/footprint/pull/2 ${head[1]}; fi\nexec "${real}" "$@"\n`);
    chmodSync(executable, 0o755);
    const r = mergeRunner({ repo: clone, fetch: true, cacheDir: cache(), git: executable });
    expect(await r.ensure(pr(1))).toBeNull();
    git(r.scratchDir, "update-ref", "refs/footprint/pull/2", base);
    git(r.scratchDir, "update-ref", "refs/footprint/pull/3", base);

    expect(await r.prune([1])).toEqual({ pruned: [], reason: expect.stringContaining("refs/footprint/pull/2") });
    expect(git(r.scratchDir, "rev-parse", "refs/footprint/pull/2")).toBe(head[1]!);
    expect(git(r.scratchDir, "rev-parse", "refs/footprint/pull/3")).toBe(base);
  });

  test("with --no-fetch a missing head is unavailable, with the command to run", async () => {
    const bare = mkdtempSync(join(tmpdir(), "footprint-mt-nofetch-"));
    git(bare, "clone", "-q", `file://${origin}`, ".");
    const m = await mergeRunner({ repo: bare, fetch: false, cacheDir: cache() }).merge(pr(1), pr(2));
    expect(m).toMatchObject({ result: "unavailable", code: "git.head_missing" });
    expect(m.result === "unavailable" && m.reason).toContain("git fetch origin pull/1/head");
    expect(m.result === "unavailable" && m.reason).toContain("--no-fetch");
  });

  test("a head that moved since gh listed it is unavailable, never merged at the new head", async () => {
    const stale = mkdtempSync(join(tmpdir(), "footprint-mt-moved-"));
    git(stale, "clone", "-q", `file://${origin}`, ".");
    const listed: Side = { commit: "1".repeat(40), pr: 1 };
    expect(await mergeRunner({ repo: stale, fetch: true, cacheDir: cache() }).merge(listed, pr(2))).toMatchObject({ result: "unavailable", code: "git.head_moved" });
  });

  test("a git without merge-tree --write-tree is a stated limitation", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-oldgit-"));
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "--write-tree" ] && { echo "error: unknown option \\\`write-tree'" >&2; echo "usage: git merge-tree [--write-tree] [<options>] <branch1> <branch2>" >&2; exit 129; }; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const m = await mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache() }).merge(pr(3), pr(4));
    expect(m).toMatchObject({ result: "unavailable", code: "git.merge_tree_unsupported" });
  });

  test("past the merge budget an edge is unavailable, merge.budget_spent", async () => {
    const r = mergeRunner({ repo: clone, fetch: true, mergeBudget: 1, cacheDir: cache() });
    expect((await r.merge(pr(3), pr(4))).result).toBe("clean");
    expect(await r.merge(pr(1), pr(2))).toMatchObject({ result: "unavailable", code: "merge.budget_spent" });
    expect(r.analysis()).toMatchObject({ mergesRun: 1, mergeBudget: 1 });
  });

  test("the same pair merged twice is merged once", async () => {
    const r = run();
    await r.merge(pr(3), pr(4));
    await r.merge(pr(4), pr(3));
    expect(r.analysis().mergesRun).toBe(1);
  });

  // footprint deletes or writes a scratch directory only when it can show it made it: inside its
  // own cache root, not a symlink, holding the marker that names this clone.
  test("a directory footprint did not make is never written or deleted", async () => {
    const root = cache();
    const r = mergeRunner({ repo: clone, fetch: true, cacheDir: root });
    // Someone else's repository already sits at the scratch path.
    mkdirSync(r.scratchDir, { recursive: true });
    git(r.scratchDir, "init", "-q", "--bare");
    const alternates = join(r.scratchDir, "objects", "info", "alternates");
    expect(await r.merge(pr(3), pr(4))).toMatchObject({ result: "unavailable", code: "merge.scratch_failed" });
    expect(existsSync(alternates)).toBe(false);
    expect(existsSync(join(r.scratchDir, "HEAD"))).toBe(true);
  });

  test("ownedScratch: only footprint's own directory, under its root, for this clone", async () => {
    const root = cache();
    const r = mergeRunner({ repo: clone, fetch: true, cacheDir: root });
    expect((await r.merge(pr(3), pr(4))).result).toBe("clean");
    const marker = readFileSync(join(r.scratchDir, SCRATCH_MARKER), "utf8");
    expect(ownedScratch(r.scratchDir, root, marker.trim())).toBe(true);
    expect(ownedScratch(r.scratchDir, root, "/some/other/clone/.git")).toBe(false);
    expect(ownedScratch(r.scratchDir, cache(), marker.trim())).toBe(false);
    const link = join(root, "scratch", "0123456789abcdef");
    symlinkSync(r.scratchDir, link);
    expect(ownedScratch(link, root, marker.trim())).toBe(false);
    const unmarked = join(root, "scratch", "fedcba9876543210");
    mkdirSync(unmarked);
    expect(ownedScratch(unmarked, root, marker.trim())).toBe(false);
  });

  // Review of #98, round 2.
  test("an inherited GIT_DIR (a hook, an alias, a worktree) does not send the fetch into the clone", async () => {
    const fresh = mkdtempSync(join(tmpdir(), "footprint-mt-gitdir-"));
    git(fresh, "clone", "-q", `file://${origin}`, ".");
    const refsBefore = git(fresh, "for-each-ref");
    const objectsBefore = git(fresh, "count-objects", "-v");
    const r = mergeRunner({ repo: fresh, fetch: true, cacheDir: cache(), env: { ...process.env, GIT_DIR: join(fresh, ".git") } });
    expect(await r.merge(pr(3), pr(4))).toEqual({ result: "clean" });
    expect(git(fresh, "for-each-ref")).toBe(refsBefore);
    expect(git(fresh, "count-objects", "-v")).toBe(objectsBefore);
  });

  test("a shallow clone is a stated limitation, never a false 'no common commit'", async () => {
    const shallow = mkdtempSync(join(tmpdir(), "footprint-mt-shallow-"));
    git(shallow, "clone", "-q", "--depth", "1", `file://${origin}`, ".");
    const r = mergeRunner({ repo: shallow, fetch: true, cacheDir: cache() });
    for (let i = 0; i < 2; i += 1) {
      const m = await r.merge(pr(3), pr(4));
      expect(m).toMatchObject({ result: "unavailable", code: "git.shallow_clone" });
      expect(JSON.stringify(m)).toContain("--unshallow");
    }
  });

  test("a SHA-256 repository merges", async () => {
    const o256 = mkdtempSync(join(tmpdir(), "footprint-mt-o256-"));
    const w256 = mkdtempSync(join(tmpdir(), "footprint-mt-w256-"));
    git(o256, "init", "-q", "--bare", "--object-format=sha256", "-b", "main");
    git(w256, "init", "-q", "--object-format=sha256", "-b", "main");
    writeFileSync(join(w256, "g.txt"), lines("", -1));
    git(w256, "add", "-A"); git(w256, "commit", "-q", "-m", "base"); git(w256, "push", "-q", o256, "main");
    const h: Record<number, string> = {};
    for (const [n, at] of [[1, 0], [2, 9]] as const) {
      git(w256, "checkout", "-q", "-B", `b${n}`, "main");
      writeFileSync(join(w256, "g.txt"), lines(`s${n}`, at));
      git(w256, "commit", "-q", "-am", `pr ${n}`);
      h[n] = git(w256, "rev-parse", "HEAD");
      git(w256, "push", "-q", o256, `HEAD:refs/pull/${n}/head`);
    }
    const c256 = mkdtempSync(join(tmpdir(), "footprint-mt-c256-"));
    git(c256, "clone", "-q", `file://${o256}`, ".");
    const r = mergeRunner({ repo: c256, fetch: true, cacheDir: cache() });
    expect(await r.merge({ commit: h[1]!, pr: 1 }, { commit: h[2]!, pr: 2 })).toEqual({ result: "clean" });
  });

  test("the fetch goes to the repository gh lists, not to origin when origin is a fork", async () => {
    // A fork whose refs/pull/1/head is an unrelated commit: fetching from it gave a false 'head moved'.
    const fork = mkdtempSync(join(tmpdir(), "footprint-mt-fork-"));
    git(fork, "clone", "-q", "--bare", `file://${origin}`, ".");
    git(fork, "fetch", "-q", `file://${origin}`, "+refs/pull/2/head:refs/pull/1/head");
    const tri = mkdtempSync(join(tmpdir(), "footprint-mt-tri-"));
    git(tri, "clone", "-q", `file://${fork}`, ".");
    git(tri, "remote", "add", "upstream", `file://${origin}`);
    const r = mergeRunner({ repo: tri, fetch: true, cacheDir: cache(), fetchFrom: `file://${origin}` });
    expect(await r.merge(pr(1), pr(2))).toEqual({ result: "conflicted", paths: ["f.txt"] });
  });

  test("fetchSourceFor picks the clone's remote for gh's repository, else gh's URL", () => {
    const remotes = [{ name: "origin", url: "git@github.com:me/footprint.git" }, { name: "upstream", url: "https://github.com/flyingrobots/footprint" }];
    expect(fetchSourceFor(remotes, "flyingrobots/footprint", "https://github.com/flyingrobots/footprint")).toBe("https://github.com/flyingrobots/footprint");
    expect(fetchSourceFor([{ name: "origin", url: "git@github.com:Flyingrobots/Footprint.git" }], "flyingrobots/footprint", "https://github.com/flyingrobots/footprint")).toBe("git@github.com:Flyingrobots/Footprint.git");
    expect(fetchSourceFor([{ name: "origin", url: "git@github.com:me/footprint.git" }], "flyingrobots/footprint", "https://github.com/flyingrobots/footprint")).toBe("https://github.com/flyingrobots/footprint");
    expect(fetchSourceFor([{ name: "origin", url: "git@github.com:me/other-footprint.git" }], "me/footprint", "https://github.com/me/footprint")).toBe("https://github.com/me/footprint");
  });

  test("the clone's own http, credential and url settings reach the fetch, and nothing else of its config", () => {
    const cfg = mkdtempSync(join(tmpdir(), "footprint-mt-cfg-"));
    git(cfg, "init", "-q");
    git(cfg, "config", "http.https://github.com/.extraheader", "AUTHORIZATION: basic abc");
    git(cfg, "config", "credential.helper", "store");
    git(cfg, "config", "url.git@github.com:.insteadOf", "gh:");
    git(cfg, "config", "core.hooksPath", "/somewhere");
    const env = fetchConfigEnv(cfg, {});
    const pairs = Object.fromEntries(Array.from({ length: Number(env.GIT_CONFIG_COUNT) }, (_, i) => [env[`GIT_CONFIG_KEY_${i}`], env[`GIT_CONFIG_VALUE_${i}`]]));
    expect(pairs["http.https://github.com/.extraheader"]).toBe("AUTHORIZATION: basic abc");
    expect(pairs["credential.helper"]).toBe("store");
    expect(pairs["url.git@github.com:.insteadof"]).toBe("gh:");
    expect(JSON.stringify(pairs)).not.toContain("hookspath");
  });

  test("after a fetch times out, the rest are not attempted this run", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-slowfetch-"));
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "fetch" ] && exec sleep 100000; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const r = mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache(), fetchTimeoutMs: 300 });
    // The stand-in fetch never answers: a second fetch attempted would hang here, not pass.
    expect(await r.merge(pr(1), pr(2))).toMatchObject({ result: "unavailable", code: "git.timeout" });
    expect(await r.merge(pr(3), pr(4))).toMatchObject({ result: "unavailable", code: "git.fetch_failed", reason: expect.stringContaining("not attempted") });
    expect(r.analysis().fetched).toBe(0);
  });

  test("first runs racing on one clone all get the scratch repository", async () => {
    const root = cache();
    const results = await Promise.all(Array.from({ length: 4 }, () => mergeRunner({ repo: clone, fetch: true, cacheDir: root }).merge(pr(3), pr(4))));
    for (const m of results) expect(m).toEqual({ result: "clean" });
  });

  test("a relative origin URL is resolved against the clone", async () => {
    const parent = mkdtempSync(join(tmpdir(), "footprint-mt-rel-"));
    git(parent, "clone", "-q", "--mirror", `file://${origin}`, "origin.git");
    git(parent, "clone", "-q", "--no-local", "origin.git", "clone");
    const rel = join(parent, "clone");
    git(rel, "remote", "set-url", "origin", "../origin.git");
    const r = mergeRunner({ repo: rel, fetch: true, cacheDir: cache() });
    expect(await r.merge(pr(3), pr(4))).toEqual({ result: "clean" });
  });

  test("a scratch repository whose clone is gone is removed; one whose clone exists is kept", async () => {
    const root = cache();
    const gone = mkdtempSync(join(tmpdir(), "footprint-mt-gone-"));
    git(gone, "clone", "-q", `file://${origin}`, ".");
    const old = mergeRunner({ repo: gone, fetch: true, cacheDir: root });
    expect((await old.merge(pr(3), pr(4))).result).toBe("clean");
    const kept = mergeRunner({ repo: clone, fetch: true, cacheDir: root });
    expect((await kept.merge(pr(3), pr(4))).result).toBe("clean");
    Bun.spawnSync(["rm", "-rf", gone]);




    // The next prepared runner under this root sweeps.
    const sweeper = mergeRunner({ repo: clone, fetch: true, cacheDir: root });
    await sweeper.merge(pr(1), pr(2));
    expect(existsSync(old.scratchDir)).toBe(false);
    expect(existsSync(kept.scratchDir)).toBe(true);
  });

  // Review of #98, round 2 (blind pass at 2b4f5fbc).
  const partialClone = () => {
    const dir = mkdtempSync(join(tmpdir(), "footprint-mt-partial-"));
    git(origin, "config", "uploadpack.allowFilter", "true");
    git(dir, "clone", "-q", "--filter=blob:none", `file://${origin}`, ".");
    return dir;
  };
  const packs = (dir: string) => readdirSync(join(dir, ".git", "objects", "pack")).sort().join(",");

  for (const fetch of [true, false]) {
    test(`a partial clone is a stated limitation and is never written (fetch ${fetch})`, async () => {
      const dir = partialClone();
      const before = packs(dir);
      const refsBefore = git(dir, "for-each-ref");
      const r = mergeRunner({ repo: dir, fetch, cacheDir: cache() });
      for (let i = 0; i < 2; i += 1) {
        expect(await r.merge(pr(3), pr(4))).toMatchObject({ result: "unavailable", code: "git.partial_clone" });
      }
      expect(packs(dir)).toBe(before);
      expect(git(dir, "for-each-ref")).toBe(refsBefore);
    });
  }

  test("a scratch repository removed during a run is reported as that, never as git missing", async () => {
    const r = run();
    expect((await r.merge(pr(3), pr(4))).result).toBe("clean");
    rmSync(r.scratchDir, { recursive: true, force: true });
    const m = await r.merge(pr(1), pr(2));
    expect(m).toMatchObject({ result: "unavailable", code: "merge.scratch_failed" });
    expect(JSON.stringify(m)).not.toMatch(/ENOENT|could not start/);
  });

  test("fetchConfig reads settings from included files too", () => {
    const cfg = mkdtempSync(join(tmpdir(), "footprint-mt-inc-"));
    git(cfg, "init", "-q");
    const extra = join(cfg, "creds.config");
    writeFileSync(extra, "[http \"https://github.com/\"]\n\textraheader = AUTHORIZATION: basic xyz\n");
    // gitdir: matches the real path (macOS's /var is a symlink to /private/var).
    git(cfg, "config", `includeIf.gitdir:${realpathSync(join(cfg, ".git"))}.path`, extra);
    expect(Object.values(fetchConfigEnv(cfg, {}))).toContain("AUTHORIZATION: basic xyz");
  });

  test("with --no-fetch the suggested command names the repository gh lists", async () => {
    const bare = mkdtempSync(join(tmpdir(), "footprint-mt-nofetch-src-"));
    git(bare, "clone", "-q", `file://${origin}`, ".");
    const m = await mergeRunner({ repo: bare, fetch: false, cacheDir: cache(), fetchFrom: "https://example.invalid/upstream/repo" }).merge(pr(1), pr(2));
    expect(m.result === "unavailable" && m.reason).toContain("git fetch https://example.invalid/upstream/repo pull/1/head");
  });

  test("fetched counts fetches that finished, not attempts", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-failfetch-"));
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "fetch" ] && { echo "fatal: couldn't find remote ref" >&2; exit 128; }; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const r = mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache() });
    expect(await r.merge(pr(1), pr(2))).toMatchObject({ result: "unavailable", code: "git.fetch_failed" });
    expect(r.analysis().fetched).toBe(0);
  });

  test("a stale half-made scratch directory is swept; a fresh one is left alone", async () => {
    const root = cache();
    mkdirSync(join(root, "scratch"), { recursive: true });
    const stale = join(root, "scratch", ".new-0123456789abcdef-1-abc");
    const fresh = join(root, "scratch", ".new-0123456789abcdef-2-def");
    mkdirSync(stale); mkdirSync(fresh);
    const old = new Date(Date.now() - 2 * 60 * 60 * 1000);
    utimesSync(stale, old, old);
    await mergeRunner({ repo: clone, fetch: true, cacheDir: root }).merge(pr(3), pr(4));
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(fresh)).toBe(true);
  });

  // Bot review of #98 (Codex and CodeRabbit at 2b4f5fbc / 77351d90).
  test("a pull request whose head moved between gh's listings is never merged at the stale head", () => {
    expect(pullSide({ number: 7, headCommit: head[3]!, headMoved: true })).toMatchObject({ result: "unavailable", code: "git.head_moved" });
    expect(pullSide({ number: 7 })).toMatchObject({ result: "unavailable", code: "git.head_missing" });
    expect(pullSide({ number: 7, headCommit: head[3]! })).toEqual({ commit: head[3]!, pr: 7 });
  });

  test("a conflict git names no file for (a directory-rename split) is conflicted, with an empty path list", async () => {
    const o = mkdtempSync(join(tmpdir(), "footprint-mt-dirsplit-o-"));
    const w = mkdtempSync(join(tmpdir(), "footprint-mt-dirsplit-w-"));
    git(o, "init", "-q", "--bare", "-b", "main");
    git(w, "init", "-q", "-b", "main");
    mkdirSync(join(w, "src"));
    for (const f of ["a", "b", "c", "d"]) writeFileSync(join(w, "src", f), `${f}\n`);
    git(w, "add", "-A"); git(w, "commit", "-q", "-m", "base"); git(w, "push", "-q", o, "main");
    git(w, "checkout", "-q", "-b", "split");
    mkdirSync(join(w, "one")); mkdirSync(join(w, "two"));
    git(w, "mv", "src/a", "one/a"); git(w, "mv", "src/b", "one/b"); git(w, "mv", "src/c", "two/c"); git(w, "mv", "src/d", "two/d");
    git(w, "commit", "-q", "-m", "split");
    const s = git(w, "rev-parse", "HEAD");
    git(w, "checkout", "-q", "-b", "add", "main");
    writeFileSync(join(w, "src", "e"), "e\n");
    git(w, "add", "-A"); git(w, "commit", "-q", "-m", "add");
    const e = git(w, "rev-parse", "HEAD");
    git(w, "push", "-q", o, `${s}:refs/pull/1/head`, `${e}:refs/pull/2/head`);
    const c = mkdtempSync(join(tmpdir(), "footprint-mt-dirsplit-c-"));
    git(c, "clone", "-q", `file://${o}`, ".");
    const m = await mergeRunner({ repo: c, fetch: true, cacheDir: cache() }).merge({ commit: s, pr: 1 }, { commit: e, pr: 2 });
    expect(m.result).toBe("conflicted");
    expect(m.result === "conflicted" && m.paths).toEqual([]);
  });

  test("a merge-base that fails on a missing object is not 'no common commit'", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-mbfail-"));
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "merge-base" ] && { echo "error: Could not read 0123" >&2; exit 1; }; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const m = await mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache() }).merge(pr(3), pr(4));
    expect(m).toMatchObject({ result: "unavailable", code: "git.merge_tree_failed" });
    expect(JSON.stringify(m)).not.toContain("no common commit");
    expect(JSON.stringify(m)).toContain("Could not read");
  });

  test("a credential in a fetch URL never reaches a reason", async () => {
    expect(redactUrl("https://x-access-token:s3cret@github.com/o/r.git")).toBe("https://***@github.com/o/r.git");
    expect(redactUrl("git@github.com:o/r.git")).toBe("git@github.com:o/r.git");
    const bare = mkdtempSync(join(tmpdir(), "footprint-mt-secret-"));
    git(bare, "clone", "-q", `file://${origin}`, ".");
    for (const fetch of [true, false]) {
      const m = await mergeRunner({ repo: bare, fetch, cacheDir: cache(), fetchFrom: "https://x-access-token:s3cret@example.invalid/o/r.git", fetchTimeoutMs: 3_000 }).merge(pr(1), pr(2));
      expect(m.result).toBe("unavailable");
      expect(JSON.stringify(m)).not.toContain("s3cret");
    }
  });

  test("any true spelling of remote.<name>.promisor marks a partial clone", () => {
    const dir = mkdtempSync(join(tmpdir(), "footprint-mt-promisor-"));
    git(dir, "init", "-q");
    expect(isPartialClone(dir, ENV)).toBe(false);
    for (const v of ["yes", "on", "1", "TRUE"]) {
      git(dir, "config", "remote.origin.promisor", v);
      expect(isPartialClone(dir, ENV)).toBe(true);
    }
    git(dir, "config", "remote.origin.promisor", "false");
    expect(isPartialClone(dir, ENV)).toBe(false);
  });

  test("the partial-clone remedy is a full clone, not a refetch that keeps the filter", async () => {
    const m = await mergeRunner({ repo: partialClone(), fetch: false, cacheDir: cache() }).merge(pr(3), pr(4));
    expect(JSON.stringify(m)).toContain("full clone");
    expect(JSON.stringify(m)).not.toContain("--refetch");
  });

  // Review of #98, round 3 (blind pass at 77351d90).
  test("the clone's credentials reach the fetch through its environment, never its argv", async () => {
    const tok = mkdtempSync(join(tmpdir(), "footprint-mt-token-"));
    git(tok, "clone", "-q", `file://${origin}`, ".");
    git(tok, "config", "http.https://example.invalid/.extraheader", "AUTHORIZATION: basic c2VjcmV0");
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-argv-"));
    const log = join(bin, "argv.log");
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${log}"\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    expect(await mergeRunner({ repo: tok, fetch: true, git: join(bin, "git"), cacheDir: cache() }).merge(pr(3), pr(4))).toEqual({ result: "clean" });
    const argv = readFileSync(log, "utf8");
    expect(argv).toContain("fetch");
    expect(argv).not.toContain("c2VjcmV0");
  });

  test("a git call that fails during the presence check is reported with git's message, never as a moved or missing head", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-killed-"));
    const real = Bun.which("git")!;
    // cat-file dies of a signal: footprint cannot tell whether the commit is there.
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "cat-file" ] && kill -KILL $$; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const m = await mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache() }).merge(pr(3), pr(4));
    expect(m.result).toBe("unavailable");
    expect(m).not.toMatchObject({ code: "git.head_moved" });
    expect(m).not.toMatchObject({ code: "git.head_missing" });
    expect(JSON.stringify(m)).toContain("SIGKILL");
  });

  test("a relative XDG_CACHE_HOME is ignored, as the XDG spec says", () => {
    expect(defaultCacheDir({ XDG_CACHE_HOME: "relative/cache", HOME: "/home/u" })).toBe(join(homedir(), ".cache", "footprint"));
    expect(defaultCacheDir({ XDG_CACHE_HOME: "/abs/cache" })).toBe("/abs/cache/footprint");
  });

  test("fetchSourceFor does not pick a same-named repository on another host", () => {
    expect(fetchSourceFor([{ name: "mirror", url: "https://gitlab.example/flyingrobots/footprint.git" }], "flyingrobots/footprint", "https://github.com/flyingrobots/footprint")).toBe("https://github.com/flyingrobots/footprint");
  });
});
