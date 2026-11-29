// What a merge says, as footprint's domain values (flyingrobots/footprint#80, ADR 0001). Pure
// types: the merges port (src/ports/merges.ts) speaks them, and the adapter produces them.

/** What one merge says. `unavailable` always carries why, so an absent answer never reads as clean. */
export type MergeResult =
  | { readonly result: "clean" }
  | { readonly result: "conflicted"; readonly paths: readonly string[] }
  | { readonly result: "unavailable"; readonly code: MergeUnavailableCode; readonly reason: string };

export type MergeUnavailableCode =
  | "merge.not_run"
  | "merge.budget_spent"
  | "git.merge_tree_unsupported"
  | "git.merge_tree_failed"
  | "git.timeout"
  | "git.head_missing"
  | "git.fetch_failed"
  | "git.head_moved"
  | "merge.scratch_failed"
  | "git.shallow_clone"
  | "git.partial_clone";

/** One side of a merge: the commit, and the pull request whose head it is, when it is one. */
export interface Side {
  readonly commit: string;
  readonly pr?: number;
}

/** How the merges were bounded this run. */
export interface MergeCounts {
  readonly mergesRun: number;
  readonly mergeBudget: number;
  readonly mergeTimeoutMs: number;
}

/** How the fetches were bounded this run; `fetch` is false under --no-fetch. */
export interface FetchCounts {
  readonly fetch: boolean;
  readonly fetched: number;
  readonly fetchBudget: number;
  readonly fetchTimeoutMs: number;
}

/** Both, as the overlap result carries them, so the bound is checkable. */
export type MergeAnalysis = MergeCounts & FetchCounts;
