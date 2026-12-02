import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergedHistoryGit } from "../src/adapters/git/merged-history.ts";
import { ISOLATED_GIT_ENV } from "./history.ts";

setDefaultTimeout(0);

const scratch = mkdtempSync(join(tmpdir(), "footprint-merged-history-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

test("target history includes gitlinks under a local ignoreSubmodules setting", async () => {
  function git(...args: string[]): string {
    const result = Bun.spawnSync([
      "git", "-C", scratch, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
      "-c", "commit.gpgsign=false", ...args,
    ], { env: ISOLATED_GIT_ENV });
    if (!result.success) throw Error(result.stderr.toString());
    return result.stdout.toString().trim();
  }

  const path = "vendor/module";
  git("init", "-qb", "main");
  git("update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},${path}`);
  git("commit", "-qm", "initial gitlink");
  const base = git("rev-parse", "HEAD");
  git("update-index", "--cacheinfo", `160000,${"2".repeat(40)},${path}`);
  git("commit", "-qm", "update gitlink");
  const head = git("rev-parse", "HEAD");
  git("config", "diff.ignoreSubmodules", "all");

  expect(await mergedHistoryGit(scratch).history(base, head, [path])).toEqual({
    entries: [{ commit: head, sharedFiles: [path] }],
    scanLimited: false,
  });
});
