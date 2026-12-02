import type { FileChange } from "./footprint.ts";
import type { CommitId, GraftPort, HunkGitPort } from "./ports/index.ts";
import { OUTLINE_BUDGET, type Failure } from "./symbols.ts";

export interface HunkRange {
  readonly start: number;
  readonly count: number;
}

export interface DiffHunk {
  readonly base: HunkRange;
  readonly head: HunkRange;
}

type Placement =
  | { readonly kind: "symbol"; readonly name: string; readonly symbolKind: string }
  | { readonly kind: "outside" }
  | ({ readonly kind: "unplaced" } & Failure);

interface HunkPlacement extends DiffHunk {
  readonly side: "base" | "head";
  readonly placement: Placement;
}

interface FileHunkPlacement {
  readonly path: string;
  readonly previousPath?: string;
  readonly hunks: readonly HunkPlacement[] | null;
  readonly reason?: Failure;
}

interface HunkPlacements {
  readonly outlineBudget: number;
  readonly outlinesRun: number;
  readonly files: readonly FileHunkPlacement[];
}

export async function sourceHunkPlacements(
  _changes: readonly FileChange[],
  _range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  _git: HunkGitPort,
  _graft: Pick<GraftPort, "outline"> | null,
  outlineBudget: number = OUTLINE_BUDGET,
): Promise<HunkPlacements> {
  return { outlineBudget, outlinesRun: 0, files: [] };
}
