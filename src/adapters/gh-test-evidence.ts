import { z } from "zod";
import type { TestJobAttempt, TestSide } from "../ports/tests.ts";
import { FULL_COMMIT } from "../remote.ts";

const names = z.string().min(1);
const values = z.array(z.string());
const matrix = z.array(z.object({ name: names, value: z.string() })).refine(
  (entries) => new Set(entries.map(({ name }) => name)).size === entries.length,
);
const context = z.object({
  target: names,
  suite: names,
  shard: names,
  options: values,
  matrix,
});
const testCase = z.object({
  name: names,
  parameters: values,
  outcomes: z.array(z.enum(["passed", "failed", "skipped"])).min(1),
});
const cases = z.array(testCase).refine(
  (entries) => new Set(entries.map(({ name, parameters }) => JSON.stringify([name, parameters]))).size === entries.length,
);
const job = z.object({
  job: names,
  attempt: z.int().positive(),
  context,
  result: z.unknown().optional(),
});
const jobResult = z.union([
  z.object({ state: z.literal("results"), cases }),
  z.object({ state: z.enum(["missing-artifact", "cancelled", "setup-failed", "absent-shard", "unreadable"]) }),
]);
const payload = z.object({
  version: z.literal(1),
  checkedOutCommit: z.string().regex(FULL_COMMIT),
  run: names,
  jobs: z.array(z.unknown()).min(1),
});
const apiCheck = z.object({
  id: z.int().positive(),
  app: z.object({ id: z.int().positive() }).nullable(),
  head_sha: z.string().regex(FULL_COMMIT),
  status: z.string(),
  output: z.object({ summary: z.string().nullable() }),
});

export function decodeTestCheck(text: string, repository: string, id: number, app: number): TestSide {
  const unreadable = { state: "unavailable", reason: "unreadable" } as const;
  try {
    const check = apiCheck.safeParse(JSON.parse(text));
    if (!check.success || check.data.id !== id) return unreadable;
    if (check.data.app?.id !== app) return { state: "unavailable", reason: "untrusted-publisher" };
    if (check.data.status !== "completed") return { state: "unavailable", reason: "pending" };
    if (check.data.output.summary === null) return unreadable;
    const report = payload.safeParse(JSON.parse(check.data.output.summary));
    // The reviewed revision is independent of the result's stated checkout. Require the
    // check publisher to attach the evidence to that checkout before passing it to the domain.
    if (!report.success || report.data.checkedOutCommit !== check.data.head_sha) return unreadable;
    const jobs: TestJobAttempt[] = [];
    let unattributedJobs = 0;
    for (const entry of report.data.jobs) {
      const identified = job.safeParse(entry);
      if (!identified.success) {
        unattributedJobs++;
        continue;
      }
      const result = jobResult.safeParse(identified.data.result);
      jobs.push({ ...identified.data, result: result.success ? result.data : { state: "unreadable" } });
    }
    return {
      state: "observed",
      revision: {
        repository,
        checkedOutCommit: check.data.head_sha,
        run: report.data.run,
        jobs,
        ...(unattributedJobs === 0 ? {} : { unattributedJobs }),
        source: `https://github.com/${repository}/runs/${id}`,
      },
    };
  } catch {
    return unreadable;
  }
}
