import type { FileChange } from "./footprint.ts";
import type { DiffHunk } from "./hunks.ts";
import type { ConfigDocumentsPort, ConfigFormat, ConfigValue } from "./ports/config.ts";
import type { CommitId, HunkGitPort } from "./ports/git.ts";
import type { Failure } from "./symbols.ts";

type ValueSnapshot = { readonly kind: "absent" } | { readonly kind: "value"; readonly value: ConfigValue };

export interface ConfigKeyEdit {
  readonly path: readonly (string | number)[];
  readonly before: ValueSnapshot;
  readonly after: ValueSnapshot;
  readonly dependencyBump: boolean;
}

interface ConfigHunk extends DiffHunk {
  readonly edits: readonly ConfigKeyEdit[];
}

type ConfigHunkFile = {
  readonly path: string;
  readonly previousPath?: string;
  readonly format: ConfigFormat;
} & (
  | { readonly status: "parsed"; readonly hunks: readonly ConfigHunk[] }
  | { readonly status: "unparsed"; readonly hunks: readonly DiffHunk[]; readonly issues: readonly (Failure & { readonly side: "base" | "head" })[] }
  | { readonly status: "unavailable"; readonly hunks: null; readonly reason: Failure }
);

export interface ConfigHunkPlacements {
  readonly baseCommit: CommitId | null;
  readonly headCommit: CommitId | null;
  readonly files: readonly ConfigHunkFile[];
}

type ConfigRange = { readonly base: CommitId; readonly head: CommitId } | Failure;
type DocumentSides = { readonly base: ConfigDocumentsPort; readonly head: ConfigDocumentsPort };

export async function configHunkPlacements(
  _changes: readonly FileChange[],
  _range: ConfigRange,
  _git: Pick<HunkGitPort, "diffHunks">,
  _documents: DocumentSides | null,
): Promise<ConfigHunkPlacements> {
  return { baseCommit: null, headCommit: null, files: [] };
}
