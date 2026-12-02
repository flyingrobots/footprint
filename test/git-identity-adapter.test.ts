import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { gitIdentity } from "../src/adapters/git/identity.ts";
import { memoryGitIdentity } from "./fakes/git-identity.ts";

setDefaultTimeout(0);

const dir = mkdtempSync(`${tmpdir()}/footprint-git-identity-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  if (!result.success) throw Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

test("the Git identity adapter and fake agree on local, tracking, raw and missing refs", async () => {
  git("init", "-q", "-b", "current");
  git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-q", "--allow-empty", "-m", "base");
  const commit = git("rev-parse", "HEAD");
  const local = { kind: "local", ref: "refs/heads/current", branch: "current" } as const;
  const tracking = { kind: "tracking", ref: "refs/remotes/upstream/current", tracking: "upstream/current" } as const;
  const tag = { kind: "other", ref: "refs/tags/release" } as const;
  const configured = { kind: "configured", remote: "upstream", upstreamBranch: "published" } as const;
  const remote = { name: "upstream", url: "https://github.com/upstream/project" };
  git("remote", "add", remote.name, remote.url);
  git("remote", "set-url", "--push", remote.name, "https://github.com/fork/project");
  git("update-ref", tracking.ref, commit);
  git("tag", "release");
  git("branch", "constructor");
  git("config", "branch.current.remote", configured.remote);
  git("config", "branch.current.merge", `refs/heads/${configured.upstreamBranch}`);

  const refs = { HEAD: local, current: local, [local.ref]: local, "upstream/current": tracking, [tracking.ref]: tracking, release: tag };
  const ports = [
    gitIdentity(dir),
    memoryGitIdentity({
      refs,
      commits: { ...Object.fromEntries(Object.keys(refs).map((ref) => [ref, commit])), [commit]: commit, constructor: commit },
      tracking: { current: configured },
      remotes: [remote],
    }),
  ];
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
    expect(await port.remotes()).toEqual([remote]);
  }
});
