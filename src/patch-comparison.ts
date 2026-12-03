import type { CommitId } from "./ports/git.ts";
import type { Failure } from "./symbols.ts";

export interface PatchRange {
  readonly base: CommitId;
  readonly head: CommitId;
}

export type PatchIdRead = string | null | Failure;

export interface CommitPatch {
  readonly commit: CommitId;
  readonly patch: PatchIdRead;
}

export interface PatchEvidence {
  readonly range: PatchRange;
  readonly commits: { readonly entries: readonly CommitPatch[]; readonly limited: boolean } | Failure;
  readonly complete: PatchIdRead;
}

interface CommitPatchMatch {
  readonly subject: CommitId;
  readonly peer: CommitId;
}

type CompleteComparison =
  | { readonly status: "matched" | "different" | "empty" }
  | { readonly status: "unavailable"; readonly subject: Failure | null; readonly peer: Failure | null };

export interface PatchComparison {
  readonly mode: "stable";
  readonly subject: PatchRange;
  readonly peer: PatchRange;
  readonly commits: {
    readonly status: "complete" | "partial" | "unavailable";
    readonly matches: readonly CommitPatchMatch[];
    readonly subject: PatchEvidence["commits"];
    readonly peer: PatchEvidence["commits"];
  };
  readonly complete: CompleteComparison;
}

export function comparePatchEvidence(subject: PatchEvidence, peer: PatchEvidence): PatchComparison {
  return {
    mode: "stable",
    subject: subject.range,
    peer: peer.range,
    commits: { status: "unavailable", matches: [], subject: subject.commits, peer: peer.commits },
    complete: { status: "different" },
  };
}
