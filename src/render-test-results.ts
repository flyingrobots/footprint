import { cellText, codeSpan, noMentions } from "./cell.ts";
import { caption } from "./report-sources.ts";
import type { TestSide } from "./ports/tests.ts";
import { visibleCheckout, type ComparisonOutcome, type TestComparison, type TestComparisonResult, type TestLimitation } from "./test-results.ts";

const comparisonLabel: Record<ComparisonOutcome, string> = {
  "passed-to-failed": "Passed at base, failed at head",
  "failed-to-passed": "Failed at base, passed at head",
  "shared-failure": "Failed at base and head",
  unchanged: "Passed at base and head",
  unpaired: "No comparable result",
};

const issueLabel: Record<TestLimitation["reason"], string> = {
  "no-provider": "CI evidence provider unavailable",
  "not-found": "check absent or inaccessible",
  "provider-error": "GitHub could not provide the check",
  unreadable: "result evidence unreadable",
  "untrusted-publisher": "check publisher differs from the selected GitHub App",
  pending: "check still pending",
  "budget-exhausted": "remote read allowance exhausted",
  "rate-limited": "GitHub rate-limited the read",
  "unresolved-comparison": "comparison revisions could not be pinned",
  "revision-mismatch": "checked-out commit differs from the evaluated commit",
  "repository-mismatch": "repository differs from the evaluated repository",
  "missing-artifact": "result artifact missing",
  cancelled: "CI job cancelled",
  "setup-failed": "CI job setup failed",
  "absent-shard": "test shard absent",
  "unattributed-jobs": "job identity or test context unreadable",
  "ambiguous-job-attempt": "more than one job reported the same attempt and test context",
};

function sourceLine(side: string, evidence: TestSide, redact: (text: string) => string): string {
  if (evidence.state === "unavailable") return `- **${side}** · ${issueLabel[evidence.reason]}`;
  const { checkedOutCommit, run, source } = evidence.revision;
  return `- **${side}** · ${checkoutLabel(checkedOutCommit, redact)} · [CI result](${source}) · run ${codeSpan(run)}`;
}

function checkoutLabel(commit: string, redact: (text: string) => string): string {
  return codeSpan(visibleCheckout(commit, redact)?.slice(0, 12) ?? "Checkout ID withheld");
}

function limitationLine(limitation: TestLimitation, redact: (text: string) => string): string {
  const { side, reason } = limitation;
  const scope = "context" in limitation
    ? ` · ${codeSpan(limitation.context.target)} / ${codeSpan(limitation.context.suite)} / ${codeSpan(limitation.context.shard)} · attempt ${limitation.attempt}`
    : "";
  const revision = "expectedCommit" in limitation
    ? ` · evaluated ${checkoutLabel(limitation.expectedCommit, redact)}`
    : "";
  const count = "count" in limitation ? ` · ${limitation.count} ${limitation.count === 1 ? "job" : "jobs"}` : "";
  return `- **${side}** · ${issueLabel[reason]}${scope}${revision}${count}`;
}

function runsText(runs: TestComparison["base"]): string {
  return runs.map(({ attempt, invocation, outcome }) => `attempt ${attempt}.${invocation} ${outcome}`).join(" → ") || "—";
}

function testRow(row: TestComparison): string {
  const context = [
    row.context.target, row.context.suite, row.context.shard, ...row.context.options,
    ...row.context.matrix.map(({ name, value }) => `${name}=${value}`),
  ].join(" / ");
  const test = [row.name, ...row.parameters].join(" / ");
  return `| ${cellText(codeSpan(test))} | ${cellText(codeSpan(context))} | ${runsText(row.base)} | ${runsText(row.head)} | ${comparisonLabel[row.outcome]} |`;
}

export function renderTestResults(
  result: TestComparisonResult, budget: number, redact: (text: string) => string = (text) => text,
): string {
  const header = noMentions(redact([
    "### CI test results",
    [sourceLine("Base", result.evidence.base, redact), sourceLine("Head", result.evidence.head, redact)].join("\n"),
  ].join("\n\n")));
  const omitted = "\n\nAdditional CI test evidence is available in the Footprint result.";
  if (header.length + omitted.length > budget) return "### CI test results\n\nSee the Footprint result for the scoped CI evidence.";

  let markdown = header;
  let truncated = false;
  for (const limitation of result.limitations) {
    const evidence = result.evidence[limitation.side];
    if (evidence.state === "unavailable" && evidence.reason === limitation.reason) continue;
    const line = noMentions(redact("\n" + limitationLine(limitation, redact)));
    if (markdown.length + line.length + omitted.length > budget) {
      truncated = true;
      continue;
    }
    markdown += line;
  }

  const rows = [...result.comparisons].sort((a, b) => Number(b.outcome === "passed-to-failed") - Number(a.outcome === "passed-to-failed"));
  const table = "\n\n| Test | Context | Base observations | Head observations | Comparison |\n| --- | --- | --- | --- | --- |";
  const tableSource = "\n\n" + caption(
    "Table", "Observed CI test comparisons.",
    "Results attributed to the selected GitHub App and checked-out commits, paired by test identity and context using the latest recorded attempt.",
  );
  let added = false;
  for (const row of rows) {
    const line = (added ? "" : table) + "\n" + noMentions(redact(testRow(row)));
    if (markdown.length + line.length + tableSource.length + omitted.length > budget) {
      truncated = true;
      continue;
    }
    markdown += line;
    added = true;
  }
  return markdown + (added ? tableSource : "") + (truncated ? omitted : "");
}
