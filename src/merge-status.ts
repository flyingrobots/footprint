// Which recorded merge conflict belongs to the change under review (flyingrobots/footprint#291).
// Pure: the merges were measured elsewhere; this only decides what they say about the change.
import type { MergeResult, Side } from "./merge.ts";

/** One measured merge involving the change's head: against its base, or against a peer pull request's head. */
export interface MergeAttempt {
  readonly left: Side;
  readonly right: Side;
  /** The peer pull request whose head is `right`; absent for the merge into the base. */
  readonly peer?: number;
  readonly result: MergeResult;
}

export interface ChangeConflict {
  readonly left: string;
  readonly right: string;
  readonly peer?: number;
  readonly paths: readonly string[];
}

/** The first attempt whose conflict this change takes part in, with only the paths it takes part in. */
export function conflictOfChange(_attempts: readonly MergeAttempt[], _ownPaths: ReadonlySet<string>): ChangeConflict | undefined {
  return undefined;
}

/** A conflicted merge's paths split by whether this change modifies them. */
export function splitConflictPaths(_paths: readonly string[], _ownPaths: ReadonlySet<string>): { readonly inside: readonly string[]; readonly outside: readonly string[] } {
  return { inside: [], outside: [] };
}
