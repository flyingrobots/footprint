import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCoChanges, renderCoChanges } from "../src/cochanges.ts";
import { coChangeGit } from "../src/adapters/git/cochanges.ts";
import { ISOLATED_GIT_ENV } from "./history.ts";
import { importHistory } from "./fixtures/git-history.ts";

setDefaultTimeout(0);

const scratch = mkdtempSync(join(tmpdir(), "footprint-cochanges-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

test("counts per subject in the actual target window, excluding touched and generated partners", async () => {
  const repo = await importHistory(mkdtempSync(join(scratch, "sample-")), {}, {
    first: { files: { "input.ts": "one", "paired.ts": "one", "other.ts": "one", "Cargo.lock": "one" } },
    second: { from: "first", files: { "input.ts": "two", "paired.ts": "two", "other.ts": "two", "Cargo.lock": "two" } },
    separate: { from: "second", files: { "input.ts": "three" } },
    generated: { from: "separate", files: { "Cargo.lock": "three" } },
    broad: { from: "generated", files: {
      "input.ts": "not eligible", "paired.ts": "not eligible",
      ...Object.fromEntries(Array.from({ length: 32 }, (_, index) => [`wide-${index}.ts`, "new"])),
    } },
    peer: { files: { "only-peer.ts": "one" } },
    landed: { from: "broad", merges: ["peer"], files: { "input.ts": "not eligible either", "paired.ts": "not eligible either" } },
  });
  const result = await readCoChanges(coChangeGit(repo.dir), repo.heads.landed!, ["input.ts", "other.ts", "Cargo.lock"]);
  expect(result).toMatchObject({
    status: "available", targetCommit: repo.heads.landed,
    window: {
      firstCommit: repo.heads.landed, lastCommit: repo.main, examinedCommits: 8, eligibleCommits: 4,
      historyCapped: false, skipped: { merges: 1, broad: 1, noEligiblePaths: 2, unreadablePaths: 0 },
    },
    subjects: [
      { path: "input.ts", commits: 3, partners: [{ path: "paired.ts", commits: 2 }] },
      { path: "other.ts", commits: 2, partners: [{ path: "paired.ts", commits: 2 }] },
    ],
  });
});

test("a capped window does not count its extra commit and a subject with zero matches stays measured", async () => {
  const commits = Array.from({ length: 257 }, (_, index) => ({
    commit: index.toString(16).padStart(40, "0"), merge: false,
    paths: index < 255 ? ["unrelated.ts"] : ["input.ts", "paired.ts"],
  }));
  const result = await readCoChanges({ sample: async () => commits }, "a".repeat(40), ["input.ts", "missing.ts"]);
  expect(result).toMatchObject({
    status: "available",
    window: { examinedCommits: 256, lastCommit: commits[255]!.commit, historyCapped: true },
    subjects: [
      { path: "input.ts", commits: 1, partners: [] },
      { path: "missing.ts", commits: 0, partners: [] },
    ],
  });
});

test("accounts for measured subjects with no row after the human table reaches its limit", async () => {
  const touched = Array.from({ length: 32 }, (_, index) => `src/${"nested-".repeat(16)}/measured-${index}.ts`);
  const commit = "a".repeat(40);
  const git = { sample: async () => [{ commit, merge: false, paths: touched.slice(0, 1) }] };
  const result = await readCoChanges(git, commit, touched);
  const report = renderCoChanges(result);
  const shown = report.split("\n").filter((line) => line.startsWith("| `src/")).length;
  expect(shown).toBeGreaterThan(0);
  expect(shown).toBeLessThan(32);
  expect(result.subjects).toHaveLength(32);
  expect(report).toContain(`${32 - shown} measured path rows omitted here.`);
  expect(report).toContain("0 beyond the subject limit.");
  expect(report).toContain("0 qualifying pairs omitted here.");
  expect(renderCoChanges(await readCoChanges(git, commit, touched.slice(0, 1))))
    .toContain("0 measured path rows omitted here.");
});

test("an unresolved target leaves the observation unavailable without reading history", async () => {
  const result = await readCoChanges({
    async sample() { throw new Error("There is no pinned target to read"); },
  },
    null, ["input.ts"],
  );
  expect(result).toMatchObject({ status: "unavailable", targetCommit: null, window: null, subjects: [], reason: { code: "git.cochange_target_unavailable" } });
});

test("distinguishes undecodable historical paths from commits with no eligible paths", async () => {
  const result = await readCoChanges({
    async sample() {
      return [
        { commit: "c".repeat(40), merge: false, paths: null },
        { commit: "d".repeat(40), merge: false, paths: ["vendor/output.js"] },
      ];
    },
  },
    "c".repeat(40), ["input.ts"],
  );
  expect(result).toMatchObject({
    status: "partial",
    window: { examinedCommits: 2, eligibleCommits: 0, skipped: { noEligiblePaths: 1, unreadablePaths: 1 } },
    subjects: [{ path: "input.ts", commits: 0, partners: [] }],
  });
  expect(renderCoChanges(result)).toContain("0 qualifying pairs omitted here.");
});

test("the bounded reader preserves unusual path bytes and refuses incomplete history", async () => {
  const repo = await importHistory(mkdtempSync(join(scratch, "wire-")), {}, {
    first: { files: { "src/line\nbreak.ts": "one" } },
  });
  const git = coChangeGit(repo.dir);
  expect(await git.sample(repo.heads.first!, 2, 10_000, 5_000)).toEqual([
    { commit: repo.heads.first!, merge: false, paths: ["src/line\nbreak.ts"] },
    { commit: repo.main, merge: false, paths: [] },
  ]);
  expect(await git.sample(repo.heads.first!, 2, 1, 5_000)).toMatchObject({ code: "git.cochange_byte_limit" });
});


test("the root changes belong to the sample even if log.showRoot is disabled", async () => {
  const repo = await importHistory(mkdtempSync(join(scratch, "root-")), { "root.ts": "first" }, {});
  const configured = Bun.spawnSync(["git", "config", "log.showRoot", "false"], { cwd: repo.dir, env: ISOLATED_GIT_ENV });
  expect(configured.exitCode).toBe(0);
  expect(await coChangeGit(repo.dir).sample(repo.main, 2, 10_000, 5_000)).toEqual([
    { commit: repo.main, merge: false, paths: ["root.ts"] },
  ]);
});
