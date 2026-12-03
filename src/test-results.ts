import type {
  TestCase, TestContext, TestEvidence, TestJobAttempt, TestOutcome, TestPort, TestRequest,
  TestRevision, TestSide, TestSourceUnavailable, TestUnavailable,
} from "./ports/tests.ts";

type Side = keyof TestEvidence;

interface TestRun {
  readonly job: string;
  readonly attempt: number;
  readonly invocation: number;
  readonly outcome: TestOutcome;
}

interface TestObservation {
  readonly context: TestContext;
  readonly name: string;
  readonly parameters: readonly string[];
  readonly runs: readonly TestRun[];
  readonly selected?: TestOutcome;
}

export interface TestStatusEvidence {
  readonly availability: "available" | "partial" | "unavailable" | "pending";
  readonly passedToFailed?: {
    readonly names: readonly string[];
    readonly baseCommit: string;
    readonly headCommit: string;
  };
}

export function visibleCheckout(commit: string, redact: (text: string) => string): string | null {
  return redact(commit) === commit ? commit : null;
}

export function testStatusEvidence(
  measurement: TestComparisonResult, redact: (text: string) => string = (text) => text,
): TestStatusEvidence {
  const paired = measurement.comparisons.filter(({ outcome }) => outcome !== "unpaired");
  if (paired.length === 0) return { availability: "unavailable" };
  const availability = paired.length < measurement.comparisons.length || measurement.limitations.length > 0
    ? "partial" : "available";
  const failingNames = paired.filter(({ outcome }) => outcome === "passed-to-failed").map(({ name }) => redact(name));
  const { base, head } = measurement.request;
  return failingNames.length > 0 && base && head
    ? { availability, passedToFailed: {
      names: failingNames,
      baseCommit: visibleCheckout(base, redact) ?? "Checkout ID withheld",
      headCommit: visibleCheckout(head, redact) ?? "Checkout ID withheld",
    } }
    : { availability };
}

export type ComparisonOutcome =
  | "passed-to-failed"
  | "failed-to-passed"
  | "shared-failure"
  | "unchanged"
  | "unpaired";

export interface TestComparison {
  readonly context: TestContext;
  readonly name: string;
  readonly parameters: readonly string[];
  readonly base: readonly TestRun[];
  readonly head: readonly TestRun[];
  readonly outcome: ComparisonOutcome;
}

export type TestLimitation =
  | { readonly side: Side; readonly reason: Extract<TestSide, { state: "unavailable" }>["reason"] }
  | { readonly side: Side; readonly reason: "revision-mismatch"; readonly expectedCommit: string; readonly checkedOutCommit: string }
  | { readonly side: Side; readonly reason: "repository-mismatch"; readonly repository: string }
  | { readonly side: Side; readonly reason: "unattributed-jobs"; readonly count: number }
  | { readonly side: Side; readonly reason: TestUnavailable; readonly context: TestContext; readonly job: string; readonly attempt: number }
  | { readonly side: Side; readonly reason: "ambiguous-job-attempt"; readonly context: TestContext; readonly attempt: number };

export interface TestComparisonResult {
  readonly request: { readonly repository: string | null; readonly base: string | null; readonly head: string | null };
  readonly evidence: TestEvidence;
  readonly comparisons: readonly TestComparison[];
  readonly limitations: readonly TestLimitation[];
}

function key(parts: readonly string[]): string {
  return parts.map((part) => `${part.length}:${part}`).join("");
}

function contextKey(context: TestContext): string {
  const matrix = context.matrix.map(({ name, value }) => key([name, value])).sort();
  return key([context.target, context.suite, context.shard, key(context.options), key(matrix)]);
}

function observedRevision(input: TestSide, request: TestRequest, side: Side, limitations: TestLimitation[]): TestRevision | undefined {
  if (input.state === "unavailable") {
    limitations.push({ side, reason: input.reason });
    return undefined;
  }
  const { revision } = input;
  if (revision.unattributedJobs) {
    limitations.push({ side, reason: "unattributed-jobs", count: revision.unattributedJobs });
  }
  if (revision.repository !== request.repository) {
    limitations.push({ side, reason: "repository-mismatch", repository: revision.repository });
    return undefined;
  }
  if (revision.checkedOutCommit !== request[side]) {
    limitations.push({
      side, reason: "revision-mismatch", expectedCommit: request[side], checkedOutCommit: revision.checkedOutCommit,
    });
    return undefined;
  }
  return revision;
}

