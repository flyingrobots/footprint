import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitPatchReads } from "../src/adapters/git/patch-reads.ts";
import { gitReadQueries } from "../src/adapters/git/reads.ts";
import { importHistory } from "./fixtures/git-history.ts";

setDefaultTimeout(0);

test("Git hashes stable commit and complete-range patches without conflating the two", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "footprint-patch-fixture-"));
  try {
    const { main, heads } = await importHistory(scratch, { "example.ts": 'value = "old"\n' }, {
      spaced: { files: { "example.ts": 'value = "a b"\n' } },
      unspaced: { files: { "example.ts": 'value = "ab"\n' } },
      reverted: { from: "spaced", files: { "example.ts": 'value = "old"\n' } },
      second: { from: "spaced", files: { "extra.ts": "true\n" } },
      grouped: { files: { "example.ts": 'value = "a b"\n', "extra.ts": "true\n" } },
    });
    const { spaced, unspaced, reverted, second, grouped } = heads;
    if (spaced === undefined || unspaced === undefined || reverted === undefined || second === undefined || grouped === undefined) {
      throw new Error("Fixture commits were not created");
    }
    const reads = gitPatchReads(scratch, 1024 * 1024);
    const spacedId = await reads.patchId(main, spaced);
    expect(spacedId).toMatch(/^[0-9a-f]{40}$/);
    expect(await reads.patchId(main, unspaced)).toBe(spacedId);
    expect(await reads.patchId(main, reverted)).toBeNull();
    const combined = await reads.patchId(main, second);
    expect(combined).toMatch(/^[0-9a-f]{40}$/);
    expect(combined).not.toBe(spacedId);
    expect(await reads.patchId(main, grouped)).toBe(combined);
    expect(await reads.commitRanges({ base: main, head: second }, 1)).toEqual({
      entries: [{ parent: spaced, commit: second }], limited: true,
    });
    expect(await reads.commitRanges({ base: main, head: second }, 3)).toEqual({
      entries: [{ parent: spaced, commit: second }, { parent: main, commit: spaced }], limited: false,
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a missing object or byte cap yields unavailable patch evidence", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "footprint-patch-limits-"));
  try {
    const { main, heads } = await importHistory(scratch, { "blob": "\0start\n" }, {
      changed: { files: { "blob": "\0replaced\n" } },
    });
    const changed = heads.changed;
    if (changed === undefined) throw new Error("Fixture commit was not created");
    expect(await gitPatchReads(scratch, 1024 * 1024).patchId(main, changed)).toMatch(/^[0-9a-f]{40}$/);
    expect(await gitPatchReads(scratch, 8).patchId(main, changed)).toMatchObject({ code: "git.patch_byte_limit" });
    expect(await gitPatchReads(scratch, 1024 * 1024).patchId(main, "f".repeat(40))).toMatchObject({ code: "git.patch_unavailable" });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("a shallow boundary preserves readable commit ranges and marks only the boundary unavailable", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "footprint-shallow-patch-"));
  const clone = join(scratch, "clone");
  try {
    const { main, heads } = await importHistory(scratch, { "text": "old\n" }, {
      boundary: { files: { "text": "new\n" } },
      newer: { from: "boundary", files: { "text": "newer\n" } },
    });
    const { boundary, newer } = heads;
    if (boundary === undefined || newer === undefined) throw new Error("Fixture commits were not created");
    const copied = Bun.spawnSync(["git", "clone", "--quiet", "--depth=2", "--branch=newer", "file://" + scratch, clone]);
    expect(copied.exitCode, copied.stderr.toString()).toBe(0);
    const reads = gitPatchReads(clone, 1024 * 1024);
    expect(await reads.patchId(boundary, newer)).toMatch(/^[0-9a-f]{40}$/);
    expect(await reads.commitRanges({ base: boundary, head: newer }, 3)).toEqual({
      entries: [{ parent: boundary, commit: newer }], limited: false,
    });
    const fetched = Bun.spawnSync(["git", "fetch", "--quiet", "--depth=1", "origin", "main"], {
      cwd: clone,
    });
    expect(fetched.exitCode, fetched.stderr.toString()).toBe(0);
    expect(await gitReadQueries(clone, { originalHistory: true }).mergeBase(main, newer)).toBeNull();
    expect(await reads.patchId(main, newer)).toMatch(/^[0-9a-f]{40}$/);
    expect(await reads.commitRanges({ base: main, head: newer }, 3)).toMatchObject({
      entries: [
        { commit: newer, parent: boundary },
        { commit: boundary, unavailable: { code: "git.patch_history_shallow" } },
      ],
      limited: false,
    });

    const fixtureGit = (args: readonly string[]) => {
      const result = Bun.spawnSync(["git", "-c", "user.name=Footprint tests", "-c", "user.email=fixture@example.test", ...args], { cwd: clone });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString().trim();
    };
    const tree = fixtureGit(["rev-parse", `${newer}^{tree}`]);
    const root = fixtureGit(["commit-tree", tree, "-m", "An independent root"]);
    const joined = fixtureGit(["commit-tree", tree, "-p", newer, "-p", root, "-m", "Join both histories"]);
    expect(await reads.patchId(null, root)).toMatch(/^[0-9a-f]{40}$/);
    expect(await reads.commitRanges({ base: boundary, head: joined }, 6)).toMatchObject({
      entries: expect.arrayContaining([{ parent: null, commit: root }]),
      limited: false,
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("local grafts do not rewrite commit patch ancestry", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "footprint-patch-graft-"));
  try {
    const { main, heads } = await importHistory(scratch, { "text": "old\n" }, {
      changed: { files: { "text": "new\n" } },
    });
    const changed = heads.changed;
    if (changed === undefined) throw new Error("Fixture commit was not created");
    writeFileSync(join(scratch, ".git", "info", "grafts"), changed + "\n");
    const revision = Bun.spawnSync(["git", "rev-list", "--parents", `${main}..${changed}`], { cwd: scratch });
    expect(revision.exitCode, revision.stderr.toString()).toBe(0);
    expect(revision.stdout.toString().trim()).toBe(changed);
    expect(await gitPatchReads(scratch, 1024 * 1024).commitRanges({ base: main, head: changed }, 3)).toEqual({
      entries: [{ commit: changed, parent: main }], limited: false,
    });
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});

test("blank context lines hash the same with either repository diff setting", async () => {
  const scratch = mkdtempSync(join(tmpdir(), "footprint-patch-blank-context-"));
  try {
    const { main, heads } = await importHistory(scratch, { "a": "old\n\nnext\n", "b": "previous\n" }, {
      changed: { files: { "a": "new\n\nnext\n", "b": "updated\n" } },
    });
    const changed = heads.changed;
    if (changed === undefined) throw new Error("Fixture commit was not created");
    const git = (value: string) => Bun.spawnSync(["git", "config", "--local", "diff.suppressBlankEmpty", value], { cwd: scratch });
    const reads = gitPatchReads(scratch, 1024 * 1024);
    expect(git("false").exitCode).toBe(0);
    const expected = await reads.patchId(main, changed);
    expect(expected).toMatch(/^[0-9a-f]{40}$/);
    expect(git("true").exitCode).toBe(0);
    expect(await reads.patchId(main, changed)).toBe(expected);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
});
