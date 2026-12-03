import { describe, expect, setDefaultTimeout, test } from "bun:test";
import type { TestContext, TestJobAttempt, TestOutcome, TestPort, TestRequest, TestSide } from "../src/ports/tests.ts";
import { compareTestResults, testStatusEvidence } from "../src/test-results.ts";
import { renderTestResults } from "../src/render-test-results.ts";
import { compose } from "../src/footprint.ts";
import { compositionSections } from "../src/render.ts";
import { noMentions } from "../src/cell.ts";
import { numberCaptions, SOURCES_FRAME_BUDGET } from "../src/report-sources.ts";
import { testResultsRecord } from "../src/adapters/output.ts";

// No deadline on any test, as enforced by test/no-deadline.test.ts.
setDefaultTimeout(0);

const request: TestRequest = { repository: "owner/repo", base: "a".repeat(40), head: "b".repeat(40) };
const linux: TestContext = {
  target: "cli",
  suite: "scenario",
  shard: "1",
  options: ["--features", "runtime"],
  matrix: [{ name: "os", value: "linux" }, { name: "version", value: "1" }],
};

function result(outcomes: readonly TestOutcome[], context = linux, attempt = 1, parameters: readonly string[] = ["empty"]): TestJobAttempt {
  return { attempt, job: `job-${attempt}`, context, result: { state: "results", cases: [{ name: "accepts schema", parameters, outcomes }] } };
}

function observed(checkedOutCommit: string, jobs: readonly TestJobAttempt[], run = "42"): TestSide {
  return { state: "observed", revision: { repository: request.repository, checkedOutCommit, run, source: "https://example.test/42", jobs } };
}

function compare(base: TestSide, head: TestSide) {
  const provider: TestPort = {
    read: async (input) => {
      expect(input).toEqual(request);
      return { base, head };
    },
  };
  return compareTestResults(provider, request);
}

