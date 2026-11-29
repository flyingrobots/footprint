// What a run reports. The logic hands over domain values; the adapter (flyingrobots/footprint#109)
// is the only code that imports @flyingrobots/parley-emit, and it encodes each value into its
// footprint.* wire shape and renders --human.
import type { Exports } from "../exports.ts";
import type { FileChange, Composition } from "../footprint.ts";
import type { StructuralReview } from "../graft.ts";
import type { Landing } from "../landing.ts";
import type { UnsupportedLanguage } from "../languages.ts";
import type { Overlap } from "../overlap.ts";
import type { GutCheck } from "../render.ts";

export type FootprintResult =
  | { readonly kind: "composition"; readonly range: string; readonly composition: Composition; readonly gut: GutCheck; readonly review: StructuralReview | null; readonly files: readonly FileChange[] }
  | { readonly kind: "landing"; readonly range: string; readonly landing: Landing }
  | { readonly kind: "blast_radius"; readonly range: string; readonly exports: Exports; readonly unanalysed: readonly UnsupportedLanguage[] }
  | { readonly kind: "overlap"; readonly range: string; readonly overlap: Overlap };

/** A warning or an error: what went wrong, and what the reader can do about it. */
export interface Problem {
  readonly code: string;
  readonly problem: string;
  readonly remedy: string;
}

export interface OutputPort {
  result(result: FootprintResult): void;
  /** A decision the run made, and why. */
  step(decision: string, why: string): void;
  warning(problem: Problem): void;
  error(problem: Problem): void;
}
