import type { FileChange } from "./footprint.ts";
import type { DiffHunk } from "./hunks.ts";
import type { CommitId, FilesPort, HunkGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

type HeadingLocation =
  | { readonly kind: "heading"; readonly path: readonly string[]; readonly line: number; readonly newHeading: boolean }
  | { readonly kind: "outside" }
  | ({ readonly kind: "unplaced" } & Failure);

interface MarkdownHunk extends DiffHunk {
  readonly locations: readonly HeadingLocation[];
}

type MarkdownFile = {
  readonly path: string;
  readonly previousPath?: string;
} & (
  | { readonly hunks: readonly MarkdownHunk[] }
  | { readonly hunks: null; readonly reason: Failure }
);

export interface MarkdownHunkPlacements {
  readonly baseCommit: CommitId | null;
  readonly headCommit: CommitId | null;
  readonly files: readonly MarkdownFile[];
}

export async function markdownHunkPlacements(
  _changes: readonly FileChange[],
  _range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  _git: Pick<HunkGitPort, "diffHunks">,
  _files: Pick<FilesPort, "readText"> | null,
): Promise<MarkdownHunkPlacements> {
  return { baseCommit: null, headCommit: null, files: [] };
}
