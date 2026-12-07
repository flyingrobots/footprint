// Which recorded merge conflict belongs to the change under review (flyingrobots/footprint#291).
// Pure: the merges were measured elsewhere; this only decides what they say about the change.
//
// Merged head against head, the change's side also carries every target commit made after the
// peer branched. A path conflicts there with or without this change when the change does not
// modify it and the peer, merged with the change's base alone, conflicts on it too: that path is
// target drift. Every other conflicted path counts, including one the peer renamed a path of this
// change to, and every path when the peer's merge with the base was not measured. Against the
// change's own base, every conflicted path is the change's.
import type { MergeResult, Side } from "./merge.ts";

/** One measured merge involving the change's head: against its base, or against a peer pull request's head. */
export interface MergeAttempt {
  readonly left: Side;
  readonly right: Side;
  /** The peer pull request whose head is `right`; absent for the merge into the base. */
  readonly peer?: number;
  readonly result: MergeResult;
  /** The peer's head merged with this change's base, without this change; absent when not measured. */
  readonly peerAgainstBase?: MergeResult;
}

export interface ChangeConflict {
  readonly left: string;
  readonly right: string;
  readonly peer?: number;
  readonly paths: readonly string[];
  /** For a peer, the conflicted paths left out as target drift; absent for the base merge. */
  readonly drift?: readonly string[];
}

/** A conflicted merge's paths split into those this change takes part in and target drift, each in git's order. */
export function attributeConflictPaths(
  paths: readonly string[], ownPaths: ReadonlySet<string>, peerAgainstBase: MergeResult | undefined,
): { readonly inside: readonly string[]; readonly outside: readonly string[] } {
  const drift = new Set(peerAgainstBase?.result === "conflicted" ? peerAgainstBase.paths : []);
  const isDrift = (path: string) => !ownPaths.has(path) && drift.has(path);
  return { inside: paths.filter((path) => !isDrift(path)), outside: paths.filter(isDrift) };
}

/** The first attempt whose conflict this change takes part in, with only the paths it takes part in. */
export function conflictOfChange(attempts: readonly MergeAttempt[], ownPaths: ReadonlySet<string>): ChangeConflict | undefined {
  for (const { left, right, peer, result, peerAgainstBase } of attempts) {
    if (result.result !== "conflicted") continue;
    if (peer === undefined) return { left: left.commit, right: right.commit, paths: result.paths };
    const { inside, outside } = attributeConflictPaths(result.paths, ownPaths, peerAgainstBase);
    if (inside.length === 0 && outside.length > 0) continue;
    return { left: left.commit, right: right.commit, peer, paths: inside, drift: outside };
  }
  return undefined;
}

/** Each peer whose conflict with this change's head lies wholly in target drift, with those paths. */
export function driftOnlyConflicts(attempts: readonly MergeAttempt[], ownPaths: ReadonlySet<string>): ReadonlyMap<number, readonly string[]> {
  const found = new Map<number, readonly string[]>();
  for (const { peer, result, peerAgainstBase } of attempts) {
    if (peer === undefined || result.result !== "conflicted") continue;
    const { inside, outside } = attributeConflictPaths(result.paths, ownPaths, peerAgainstBase);
    if (inside.length === 0 && outside.length > 0) found.set(peer, outside);
  }
  return found;
}
