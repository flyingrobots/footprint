// Whether pull request heads merge, answered in a scratch repository footprint owns (ADR 0001).
// The adapter (flyingrobots/footprint#105) runs plumbing's merge-tree session, which owns the
// isolation from user configuration and attributes. Making a head local is the fetch port's job.
import type { MergeAnalysis, MergeResult, Side } from "../merge.ts";

export interface MergesPort {
  /** Merge two heads without a checkout: clean, conflicted with the paths git names, or unavailable with why. */
  merge(a: Side, b: Side): Promise<MergeResult>;
  /** How the merges and fetches were bounded this run. */
  analysis(): MergeAnalysis;
  /** Delete the scratch repository's refs of pull requests not in `open`. */
  prune(open: readonly number[]): Promise<{ readonly pruned: readonly number[] }>;
  /** The scratch repository merges run in, for the step that names it ("" when the clone could not be read). */
  readonly scratchDir: string;
}
