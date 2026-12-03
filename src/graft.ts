// Optional structural enrichment via graft.
//
// Graft classifies a changed file by what happened to its symbols, which path-based
// classification cannot do: a source file with no symbol added, removed or changed is a
// formatting change, not a behavior change.
//
// graft itself is run, and its JSON read, only by src/adapters/graft.ts behind the GraftPort
// (flyingrobots/footprint#106); this module holds what footprint makes of the answer.

import type { GraftPort } from "./ports/index.ts";

export interface StructuralFile {
  readonly path: string;
  readonly category: "structural" | "formatting" | "test" | "docs" | "config";
  readonly added?: number;
  readonly removed?: number;
  readonly changed?: number;
}

export interface StructuralReview {
  readonly files: readonly StructuralFile[];
  readonly breakingChanges: readonly string[];
  readonly breakingDescriptions?: readonly string[];
  readonly semverImpact?: string;
}

/**
 * graft's struct review of a range, or `{ failed }` with the reason when graft failed, stalled or
 * answered with something unreadable (src/adapters/graft.ts states which). Enrichment is optional:
 * a missing enrichment is reported as a limitation rather than failing the report.
 */
export async function structuralReview(graft: GraftPort, base: string, head: string): Promise<StructuralReview | { readonly failed: string }> {
  const review = await graft.structuralReview(base, head);
  return "reason" in review ? { failed: review.reason } : review;
}

/** How many files changed shape versus merely changed text. */
export function structuralSummary(review: StructuralReview): {
  structural: number;
  formatting: number;
  symbolsAdded: number;
  symbolsRemoved: number;
  symbolsChanged: number;
} {
  let structural = 0, formatting = 0, symbolsAdded = 0, symbolsRemoved = 0, symbolsChanged = 0;
  for (const f of review.files) {
    if (f.category === "structural") structural += 1;
    if (f.category === "formatting") formatting += 1;
    symbolsAdded += f.added ?? 0;
    symbolsRemoved += f.removed ?? 0;
    symbolsChanged += f.changed ?? 0;
  }
  return { structural, formatting, symbolsAdded, symbolsRemoved, symbolsChanged };
}
