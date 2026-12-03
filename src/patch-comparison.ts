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
  | { readonly status: "matched" | "different" }
  | { readonly status: "empty"; readonly subjectEmpty: boolean; readonly peerEmpty: boolean }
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

function readFailure(patch: PatchIdRead): Failure | null {
  return typeof patch === "object" ? patch : null;
}

function compareComplete(subject: PatchIdRead, peer: PatchIdRead): CompleteComparison {
  const subjectFailure = readFailure(subject);
  const peerFailure = readFailure(peer);
  if (subjectFailure !== null || peerFailure !== null) {
    return { status: "unavailable", subject: subjectFailure, peer: peerFailure };
  }
  if (subject === null || peer === null) {
    return { status: "empty", subjectEmpty: subject === null, peerEmpty: peer === null };
  }
  return { status: subject === peer ? "matched" : "different" };
}

function compareCommits(subject: PatchEvidence["commits"], peer: PatchEvidence["commits"]): PatchComparison["commits"] {
  if ("code" in subject || "code" in peer) {
    return { status: "unavailable", matches: [], subject, peer };
  }

  const peerCommitsByPatch = new Map<string, CommitId[]>();
  for (const { commit, patch } of peer.entries) {
    if (typeof patch !== "string") continue;
    const commits = peerCommitsByPatch.get(patch);
    if (commits === undefined) peerCommitsByPatch.set(patch, [commit]);
    else commits.push(commit);
  }

  const matches = subject.entries.flatMap(({ commit, patch }) =>
    typeof patch === "string"
      ? (peerCommitsByPatch.get(patch) ?? []).map((peer) => ({ subject: commit, peer }))
      : []
  );
  const partial = subject.limited || peer.limited ||
    subject.entries.some(({ patch }) => readFailure(patch) !== null) ||
    peer.entries.some(({ patch }) => readFailure(patch) !== null);
  return { status: partial ? "partial" : "complete", matches, subject, peer };
}

export function comparePatchEvidence(subject: PatchEvidence, peer: PatchEvidence): PatchComparison {
  return {
    mode: "stable",
    subject: subject.range,
    peer: peer.range,
    commits: compareCommits(subject.commits, peer.commits),
    complete: compareComplete(subject.complete, peer.complete),
  };
}
