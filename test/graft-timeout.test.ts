// A graft call that never answers is stopped at a deadline, and the section says why
// (flyingrobots/footprint#100). The stand-in graft is a shell script: one sleeps, one exits at once
// while a background grandchild keeps its stdout open, which is what defeats a wait on exit alone.
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { structuralReview } from "../src/graft.ts";
import { exportSurface } from "../src/exports.ts";

const repo = join(import.meta.dir, "..");
function standIn(body: string): string {
  const dir = mkdtempSync(join(tmpdir(), "footprint-graft-stall-"));
  const path = join(dir, "graft");
  writeFileSync(path, `#!/bin/sh\n${body}\n`);
  chmodSync(path, 0o755);
  return path;
}
// `exec` and a short grandchild, so a run leaves nothing sleeping behind it for long.
const STALLS = { sleeps: standIn("exec sleep 5"), "leaves a grandchild holding the pipe": standIn("(sleep 3) &\nexit 0") };

describe("graft calls run under a deadline (flyingrobots/footprint#100)", () => {
  for (const [how, graft] of Object.entries(STALLS)) {
    test(`struct review: a graft that ${how} is stopped, and the reason says so`, async () => {
      const started = Date.now();
      const r = await structuralReview(graft, repo, "HEAD~1", "HEAD", { timeoutMs: 300 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(r).toMatchObject({ failed: expect.stringContaining("did not answer within 300 ms") });
    });

    test(`struct exports: a graft that ${how} is stopped, and the section is unavailable with the reason`, async () => {
      const started = Date.now();
      const e = await exportSurface(graft, repo, "HEAD~1...HEAD", { timeoutMs: 300 });
      expect(Date.now() - started).toBeLessThan(5_000);
      expect(e).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("did not answer within 300 ms") } });
    });
  }

  // A crash is not a timeout: a graft killed by a signal before the deadline says which signal,
  // never a duration that did not happen (AGENTS.md: never report a figure that was not computed).
  test("a graft killed by a signal before the deadline is reported as killed, not as timed out", async () => {
    const crashes = standIn("kill -SEGV $$");
    const r = await structuralReview(crashes, repo, "HEAD~1", "HEAD", { timeoutMs: 10_000 });
    expect(r).toMatchObject({ failed: expect.stringContaining("was killed by SIGSEGV") });
    expect(JSON.stringify(r)).not.toContain("did not answer");
    const e = await exportSurface(crashes, repo, "HEAD~1...HEAD", { timeoutMs: 10_000 });
    expect(e).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("SIGSEGV") } });
  });

  // The deadline stops graft's descendants too, not only graft (killGroup): the grandchild here
  // outlives the whole test unless the process group is killed.
  const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const [call, run] of [
    ["struct review", (g: string) => structuralReview(g, repo, "HEAD~1", "HEAD", { timeoutMs: 300 })],
    ["struct exports", (g: string) => exportSurface(g, repo, "HEAD~1...HEAD", { timeoutMs: 300 })],
  ] as const) {
    test(`${call}: past the deadline the grandchild holding the pipe is stopped too`, async () => {
      const dir = mkdtempSync(join(tmpdir(), "footprint-graft-pid-"));
      const pidFile = join(dir, "pid");
      const graft = standIn(`sleep 60 &\necho $! > ${pidFile}\nwait`);
      let pid = 0;
      try {
        await run(graft);
        pid = Number(readFileSync(pidFile, "utf8").trim());
        expect(pid).toBeGreaterThan(0);
        const until = Date.now() + 2_000;
        while (alive(pid) && Date.now() < until) await Bun.sleep(50);
        expect(alive(pid)).toBe(false);
      } finally {
        if (pid > 0 && alive(pid)) process.kill(pid, "SIGKILL");
      }
    });
  }
});
