// The fixed git history the CLI tests run against (flyingrobots/footprint#70), in place of this
// repository's own. `scripts/make-history-fixture.ts` builds `test/fixtures/history.bundle`; its
// header lists the tagged commits. A test names the range it means by tag (`signature~1..signature`),
// so what it covers no longer depends on what this repository's last commit happened to touch.
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripGitRepositoryLocation } from "../src/git-environment.ts";

export const HISTORY_BUNDLE = join(import.meta.dir, "fixtures/history.bundle");

/** Every tag the bundle carries, oldest first. The last one is the clone's HEAD: a README-only commit. */
export const HISTORY_TAGS = ["base", "signature", "tests", "rename", "wide", "docs"] as const;

/** git with no user or system configuration, so the clone is the same on every machine. */
export const ISOLATED_GIT_ENV = { ...stripGitRepositoryLocation(process.env), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

let clone: string | undefined;

/**
 * A working clone of the bundle, made once per test process and shared by every file that asks:
 * the tests only read it. The CLI writes its receipts under `.parley/` inside it, untracked.
 */
export function historyClone(): string {
  if (clone !== undefined) return clone;
  clone = cloneHistoryTo(join(mkdtempSync(join(tmpdir(), "footprint-history-")), "repo"));
  return clone;
}

/** A private fixture checkout for tests that change repository state. */
export function cloneHistoryTo(dir: string): string {
  execFileSync("git", ["clone", "-q", HISTORY_BUNDLE, dir], { env: ISOLATED_GIT_ENV, stdio: ["ignore", "ignore", "pipe"] });
  return dir;
}
