// git merge-tree on overlap edges (flyingrobots/footprint#80). The fixture is real git: a bare
// "origin" holding pull request heads as refs/pull/<n>/head, as GitHub does, and a clone that, like
// any plain clone, does not have them (cloned over file://, so git copies only the objects the
// cloned refs reach, as a network clone does; a plain path clone hard-links the whole store). The oracle for clean and conflicted is git itself on a
// throwaway merge: the fixture's branches are built to conflict, or not, on purpose.
import { beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchConfig, fetchSourceFor, mergeRunner, ownedScratch, SCRATCH_MARKER, type Side } from "../src/mergetree.ts";

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_DATE: "2026-01-01T00:00:00Z", GIT_COMMITTER_DATE: "2026-01-01T00:00:00Z" };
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

describe("git merge-tree on two pull request heads (flyingrobots/footprint#80)", () => {
  test("the fixture's clone lacks the pull request heads, as a plain clone does", () => {
    const r = Bun.spawnSync(["git", "cat-file", "-e", `${head[1]}^{commit}`], { cwd: clone, env: ENV });
    expect(r.exitCode).not.toBe(0);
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
    const args = fetchConfig(cfg, process.env);
    expect(args).toContain("http.https://github.com/.extraheader=AUTHORIZATION: basic abc");
    expect(args).toContain("credential.helper=store");
    expect(args).toContain("url.git@github.com:.insteadof=gh:");
    expect(args.join(" ")).not.toContain("hooksPath");
  });

  test("after a fetch times out, the rest are not attempted this run", async () => {
    const bin = mkdtempSync(join(tmpdir(), "footprint-mt-slowfetch-"));
    const real = Bun.which("git")!;
    writeFileSync(join(bin, "git"), `#!/bin/sh\nfor a in "$@"; do [ "$a" = "fetch" ] && exec sleep 5; done\nexec "${real}" "$@"\n`);
    chmodSync(join(bin, "git"), 0o755);
    const r = mergeRunner({ repo: clone, fetch: true, git: join(bin, "git"), cacheDir: cache(), fetchTimeoutMs: 300 });
    const started = Date.now();
    expect(await r.merge(pr(1), pr(2))).toMatchObject({ result: "unavailable", code: "git.timeout" });
    expect(await r.merge(pr(3), pr(4))).toMatchObject({ result: "unavailable", code: "git.fetch_failed", reason: expect.stringContaining("not attempted") });
    expect(Date.now() - started).toBeLessThan(3_000);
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
    expect(fetchConfig(cfg, process.env)).toContain("http.https://github.com/.extraheader=AUTHORIZATION: basic xyz");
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
});
