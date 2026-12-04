// Structural analysis from graft's CLI contract (AGENTS.md: the `_schema`-carrying JSON, never its
// internals). The adapter (flyingrobots/footprint#106) runs graft and decodes each answer into
// these types; an answer it cannot decode is a Failure, never a crash.
import type { Exports } from "../exports.ts";
import type { StructuralReview } from "../graft.ts";
import type { Failure, Span, SymbolFailure } from "../symbols.ts";
import type { CommitId } from "./git.ts";

export interface GraftPort {
  /** The graft that answers, as the steps and remedies name it. */
  readonly location: string;
  /** Which changed files are structural, formatting, test, docs or config. */
  structuralReview(base: CommitId, head: CommitId): Promise<StructuralReview | Failure>;
  /**
   * The exported symbols added, removed or re-signed from `base` to `head`. The logic chooses the
   * base (the merge base of a three-dot range), so the adapter runs graft and nothing else.
   */
  exportSurface(base: string, head: string): Promise<Exports>;
  /** The top-level symbols of file content, with line spans and kinds when supplied. */
  outline(content: string, path: string): Promise<readonly Span[] | SymbolFailure>;
  /** The deadline each outline call is stopped at, so the run reports the deadline actually in force. */
  readonly outlineTimeoutMs: number;
  /** Release whatever the adapter holds for outlines; a Failure when it could not. */
  dispose(): Failure | null;
}
