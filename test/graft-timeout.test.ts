// A graft call that never answers is stopped at a deadline, and the section says why
// (flyingrobots/footprint#100). The stand-in graft is a shell script: one sleeps, one exits at once
// while a background grandchild keeps its stdout open, which is what defeats a wait on exit alone.
import { gitReadQueries } from "../src/adapters/git/reads.ts";
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuralReview } from "../src/graft.ts";
import { graftCli } from "../src/adapters/graft.ts";
import { exportSurface } from "../src/exports.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const repo = join(import.meta.dir, "..");
function standIn(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "footprint-graft-stall-"));
  const path = join(dir, "graft");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
// No clock decides these tests (test/no-deadline.test.ts). Each stand-in never answers on its own: if the
// deadline did not stop it, the test would hang until CI's job timeout, not pass. Nothing is left
// sleeping, because the deadline kills graft's whole process group.
const NEVER = "sleep 100000";
const STALLS = { sleeps: standIn(`exec ${NEVER}`), "leaves a grandchild holding the pipe": standIn(`(${NEVER}) &\nexit 0`) };

describe("graft calls run under a deadline (flyingrobots/footprint#100)", () => {
  for (const [how, graft] of Object.entries(STALLS)) {
    test(`struct review: a graft that ${how} is stopped, and the reason says so`, async () => {
      const r = await structuralReview(graftCli(graft, repo, { timeoutMs: 300 }), "HEAD~1", "HEAD");
      expect(r).toMatchObject({ failed: expect.stringContaining("did not answer within 300 ms") });
    });

    test(`struct exports: a graft that ${how} is stopped, and the section is unavailable with the reason`, async () => {
      const e = await exportSurface(graftCli(graft, repo, { timeoutMs: 300 }), gitReadQueries(repo), "HEAD~1...HEAD");
      expect(e).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("did not answer within 300 ms") } });
    });
  }

  // A crash is not a timeout: a graft killed by a signal before the deadline says which signal,
  // never a duration that did not happen (AGENTS.md: never report a figure that was not computed).
  // An hour: the crash comes first however slowly the stand-in starts.
  const CRASH_DEADLINE_MS = 3_600_000;
  test("a graft killed by a signal before the deadline is reported as killed, not as timed out", async () => {
    const crashes = standIn("kill -SEGV $$");
    const r = await structuralReview(graftCli(crashes, repo, { timeoutMs: CRASH_DEADLINE_MS }), "HEAD~1", "HEAD");
    expect(r).toMatchObject({ failed: expect.stringContaining("was killed by SIGSEGV") });
    expect(JSON.stringify(r)).not.toContain("did not answer");
    const e = await exportSurface(graftCli(crashes, repo, { timeoutMs: CRASH_DEADLINE_MS }), gitReadQueries(repo), "HEAD~1...HEAD");
    expect(e).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("SIGSEGV") } });
  });

  // The deadline stops graft's descendants too, not only graft (killGroup): the grandchild here
  // outlives the whole test unless the process group is killed.
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const [call, run] of [
    ["struct review", (g: string) => structuralReview(graftCli(g, repo, { timeoutMs: 300 }), "HEAD~1", "HEAD")],
    ["struct exports", (g: string) => exportSurface(graftCli(g, repo, { timeoutMs: 300 }), gitReadQueries(repo), "HEAD~1...HEAD")],
  ] as const) {
    test(`${call}: past the deadline the grandchild holding the pipe is stopped too`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "footprint-graft-pid-"));
      const pidFile = join(dir, "pid");
      const graft = standIn(`${NEVER} &\necho $! > ${pidFile}\nwait`);
      let pid = 0;
      try {
        await run(graft);
        // A deadline that fired before the stand-in started its grandchild left none to stop.
        if (!existsSync(pidFile)) return;
        pid = Number(readFileSync(pidFile, "utf8").trim());
        expect(pid).toBeGreaterThan(0);
        // The kill is sent; wait for the kernel to finish it. A grandchild never stopped keeps
        // this loop waiting, and the job's timeout reports it, rather than a clock guessing.
        while (alive(pid)) await Bun.sleep(50);
      } finally {
        if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
      }
    });
  }
});
