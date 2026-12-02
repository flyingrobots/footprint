import { classify } from "./classify.ts";
import type { FileChange } from "./footprint.ts";
import type { CommitId, GraftPort, HunkGitPort } from "./ports/index.ts";
import { OUTLINE_BUDGET, type Failure, type Span } from "./symbols.ts";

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

type FileHunkPlacement = {
  readonly path: string;
  readonly previousPath?: string;
} & (
  | { readonly hunks: readonly HunkPlacement[] }
  | { readonly hunks: null; readonly reason: Failure }
);

export interface HunkPlacements {
  readonly baseCommit: CommitId | null;
  readonly headCommit: CommitId | null;
  readonly outlineBudget: number;
  readonly outlinesRun: number;
  readonly files: readonly FileHunkPlacement[];
}

type Outline = readonly Span[] | Failure;

function place(hunk: HunkRange, outline: Outline): Placement {
  if ("code" in outline) return { kind: "unplaced", ...outline };
  const end = hunk.start + hunk.count - 1;
  const touching = outline.filter((span) => span.start <= end && span.end >= hunk.start);
  const symbol = touching[0];
  if (symbol === undefined) return { kind: "outside" };
  if (touching.length !== 1 || symbol.start > hunk.start || symbol.end < end) {
    return { kind: "unplaced", code: "hunk.crosses_symbol_boundary", reason: "The hunk crosses a top-level symbol boundary." };
  }
  if (symbol.kind === undefined || symbol.kind === "") {
    return { kind: "unplaced", code: "graft.outline_kind_missing", reason: "The outline did not name the enclosing symbol's kind." };
  }
  return { kind: "symbol", name: symbol.symbol, symbolKind: symbol.kind };
}

export async function sourceHunkPlacements(
  changes: readonly FileChange[],
  range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  git: HunkGitPort,
  graft: Pick<GraftPort, "outline"> | null,
  outlineBudget: number = OUTLINE_BUDGET,
): Promise<HunkPlacements> {
  const files: FileHunkPlacement[] = [];
  let outlinesRun = 0;

  async function outline(commit: CommitId, path: string): Promise<Outline> {
    if (graft === null) return { code: "graft.not_resolved", reason: "Graft is unavailable." };
    if (outlinesRun >= outlineBudget) return { code: "hunk.outline_budget_spent", reason: "The source hunk outline budget was spent." };
    const content = await git.readFile(commit, path);
    if (content === null) return { code: "git.hunk_content_missing", reason: "The file's content is unavailable at the selected commit." };
    if (typeof content !== "string") return content;
    outlinesRun += 1;
    return graft.outline(content, path);
  }

  for (const change of changes) {
    if (classify(change.path) !== "source") continue;
    const file = { path: change.path, ...(change.previousPath === undefined ? {} : { previousPath: change.previousPath }) };
    if (change.binary) {
      files.push({ ...file, hunks: null, reason: { code: "git.hunks_binary", reason: "Git reports a binary file without text hunks." } });
      continue;
    }
    if (change.added === 0 && change.removed === 0) {
      files.push({ ...file, hunks: [] });
      continue;
    }
    if ("code" in range) {
      files.push({ ...file, hunks: null, reason: range });
      continue;
    }
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      files.push({ ...file, hunks: null, reason: hunks });
      continue;
    }

    const placements: HunkPlacement[] = [];
    const outlines = new Map<"base" | "head", Outline>();
    for (const hunk of hunks) {
      const side = hunk.base.count > 0 ? "base" : "head";
      let spans = outlines.get(side);
      if (spans === undefined) {
        const path = side === "base" ? change.previousPath ?? change.path : change.path;
        spans = await outline(range[side], path);
        outlines.set(side, spans);
      }
      placements.push({ ...hunk, side, placement: place(hunk[side], spans) });
    }
    files.push({ ...file, hunks: placements });
  }
  const commits = "code" in range
    ? { baseCommit: null, headCommit: null }
    : { baseCommit: range.base, headCommit: range.head };
  return { ...commits, outlineBudget, outlinesRun, files };
}