function recordCase(
  observations: Map<string, TestObservation>,
  entry: TestCase,
  job: TestJobAttempt,
  groupKey: string,
  selected: boolean,
): void {
  const testKey = key([groupKey, entry.name, key(entry.parameters)]);
  const previous = observations.get(testKey);
  const runs = entry.outcomes.map((outcome, index) => ({
    job: job.job, attempt: job.attempt, invocation: index + 1, outcome,
  }));
  observations.set(testKey, {
    context: job.context,
    name: entry.name,
    parameters: entry.parameters,
    runs: [...previous?.runs ?? [], ...runs],
    selected: selected ? entry.outcomes.at(-1) : undefined,
  });
}

function indexSide(input: TestSide, request: TestRequest, side: Side, limitations: TestLimitation[]): Map<string, TestObservation> {
  const observations = new Map<string, TestObservation>();
  const revision = observedRevision(input, request, side, limitations);
  if (!revision) return observations;

  const groups = new Map<string, TestJobAttempt[]>();
  for (const job of revision.jobs) {
    const groupKey = contextKey(job.context);
    const group = groups.get(groupKey);
    if (group) group.push(job);
    else groups.set(groupKey, [job]);
  }

  for (const [groupKey, group] of groups) {
    const latest = group.reduce((max, { attempt }) => Math.max(max, attempt), 0);
    const unambiguous = group.filter(({ attempt }) => attempt === latest).length === 1;
    if (!unambiguous) {
      const context = group[0]?.context;
      if (context) limitations.push({ side, reason: "ambiguous-job-attempt", context, attempt: latest });
    }
    for (const job of group.sort((left, right) => left.attempt - right.attempt)) {
      if (job.result.state !== "results") {
        limitations.push({ side, reason: job.result.state, context: job.context, job: job.job, attempt: job.attempt });
        continue;
      }
      for (const entry of job.result.cases) {
        recordCase(observations, entry, job, groupKey, unambiguous && job.attempt === latest);
      }
    }
  }
  return observations;
}

function comparisonOutcome(base: TestOutcome | undefined, head: TestOutcome | undefined): ComparisonOutcome {
  if (!base || !head || base === "skipped" || head === "skipped") return "unpaired";
  if (base === "passed") return head === "failed" ? "passed-to-failed" : "unchanged";
  return head === "passed" ? "failed-to-passed" : "shared-failure";
}

export async function compareTestResults(provider: TestPort, request: TestRequest): Promise<TestComparisonResult> {
  const evidence = await provider.read(request);
  const limitations: TestLimitation[] = [];
  const base = indexSide(evidence.base, request, "base", limitations);
  const head = indexSide(evidence.head, request, "head", limitations);
  const comparisons: TestComparison[] = [];
  for (const testKey of new Set([...base.keys(), ...head.keys()])) {
    const before = base.get(testKey);
    const after = head.get(testKey);
    const identity = before ?? after;
    if (!identity) continue;
    comparisons.push({
      context: identity.context,
      name: identity.name,
      parameters: identity.parameters,
      base: before?.runs ?? [],
      head: after?.runs ?? [],
      outcome: comparisonOutcome(before?.selected, after?.selected),
    });
  }
  return { request, evidence, comparisons, limitations };
}

/** A run that could not establish either side still carries its visible scope and limits. */
export function unavailableTestResults(
  request: TestComparisonResult["request"], reason: TestSourceUnavailable,
): TestComparisonResult {
  const unavailable = { state: "unavailable", reason } as const;
  return {
    request, evidence: { base: unavailable, head: unavailable }, comparisons: [],
    limitations: [{ side: "base", reason }, { side: "head", reason }],
  };
}
