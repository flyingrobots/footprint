// Which recorded merge conflict belongs to the change under review (flyingrobots/footprint#291).
// Pure: the merges were measured elsewhere; this only decides what they say about the change.
//
// A path conflicts in a three-way merge only when both sides changed it since their merge base.
// Merged head against head, the change's side also carries every target commit made after the
// peer branched, so a conflicted path the change itself never modified is target drift: the peer
// would conflict on it with or without this change. Against the change's own base, every
// conflicted path is the change's.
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

/**
 * The first attempt whose conflict this change takes part in, with only the paths it takes part
 * in. A peer conflict whose paths git did not name is kept: nothing shows it is drift.
 */
export function conflictOfChange(attempts: readonly MergeAttempt[], ownPaths: ReadonlySet<string>): ChangeConflict | undefined {
  for (const { left, right, peer, result } of attempts) {
    if (result.result !== "conflicted") continue;
    const paths = peer === undefined || result.paths.length === 0 ? result.paths : splitConflictPaths(result.paths, ownPaths).inside;
    if (peer !== undefined && result.paths.length > 0 && paths.length === 0) continue;
    return { left: left.commit, right: right.commit, ...(peer === undefined ? {} : { peer }), paths };
  }
  return undefined;
}

/** A conflicted merge's paths split by whether this change modifies them, each in git's order. */
export function splitConflictPaths(paths: readonly string[], ownPaths: ReadonlySet<string>): { readonly inside: readonly string[]; readonly outside: readonly string[] } {
  return { inside: paths.filter((path) => ownPaths.has(path)), outside: paths.filter((path) => !ownPaths.has(path)) };
}
