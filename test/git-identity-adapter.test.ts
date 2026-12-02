import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitIdentity } from "../src/adapters/git/identity.ts";
import { memoryGitIdentity } from "./fakes/git-identity.ts";

setDefaultTimeout(0);

const scratch = mkdtempSync(join(tmpdir(), "footprint-git-identity-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fixture() {
  const dir = mkdtempSync(join(scratch, "repo-"));
  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(["git", ...args], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (!result.success) throw Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  };
  git("init", "-q", "-b", "current");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-q", "--allow-empty", "-m", "base");
  return { dir, git, port: gitIdentity(dir) };
}

test("the Git identity adapter and fake agree on local, tracking, raw and missing refs", async () => {
  const { git, port: adapter } = fixture();
  const commit = git("rev-parse", "HEAD");
  const local = { kind: "local", ref: "refs/heads/current", branch: "current" } as const;
  const tracking = { kind: "tracking", ref: "refs/remotes/upstream/current" } as const;
  const tag = { kind: "other", ref: "refs/tags/release" } as const;
  const configured = { kind: "configured", remote: "upstream", upstreamBranch: "published" } as const;
  const remote = { name: "upstream", url: "https://github.com/upstream/project" };
  const origin = { name: "origin", url: remote.url };
  const mirror = { name: "mirror\u00a0team", url: "https://github.com/mirror/project" };
  git("remote", "add", remote.name, remote.url);
  git("remote", "add", origin.name, origin.url);
  git("remote", "add", mirror.name, mirror.url);
  const lineSeparatorRemote = { name: "mirror\u2028team", url: "https://github.com/mirror/line" };
  const paragraphSeparatorRemote = { name: "mirror\u2029team", url: "https://github.com/mirror/paragraph" };
  git("remote", "add", lineSeparatorRemote.name, lineSeparatorRemote.url);
  git("remote", "add", paragraphSeparatorRemote.name, paragraphSeparatorRemote.url);
  const remotes = [mirror, lineSeparatorRemote, paragraphSeparatorRemote, origin, remote];
  git("remote", "set-url", "--push", remote.name, "https://github.com/fork/project");
  git("update-ref", tracking.ref, commit);
  git("tag", "release");
  git("branch", "constructor");
  git("config", "branch.current.remote", configured.remote);
  git("config", "branch.current.merge", `refs/heads/${configured.upstreamBranch}`);

  const refs = { HEAD: local, current: local, [local.ref]: local, "upstream/current": tracking, [tracking.ref]: tracking, release: tag };
  const ports = [
    adapter,
    memoryGitIdentity({
      refs,
      commits: { ...Object.fromEntries(Object.keys(refs).map((ref) => [ref, commit])), [commit]: commit, constructor: commit },
      tracking: { current: configured, multiple: { kind: "unavailable" }, invalid: { kind: "unavailable" } },
      trackingBranches: { [tracking.ref]: { kind: "mapped", remote: "upstream", branch: "current" } },
      remotes,
    }),
  ];
  git("config", "--add", "branch.multiple.remote", "upstream");
  git("config", "--add", "branch.multiple.merge", "refs/heads/first");
  git("config", "--add", "branch.multiple.merge", "refs/heads/second");

  git("config", "branch.invalid.remote", "upstream");
  git("config", "branch.invalid.merge", "refs/heads/has space");

  for (const port of ports) {
    for (const [revision, ref] of Object.entries(refs)) {
      expect(await port.symbolicRef(revision)).toEqual(ref);
      expect(await port.resolve(revision)).toBe(commit);
    }
    expect(await port.symbolicRef(commit)).toBeNull();
    expect(await port.resolve(commit)).toBe(commit);
    expect(await port.resolve("missing")).toBeNull();
    expect(await port.symbolicRef("toString")).toBeNull();
    expect(await port.resolve("toString")).toBeNull();
    expect(await port.resolve("constructor")).toBe(commit);
    expect(await port.branchTracking("current")).toEqual(configured);
    expect(await port.branchTracking("constructor")).toEqual({ kind: "unconfigured" });
    expect(await port.branchTracking("multiple")).toEqual({ kind: "unavailable" });
    expect(await port.branchTracking("invalid")).toEqual({ kind: "unavailable" });
    expect(await port.trackingBranch(tracking.ref)).toEqual({ kind: "mapped", remote: "upstream", branch: "current" });
    expect(await port.trackingBranch("refs/remotes/other/missing")).toEqual({ kind: "unmapped" });
    expect(await port.trackingBranch(local.ref)).toEqual({ kind: "unmapped" });
    expect(await port.remotes()).toEqual(remotes);
  }
});

test("a tracking ref maps back through the configured fetch refspec", async () => {
  const upstream = fixture();
  upstream.git("branch", "release");
  upstream.git("branch", "private/a");
  const { git, port } = fixture();
  git("remote", "add", "upstream", upstream.dir);
  git("config", "--replace-all", "remote.upstream.fetch", "+refs/heads/*:refs/review/upstream/*");
  git("config", "--add", "remote.upstream.fetch", "+refs/heads/release:remotes/cache/stable");
  git("config", "--add", "remote.upstream.fetch", "+refs/heads/release:cached");
  git("config", "--add", "remote.upstream.fetch", "^refs/heads/private/*");
  git("fetch", "--quiet", "--no-tags", "upstream");
  const custom = "refs/review/upstream/current";
  const stable = "refs/remotes/cache/stable";
  expect(await port.symbolicRef(custom)).toEqual({ kind: "other", ref: custom });
  expect(await port.resolve(custom)).toBe(upstream.git("rev-parse", "current"));
  expect(await port.resolve(stable)).toBe(upstream.git("rev-parse", "release"));
  expect(await port.resolve("refs/heads/cached")).toBe(upstream.git("rev-parse", "release"));
  expect(await port.trackingBranch("refs/heads/cached")).toEqual({ kind: "mapped", remote: "upstream", branch: "release" });
  expect(await port.trackingBranch(custom)).toEqual({ kind: "mapped", remote: "upstream", branch: "current" });
  expect(await port.trackingBranch(stable)).toEqual({ kind: "mapped", remote: "upstream", branch: "release" });
  expect(await port.trackingBranch("refs/review/upstream/private/a")).toEqual({ kind: "unmapped" });
  expect(await port.trackingBranch("refs/remotes/upstream/current")).toEqual({ kind: "unmapped" });
  git("config", "--add", "remote.upstream.fetch", "+refs/tags/*:refs/remotes/tags/*");
  expect(await port.trackingBranch("refs/remotes/tags/release")).toEqual({ kind: "unconfirmed" });

  git("config", "--add", "remote.origin.fetch", "+refs/heads/unrelated:refs/remotes/cache/stable");
  expect(await port.trackingBranch(stable)).toEqual({ kind: "unconfirmed" });
});
