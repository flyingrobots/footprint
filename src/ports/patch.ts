import type { PatchIdRead, PatchRange } from "../patch-comparison.ts";
import type { Failure } from "../symbols.ts";
import type { CommitId } from "./git.ts";

export interface CommitPatchRange {
  readonly parent: CommitId | null;
  readonly commit: CommitId;
}

export interface PatchGitPort {
  patchId(base: CommitId | null, head: CommitId): Promise<PatchIdRead>;
  commitRanges(range: PatchRange, limit: number): Promise<{ readonly entries: readonly CommitPatchRange[]; readonly limited: boolean } | Failure>;
}
