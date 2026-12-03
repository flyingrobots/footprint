// An in-memory GraftPort (flyingrobots/footprint#106). It answers from the answers it is given,
// in footprint's own types, and anything it was not given the way real graft answers a revision or
// a file it cannot read: as a stated failure with the same code. test/graft-adapter.test.ts holds
// it to the same contract as the real adapter, so the two cannot drift apart.
import type { Exports } from "../../src/exports.ts";
import type { StructuralReview } from "../../src/graft.ts";
import type { CommitId, GraftPort } from "../../src/ports/index.ts";
import { OUTLINE_TIMEOUT_MS, type Failure, type Span, type SymbolFailure } from "../../src/symbols.ts";

export interface GraftAnswers {
  readonly location?: string;
  readonly outlineTimeoutMs?: number;
  /** Keyed `"<base>..<head>"`. */
  readonly reviews?: Readonly<Record<string, StructuralReview | Failure>>;
  /** Keyed `"<base>..<head>"`. */
  readonly exports?: Readonly<Record<string, Exports>>;
  /** Keyed by path, then by content. */
  readonly outlines?: Readonly<Record<string, Readonly<Record<string, readonly Span[] | SymbolFailure>>>>;
}

export function memoryGraft(answers: GraftAnswers = {}): GraftPort {
  return {
    location: answers.location ?? "memory:graft",
    async structuralReview(base: CommitId, head: CommitId) {
      return answers.reviews?.[`${base}..${head}`]
        ?? { code: "graft.review_failed", reason: `graft struct review --base ${base} --head ${head} --json exited 1: Error: git diff failed: fatal: bad object ${base}` };
    },
    async exportSurface(base: string, head: string) {
      return answers.exports?.[`${base}..${head}`]
        ?? { available: false, reason: { code: "graft.exports_failed", detail: `graft struct exports ${base} ${head} --json exited 1: Error: git diff failed: fatal: bad object ${base}` } };
    },
    async outline(content: string, path: string) {
      return answers.outlines?.[path]?.[content]
        ?? { code: "graft.outline_failed", reason: "graft read outline: Unsupported file type: no parser-backed outline available" };
    },
    outlineTimeoutMs: answers.outlineTimeoutMs ?? OUTLINE_TIMEOUT_MS,
    dispose: () => null,
  };
}
