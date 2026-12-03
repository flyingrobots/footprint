/** Attributable per-test evidence supplied by a trusted repository CI provider. */
export interface TestRequest {
  readonly repository: string;
  readonly base: string;
  readonly head: string;
}

export interface TestRevision {
  readonly repository: string;
  readonly checkedOutCommit: string;
  readonly run: string;
  readonly source: string;
  readonly jobs: readonly TestJobAttempt[];
  readonly unattributedJobs?: number;
}

export interface TestJobAttempt {
  readonly attempt: number;
  readonly job: string;
  readonly context: TestContext;
  readonly result: TestJobResult;
}

export interface TestContext {
  readonly target: string;
  readonly suite: string;
  readonly shard: string;
  readonly options: readonly string[];
  readonly matrix: readonly TestMatrixEntry[];
}

export interface TestMatrixEntry {
  readonly name: string;
  readonly value: string;
}

export type TestOutcome = "passed" | "failed" | "skipped";
export type TestUnavailable = "missing-artifact" | "cancelled" | "setup-failed" | "absent-shard" | "unreadable";

export interface TestCase {
  readonly name: string;
  readonly parameters: readonly string[];
  readonly outcomes: readonly TestOutcome[];
}

export type TestJobResult =
  | { readonly state: "results"; readonly cases: readonly TestCase[] }
  | { readonly state: TestUnavailable };

export type TestSourceUnavailable =
  | "no-provider" | "not-found" | "provider-error" | "unreadable"
  | "untrusted-publisher" | "pending" | "budget-exhausted" | "rate-limited" | "unresolved-comparison";

export type TestSide =
  | { readonly state: "observed"; readonly revision: TestRevision }
  | { readonly state: "unavailable"; readonly reason: TestSourceUnavailable };

export interface TestEvidence {
  readonly base: TestSide;
  readonly head: TestSide;
}

export interface TestPort {
  read(request: TestRequest): Promise<TestEvidence>;
}
