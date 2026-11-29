// Making a pull request head local in the scratch repository: network transport, kept apart from
// repository plumbing. The adapter (flyingrobots/footprint#105) keeps the clone's credentials,
// runs no hook, and redacts URLs.
import type { FetchCounts, MergeResult, Side } from "../merge.ts";

export interface FetchPort {
  /**
   * Make a side's commit local, fetching it if allowed: null once it is local, otherwise the
   * unavailable result that says why (`git.fetch_failed`, `git.head_moved`, `git.head_missing`).
   */
  ensure(side: Side): Promise<MergeResult | null>;
  /** How the fetches were bounded this run. */
  analysis(): FetchCounts;
}