describe("CI test result comparison", () => {
  test("reports observed results for matching reviewed commits", async () => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"])]));
    expect(comparison).toMatchObject({
      comparisons: [{ outcome: "passed-to-failed", name: "accepts schema", parameters: ["empty"], base: [{ outcome: "passed" }], head: [{ outcome: "failed" }] }],
    });
  });

  test("retains a synthetic revision under its actual checked-out commit", async () => {
    const synthetic = "c".repeat(40);
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(synthetic, [result(["failed"])]));
    expect(comparison).toMatchObject({
      comparisons: [{ outcome: "unpaired", base: [{ outcome: "passed" }], head: [] }],
      evidence: { head: { state: "observed", revision: { checkedOutCommit: synthetic } } },
      limitations: [{ side: "head", reason: "revision-mismatch", checkedOutCommit: synthetic, expectedCommit: request.head }],
    });
  });

  test("keeps synthetic checkout jobs and retries in the wire evidence", async () => {
    const synthetic = "c".repeat(40);
    const absent = { ...result(["passed"], { ...linux, shard: "2" }), result: { state: "absent-shard" } } as const;
    const comparison = await compare(
      observed(request.base, [result(["passed"])]),
      observed(synthetic, [result(["failed", "passed"]), absent]),
    );
    expect(testResultsRecord("base..head", comparison)).toMatchObject({
      sources: { head: {
        checked_out_commit: synthetic,
        jobs: [
          { result: { cases: [{ outcomes: ["failed", "passed"] }] } },
          { context: { shard: "2" }, result: { state: "absent-shard" } },
        ],
      } },
      comparisons: [{ outcome: "unpaired", head: [] }],
    });
  });

  test.each([
    ["target", { ...linux, target: "server" }, ["empty"]],
    ["suite", { ...linux, suite: "integration" }, ["empty"]],
    ["options", { ...linux, options: ["--features", "storage"] }, ["empty"]],
    ["matrix", { ...linux, matrix: [{ name: "os", value: "macos" }, { name: "version", value: "1" }] }, ["empty"]],
    ["parameterized case", linux, ["unicode"]],
  ] as const)("does not pair identical test names with different %s", async (_field, context, parameters) => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"], context, 1, parameters)]));
    expect(comparison).toMatchObject({
      comparisons: [expect.objectContaining({ outcome: "unpaired" }), expect.objectContaining({ outcome: "unpaired" })],
    });
  });

  test("matches matrix dimensions by name regardless of order", async () => {
    const reordered = { ...linux, matrix: [...linux.matrix].reverse() };
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"], reordered)]));
    expect(comparison).toMatchObject({ comparisons: [{ outcome: "passed-to-failed" }] });
  });

  test.each(["missing-artifact", "cancelled", "setup-failed", "absent-shard", "unreadable"] as const)(
    "preserves completed evidence beside a %s job",
    async (state) => {
      const absent: TestJobAttempt = { attempt: 1, job: "other-job", context: { ...linux, shard: "2" }, result: { state } };
      const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"]), absent]));
      expect(comparison).toMatchObject({
        comparisons: [{ outcome: "passed-to-failed" }],
        limitations: [{ side: "head", reason: state, context: { shard: "2" } }],
      });
    },
  );

  test("uses the latest CI attempt and retains a prior failing outcome", async () => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["passed"], linux, 2), result(["failed"])]));
    expect(comparison).toMatchObject({
      comparisons: [{ outcome: "unchanged", head: [{ attempt: 1, outcome: "failed" }, { attempt: 2, outcome: "passed" }] }],
    });
  });

  test("does not fall back when the latest attempt for the same shard is unreadable", async () => {
    const unreadable: TestJobAttempt = { attempt: 2, job: "job-2", context: linux, result: { state: "unreadable" } };
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"]), unreadable]));
    expect(comparison).toMatchObject({
      comparisons: [{ outcome: "unpaired", head: [{ attempt: 1, outcome: "failed" }] }],
      limitations: [{ side: "head", reason: "unreadable", attempt: 2 }],
    });
  });

  test("uses the final test invocation of the selected attempt", async () => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed", "passed"])]));
    expect(comparison).toMatchObject({ comparisons: [{ outcome: "unchanged", head: [{ invocation: 1, outcome: "failed" }, { invocation: 2, outcome: "passed" }] }] });
  });

  test("keeps skipped tests separate from completed failure", async () => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["skipped"])]));
    expect(comparison).toMatchObject({ comparisons: [{ outcome: "unpaired", head: [{ outcome: "skipped" }] }] });
  });

  test("an oversized CI row does not hide a later measured failure", async () => {
    const both = (outcome: TestOutcome): TestJobAttempt => ({
      ...result([outcome]),
      result: { state: "results", cases: [
        { name: "long".repeat(3000), parameters: [], outcomes: [outcome] },
        { name: "short failure", parameters: [], outcomes: [outcome] },
      ] },
    });
    const comparison = await compare(observed(request.base, [both("passed")]), observed(request.head, [both("failed")]));
    const opening = compositionSections(
      compose([]), [], "base..head", null, 2_000,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, testStatusEvidence(comparison),
    ).opening;
    expect(opening).toContain("💔 Breaks tests");
    expect(opening).toContain("short failure");
    const markdown = renderTestResults(comparison, 2_000);
    expect(markdown).toContain("short failure");
    expect(markdown).toContain("Additional CI test evidence is available");
    expect(markdown.length).toBeLessThanOrEqual(2_000);
    expect(comparison.comparisons).toHaveLength(2);
  });

  test("a retained CI comparison table names its computation in Sources", async () => {
    const comparison = await compare(observed(request.base, [result(["passed"])]), observed(request.head, [result(["failed"])]));
    const budget = 900;
    const report = numberCaptions(renderTestResults(comparison, budget), true);
    expect(report).toContain("_Table 1. Observed CI test comparisons._");
    expect(report).toContain("| Table 1 | Observed CI test comparisons. |");
    expect(report).toContain("selected GitHub App");
    expect(report.length).toBeLessThanOrEqual(budget + SOURCES_FRAME_BUDGET);
  });

  test("CI run identifiers are measured at their posted length", async () => {
    const identifier = "@".repeat(1_800);
    const comparison = await compare(
      observed(request.base, [result(["passed"])], identifier),
      observed(request.head, [result(["failed"])], identifier),
    );
    const budget = 4_096;
    const markdown = renderTestResults(comparison, budget);
    expect(noMentions(markdown).length).toBeLessThanOrEqual(budget);
    expect(markdown).toContain("See the Footprint result for the scoped CI evidence");
  });

  test("oversized mention-bearing job limitations retain a visible omission notice", async () => {
    const context = { ...linux, target: "@".repeat(1_800) };
    const missing = { ...result(["passed"], context), result: { state: "missing-artifact" } } as const;
    const comparison = await compare(observed(request.base, [missing]), observed(request.head, []));
    const budget = 2_200;
    const markdown = renderTestResults(comparison, budget);
    expect(noMentions(markdown).length).toBeLessThanOrEqual(budget);
    expect(markdown).toContain("Additional CI test evidence is available");
  });

  test("names a failure shared by the base and head", async () => {
    const comparison = await compare(observed(request.base, [result(["failed"])]), observed(request.head, [result(["failed"])]));
    expect(comparison).toMatchObject({ comparisons: [{ outcome: "shared-failure" }] });
  });

  test("shows missing evidence without turning a recorded failure into a regression", async () => {
    const comparison = await compare({ state: "unavailable", reason: "not-found" }, observed(request.head, [result(["failed"])]));
    expect(comparison).toMatchObject({
      comparisons: [{ outcome: "unpaired" }],
      limitations: [{ side: "base", reason: "not-found" }],
    });
  });
});
