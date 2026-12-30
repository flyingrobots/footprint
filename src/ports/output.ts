// What a run reports. The logic hands over domain values; the adapter (flyingrobots/footprint#109)
// is the only code that imports @flyingrobots/parley-emit, and it encodes each value into its
// footprint.* wire shape and renders --human. The output must stay byte-identical across that move.
import type { CoChanges } from "../cochanges.ts";
import type { IntegrationBoard } from "../board.ts";
import type { SkippedFiles } from "../callsites.ts";
import type { DependencyRegistryResult } from "./dependencies.ts";
import type { ConfigurationEvidence } from "../configuration-evidence.ts";
import type { CredentialEvidence } from "../credential-evidence.ts";
import type { PersistedFormats } from "../persisted-formats.ts";
import type { ChangelogRow } from "../comment.ts";
import type { Exports } from "../exports.ts";
import type { Codeowners } from "../codeowners.ts";
import type { Contributions } from "../contributions.ts";
import type { LinkedIssues } from "../linked-issues.ts";
import type { TargetIdentifierMatches } from "../target-identifiers.ts";
import type { IssueMentionSearch } from "../open-issue-mentions.ts";
import type { PullContacts } from "../pull-contacts.ts";
import type { PullPatchComparisons } from "../pull-patches.ts";
import type { NewUses } from "../new-uses.ts";
import type { PullTimeline } from "../pull-timeline.ts";
import type { Composition, FileChange } from "../footprint.ts";
import type { MarkdownHunkPlacements } from "../markdown-hunks.ts";
import type { HunkPlacements } from "../hunks.ts";
import type { ConfigHunkPlacements } from "../config-hunks.ts";
import type { StructuralReview } from "../graft.ts";
import type { DocumentRead, Guard, Landing } from "../landing.ts";
import type { UnsupportedLanguage } from "../languages.ts";
import type { MoveEvidence } from "../moved-blocks.ts";
import type { MergedTarget } from "../merged-target.ts";
import type { Overlap } from "../overlap.ts";
import type { RevertScenarios } from "../revert-scenarios.ts";
import type { TestDeclarations } from "../test-declarations.ts";
import type { TestComparisonResult } from "../test-results.ts";
import type { WhitespaceEvidence } from "../whitespace.ts";
import type { TargetContainment } from "../target-containment.ts";
import type { Wire as CommentWire } from "../adapters/wire-contracts/footprint.comment.generated.types.ts";
import type { CompositionSections, GutCheck } from "../render.ts";

/** What `footprint comment` did: footprint.comment 1.0.0. */
export interface CommentOutcome {
  readonly pullRequest: number;
  readonly action: "created" | "updated";
  readonly adopted: boolean;
  readonly dryRun: boolean;
  readonly comment: { readonly id: number | null; readonly url: string | null };
  readonly headSha: string;
  readonly row: ChangelogRow;
  readonly changelog: { readonly rows: number; readonly carried: number; readonly dropped: number };
  readonly chars: number;
  readonly limit: CommentWire["limit"];
}

/**
 * A result, as the logic computed it. Its Markdown comes from the pure renderers in
 * src/render.ts. The adapter assembles the human report in reading order.
 */
export type FootprintResult =
  | { readonly kind: "composition"; readonly range: string; readonly composition: Composition; readonly gut: GutCheck; readonly review: StructuralReview | null; readonly hunkPlacements: HunkPlacements; readonly markdownPlacements: MarkdownHunkPlacements; readonly configPlacements: ConfigHunkPlacements; readonly testDeclarations: TestDeclarations; readonly containment: TargetContainment; readonly moves: MoveEvidence; readonly whitespace: WhitespaceEvidence; readonly files: readonly FileChange[]; readonly sections: CompositionSections }
  | { readonly kind: "landing"; readonly range: string; readonly landing: Landing; readonly markdown: string }
  | { readonly kind: "blast_radius"; readonly range: string; readonly exports: Exports; readonly unanalysed: readonly UnsupportedLanguage[]; readonly codeowners?: Codeowners; readonly contributions?: Contributions; readonly targetIdentifiers?: TargetIdentifierMatches; readonly markdown: string }
  | { readonly kind: "overlap"; readonly range: string; readonly overlap: Overlap; readonly merged: MergedTarget; readonly linked?: LinkedIssues; readonly issueMentions?: IssueMentionSearch; readonly contacts?: PullContacts; readonly timeline?: PullTimeline; readonly newUses?: NewUses; readonly finalComposition?: CompositionSections; readonly maxChars: number; readonly cochangeMarkdown: string; readonly renderMarkdown: (budget: number, measure: (text: string) => number) => string }
  | { readonly kind: "patch_comparisons"; readonly range: string; readonly evidence: PullPatchComparisons; readonly markdown: string }
  | { readonly kind: "dependency_registry"; readonly range: string; readonly evidence: DependencyRegistryResult; readonly markdown: string }
  | { readonly kind: "configuration_names"; readonly range: string; readonly evidence: ConfigurationEvidence; readonly markdown: string }
  | { readonly kind: "revert_scenarios"; readonly range: string; readonly scenarios: RevertScenarios; readonly markdown: string }
  | { readonly kind: "persisted_formats"; readonly range: string; readonly evidence: PersistedFormats; readonly markdown: string }
  | { readonly kind: "cochanges"; readonly range: string; readonly evidence: CoChanges; readonly markdown: string }
  | { readonly kind: "credential_evidence"; readonly range: string; readonly evidence: CredentialEvidence; readonly markdown: string }
  | { readonly kind: "test_results"; readonly range: string; readonly evidence: TestComparisonResult; readonly markdown: string }
  | { readonly kind: "integration_board"; readonly board: IntegrationBoard; readonly markdown: string }
  | { readonly kind: "comment"; readonly outcome: CommentOutcome };

/** The structured detail some steps carry beside their prose. */
export type StepDetail =
  | { readonly kind: "landing"; readonly read: readonly DocumentRead[]; readonly guards: readonly Guard[] }
  | { readonly kind: "call_sites"; readonly filesScanned: number; readonly filesSkipped: SkippedFiles };

/** A warning or an error: what went wrong, what the reader can do, and what to act on. */
export interface Problem {
  readonly code: string;
  readonly problem: string;
  readonly remedy: string;
  /** What was measured against a limit, when the problem is a limit reached (parley's warning fields). */
  readonly measured?: number;
  readonly limit?: number;
  /** The file, command or binary the remedy names, when it names one. */
  readonly remedyTarget?: string;
}

export interface OutputPort {
  result(result: FootprintResult): void;
  /** A decision the run made, and why. */
  step(decision: string, why: string, detail?: StepDetail): void;
  warning(problem: Problem): void;
  error(problem: Problem): void;
}
