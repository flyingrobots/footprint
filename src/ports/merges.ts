// Whether pull request heads merge, answered in a scratch repository footprint owns (ADR 0001).
// The adapter (flyingrobots/footprint#105) runs plumbing's merge-tree session, which owns the
// isolation from user configuration and attributes. Making a head local is the fetch port's job.
import type { MergeCounts, MergeFailure, MergeResult, MergeTreeResult, Side } from "../merge.ts";
import type { MergePair } from "./merge-batch.ts";

export interface MergesPort {
  /** Merge two heads without a checkout: clean, conflicted with the paths git names, or unavailable with why. */
  merge(a: Side, b: Side): Promise<MergeResult>;
  /** Compare the ordered pairs in same-base batches. */
  mergeMany(pairs: readonly MergePair[]): Promise<readonly MergeResult[]>;
  /** Commit the simulated integration or return its merge failure. */
  integrate(a: Side, b: Side): Promise<Side | MergeFailure>;
  /** Simulate an inverse merge with an explicit merge base. */
  revert(current: Side, integrated: Side, target: Side): Promise<MergeTreeResult>;
  /** How the merges were bounded this run. The fetch port reports its own; the logic joins them. */
  analysis(): MergeCounts;
  /** Delete the scratch repository's refs of pull requests not in `open`. */
  prune(open: readonly number[]): Promise<{ readonly pruned: readonly number[]; readonly reason?: string }>;
  /** The scratch repository merges run in, for the step that names it ("" when the clone could not be read). */
  readonly scratchDir: string;
}
