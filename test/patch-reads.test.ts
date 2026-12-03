import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitPatchReads } from "../src/adapters/git/patch-reads.ts";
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
