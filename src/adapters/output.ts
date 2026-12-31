// The output adapter (flyingrobots/footprint#109): the only code that imports
// @flyingrobots/parley-emit. The logic hands domain values to the OutputPort; this encodes each one
// into its footprint.* wire shape, computes its digest over the semantic content (spec §7.1), and
// serves --human from the Markdown each result carries. It also defines the tool (its commands,
// effects and the schemas it emits) and runs it, so the command handlers never see parley's Run.
import { COCHANGE_LIMITS, type CoChanges } from "../cochanges.ts";
import { readFileSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { canonical, defineTool, main, sha256, type MainOptions, type Run } from "@flyingrobots/parley-emit";
import pkg from "../../package.json" with { type: "json" };
import { SCAN_METHOD, type CallSiteScan } from "../callsites.ts";
import { noMentions } from "../cell.ts";
import { fitOverlap } from "../bound.ts";
import { encodeSummary } from "./report-summary.ts";
import type { ReportSummary } from "../report-summary.ts";
import { GRAFT_EXPORTS_CONTRACT, addedExportMentions, callSiteCounts, surfaceCallSiteRows, surfaceSymbols, type ExportedSymbol, type ExportSurface, type Exports } from "../exports.ts";
import type { Composition } from "../footprint.ts";
import type { ConfigHunkPlacements } from "../config-hunks.ts";
import { structuralSummary, type StructuralReview } from "../graft.ts";
import type { MarkdownHunkPlacements } from "../markdown-hunks.ts";
import type { HunkPlacements } from "../hunks.ts";
import type { Landing } from "../landing.ts";
import type { UnsupportedLanguage } from "../languages.ts";
import type { MoveEvidence } from "../moved-blocks.ts";
import type { MergedTarget } from "../merged-target.ts";
import type { Overlap } from "../overlap.ts";
import type { RevertScenarios } from "../revert-scenarios.ts";
import type { LinkedIssues } from "../linked-issues.ts";
import type { IssueMentionSearch } from "../open-issue-mentions.ts";
import type { DependencyRegistryResult } from "../ports/dependencies.ts";
import type { ConfigurationEvidence } from "../configuration-evidence.ts";
import type { CredentialEvidence } from "../credential-evidence.ts";
import type { CredentialDetector } from "../ports/credentials.ts";
import { readEvaluation, renderEvaluation } from "../report-freshness.ts";
import { credentialBoundary } from "./credentials.ts";
import type { PersistedFormats } from "../persisted-formats.ts";
import type { PullContacts } from "../pull-contacts.ts";
import type { NewUses } from "../new-uses.ts";
import type { PullTimeline } from "../pull-timeline.ts";
import type { TestDeclarations } from "../test-declarations.ts";
import type { TestSide } from "../ports/tests.ts";
import type { TestComparisonResult } from "../test-results.ts";
import type { WhitespaceEvidence } from "../whitespace.ts";
import type { TargetContainment } from "../target-containment.ts";
import { numberCaptions, type CompositionSections, type GutCheck } from "../render.ts";
import type { PullPatchComparisons } from "../pull-patches.ts";
import type { PatchEvidence, PatchRange } from "../patch-comparison.ts";
import type { IntegrationBoard } from "../board.ts";
import type { Codeowners } from "../codeowners.ts";
import type { Contributions } from "../contributions.ts";
import type { TargetIdentifierMatches } from "../target-identifiers.ts";
import { MITIGATION_RULE, SYSTEM_RULE, SYSTEM_RULE_DETAIL, WORKSPACE_SYSTEM_RULE, WORKSPACE_SYSTEM_RULE_DETAIL, UNASSIGNED_SYSTEM, systemCounts } from "../systems.ts";
import type { CommentOutcome, FootprintResult, OutputPort, Problem, StepDetail } from "../ports/index.ts";

import type { WireFields } from "../wire-type.ts";
import type { Wire as CompositionWire } from "./wire-contracts/footprint.composition.generated.types.ts";
import type { Wire as LandingWire } from "./wire-contracts/footprint.landing.generated.types.ts";
import type { Wire as BlastRadiusWire } from "./wire-contracts/footprint.blast_radius.generated.types.ts";
import type { Wire as OverlapWire } from "./wire-contracts/footprint.overlap.generated.types.ts";
import type { Wire as RevertScenariosWire } from "./wire-contracts/footprint.revert_scenarios.generated.types.ts";
import type { Wire as PersistedFormatsWire } from "./wire-contracts/footprint.persisted_formats.generated.types.ts";
import type { Wire as DependencyRegistryWire } from "./wire-contracts/footprint.dependency_registry.generated.types.ts";
import type { Wire as ConfigurationNamesWire } from "./wire-contracts/footprint.configuration_names.generated.types.ts";
import type { Wire as CommentWire } from "./wire-contracts/footprint.comment.generated.types.ts";
type WirePayload<T> = {
  readonly [K in keyof T as Exclude<K, "t" | "run" | "seq" | "_schema">]: WireFields<T[K]>;
};

const schema = (name: string): Record<string, unknown> => JSON.parse(readFileSync(join(import.meta.dir, `../../schemas/${name}.schema.json`), "utf8"));

export const COMPOSITION_SCHEMA = schema("footprint.composition");
export const COMPOSITION_TYPE = { id: "footprint.composition", version: "1.7.0" } as const satisfies CompositionWire["_schema"];
export const LANDING_SCHEMA = schema("footprint.landing");
export const LANDING_TYPE = { id: "footprint.landing", version: "1.1.0" } as const satisfies LandingWire["_schema"];
export const BLAST_RADIUS_SCHEMA = schema("footprint.blast_radius");
export const BLAST_RADIUS_TYPE = { id: "footprint.blast_radius", version: "1.7.0" } as const satisfies BlastRadiusWire["_schema"];
export const OVERLAP_SCHEMA = schema("footprint.overlap");
export const OVERLAP_TYPE = { id: "footprint.overlap", version: "2.10.0" } as const satisfies OverlapWire["_schema"];
export const PATCH_COMPARISONS_SCHEMA = schema("footprint.patch_comparisons");
export const PATCH_COMPARISONS_TYPE = { id: "footprint.patch_comparisons", version: "1.0.0" } as const;
export const REGISTRY_SCHEMA = schema("footprint.dependency_registry");
export const REGISTRY_TYPE = { id: "footprint.dependency_registry", version: "1.0.0" } as const satisfies DependencyRegistryWire["_schema"];
export const CONFIGURATION_SCHEMA = schema("footprint.configuration_names");
export const CONFIGURATION_TYPE = { id: "footprint.configuration_names", version: "1.0.0" } as const satisfies ConfigurationNamesWire["_schema"];
export const REVERT_SCENARIOS_SCHEMA = schema("footprint.revert_scenarios");
export const REVERT_SCENARIOS_TYPE = { id: "footprint.revert_scenarios", version: "1.0.0" } as const satisfies RevertScenariosWire["_schema"];
export const PERSISTED_FORMATS_SCHEMA = schema("footprint.persisted_formats");
export const PERSISTED_FORMATS_TYPE = { id: "footprint.persisted_formats", version: "1.0.0" } as const satisfies PersistedFormatsWire["_schema"];
export const CREDENTIAL_EVIDENCE_SCHEMA = schema("footprint.credential_evidence");
export const CREDENTIAL_EVIDENCE_TYPE = { id: "footprint.credential_evidence", version: "1.0.0" } as const;
export const TEST_RESULTS_SCHEMA = schema("footprint.test_results");
export const TEST_RESULTS_TYPE = { id: "footprint.test_results", version: "1.0.0" } as const;
export const BOARD_SCHEMA = schema("footprint.integration_board");
export const BOARD_TYPE = { id: "footprint.integration_board", version: "1.0.0" } as const;
export const COMMENT_SCHEMA = schema("footprint.comment");
export const COCHANGE_SCHEMA = schema("footprint.cochanges");
export const COCHANGE_TYPE = { id: "footprint.cochanges", version: "1.0.0" } as const;
export const COMMENT_TYPE = { id: "footprint.comment", version: "1.0.0" } as const satisfies CommentWire["_schema"];

// ---------------------------------------------------------------------------------------------
// The wire shapes. Key order is the order the bytes come out in, so it is part of the contract.
// ---------------------------------------------------------------------------------------------

export interface Structural {
  readonly available: boolean;
  readonly structural?: number;
  readonly formatting?: number;
  readonly symbolsAdded?: number;
  readonly symbolsRemoved?: number;
  readonly symbolsChanged?: number;
  readonly breakingChanges?: readonly string[];
}

export function structuralOf(review: StructuralReview | null): Structural {
  if (review === null) return { available: false };
  return { available: true, ...structuralSummary(review), breakingChanges: review.breakingChanges };
}

function hunkPlacementsPayload(placements: HunkPlacements) {
  return {
    base_commit: placements.baseCommit,
    head_commit: placements.headCommit,
    outline_budget: placements.outlineBudget,
    outlines_run: placements.outlinesRun,
    files: placements.files.map((file) => {
      const paths = { path: file.path, ...(file.previousPath === undefined ? {} : { previous_path: file.previousPath }) };
      if (file.hunks === null) return { ...paths, hunks: null, reason: file.reason };
      const hunks = file.hunks.map(({ base, head, side, placement }) => ({
        base, head, side,
        placement: placement.kind === "symbol"
          ? { kind: "symbol" as const, name: placement.name, symbol_kind: placement.symbolKind }
          : placement,
      }));
      return { ...paths, hunks };
    }),
  };
}

function markdownPlacementsPayload(placements: MarkdownHunkPlacements) {
  return {
    base_commit: placements.baseCommit,
    head_commit: placements.headCommit,
    files: placements.files.map((file) => {
      const paths = { path: file.path, ...(file.previousPath === undefined ? {} : { previous_path: file.previousPath }) };
      if (file.hunks === null) return { ...paths, hunks: null, reason: file.reason };
      return {
        ...paths,
        hunks: file.hunks.map(({ base, head, locations }) => ({
          base, head,
          locations: locations.map((location) => location.kind === "heading"
            ? { kind: "heading" as const, path: location.path, line: location.line, new: location.newHeading }
            : location),
        })),
      };
    }),
  };
}

function configPlacementsPayload(placements: ConfigHunkPlacements) {
  return {
    base_commit: placements.baseCommit,
    head_commit: placements.headCommit,
    files: placements.files.map((file) => {
      const base = { path: file.path, format: file.format, status: file.status,
        ...(file.previousPath === undefined ? {} : { previous_path: file.previousPath }) };
      if (file.status === "unavailable") return { ...base, hunks: null, reason: file.reason };
      if (file.status === "unparsed") return { ...base, hunks: file.hunks, issues: file.issues };
      const hunks = file.hunks.map(({ base, head, edits }) => ({
        base, head,
        edits: edits.map(({ path, before, after, dependencyBump }) => ({ path, before, after, dependency_bump: dependencyBump })),
      }));
      return { ...base, hunks };
    }),
  };
}

export function compositionRecord(
  range: string,
  composition: Composition,
  gut: GutCheck,
  review: StructuralReview | null,
  hunkPlacements: HunkPlacements,
  markdownPlacements: MarkdownHunkPlacements,
  configPlacements: ConfigHunkPlacements,
  testDeclarations: TestDeclarations,
  containment: TargetContainment,
  moves: MoveEvidence,
  whitespace: WhitespaceEvidence,
) {
  const semantic = {
    range, composition, gut_check: gut, structural: structuralOf(review),
    hunk_placements: hunkPlacementsPayload(hunkPlacements),
    markdown_placements: markdownPlacementsPayload(markdownPlacements),
    config_placements: configPlacementsPayload(configPlacements),
    test_declarations: testDeclarations,
    moved_blocks: moves,
    whitespace,
    target_containment: {
      target_ref: containment.targetRef,
      target_commit: containment.targetCommit,
      status: containment.status,
      contained_files: containment.containedFiles,
      unavailable_files: containment.unavailableFiles,
      merged_pull_requests: containment.mergedPullRequests,
    },
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<CompositionWire>;
}

/** The landing plan's own result, emitted in the same run after the composition (spec §7.1). */
export function landingRecord(range: string, landing: Landing) {
  const semantic = { range, before_merge: landing.before_merge, after_merge: landing.after_merge };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<LandingWire>;
}

/**
 * The overlap digest includes the observed open pull requests. It can change under the same
 * invocation when those pull requests move.
 */
function pullContactsPayload(contacts: PullContacts) {
  const { ownership, pulls } = contacts;
  return {
    ownership: { status: ownership.status, base_commit: ownership.base,
      ...(ownership.source === undefined ? {} : { source: ownership.source }),
      ...(ownership.reason === undefined ? {} : { reason: ownership.reason }),
    },
    pull_requests: pulls.map(({ number, relations, author, requestedReviewers, reviewersTruncated, declaredOwners, unavailable }) => ({
      number, relations, author: author === null ? null : noMentions(author),
      requested_reviewers: requestedReviewers?.map(({ kind, name }) => ({ kind, name: noMentions(name) })) ?? null,
      reviewers_truncated: reviewersTruncated,
      declared_owners: declaredOwners.map(({ path, owners }) => ({ path, owners: owners.map(noMentions) })),
      ...(unavailable === undefined ? {} : { unavailable }),
    })),
  };
}

export function overlapRecord(range: string, overlap: Overlap, merged: MergedTarget, linked?: LinkedIssues, issueMentions?: IssueMentionSearch, contacts?: PullContacts, timeline?: PullTimeline, newUses?: NewUses) {
  const mergedSinceBase = {
    status: merged.status,
    merge_base: merged.mergeBase,
    target_commit: merged.targetCommit,
    target_ref: merged.targetRef,
    target_branch: merged.targetBranch,
    repository: merged.repository,
    pull_requests: merged.pullRequests.map((row) => ({
      number: row.number, base_branch: row.baseBranch, integration_commit: row.integrationCommit, shared_files: row.sharedFiles,
    })),
    ...(merged.reason === undefined ? {} : { reason: { code: merged.reason.code, reason: merged.reason.reason } }),
  };
  const semantic = { range, overlap, merged_since_base: mergedSinceBase,
    ...(contacts === undefined ? {} : { pull_contacts: pullContactsPayload(contacts) }),
    ...(linked === undefined ? {} : { linked_issues: {
      status: linked.status,
      issues: linked.issues.map(({ repository, number, state, blockedBy, pullRequests, unavailable }) => ({
        repository, number, state, pull_requests: pullRequests,
        ...(blockedBy === undefined ? {} : { blocked_by: blockedBy }),
        ...(unavailable === undefined ? {} : { unavailable }),
      })),
      ...(linked.unavailablePullRequests === undefined ? {} : { unavailable_pull_requests: linked.unavailablePullRequests }),
      ...(linked.limitReached === undefined ? {} : { limit_reached: linked.limitReached }),
    } }),
    ...(issueMentions === undefined ? {} : { issue_mentions: issueMentions }),
    ...(newUses === undefined ? {} : { new_uses: {
      request_limit: newUses.requestLimit,
      requests_attempted: newUses.requestsAttempted,
      max_patch_bytes: newUses.maxPatchBytes,
      listing_truncated: newUses.listingTruncated,
      wave_subject: newUses.waveSubject,
      possible_subjects: newUses.possibleSubjects,
      scanned: newUses.scanned,
      hits: newUses.hits,
      unavailable: newUses.unavailable,
    } }),
    ...(timeline === undefined ? {} : { pull_timeline: {
      evaluated_at: timeline.evaluatedAt,
      ...(timeline.subject === undefined ? {} : { subject: timeline.subject }),
      pull_requests: timeline.pulls.map(({ number, title, group, openedAt, mergedAt, parent }) => ({
        number, title, group, opened_at: openedAt, merged_at: mergedAt,
        ...(parent === undefined ? {} : { parent }),
      })),
      unavailable: timeline.unavailable,
    } }),
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<OverlapWire>;
}

function revertScenariosRecord(range: string, scenarios: RevertScenarios) {
  const semantic = {
    range,
    target_commit: scenarios.target,
    subject_commit: scenarios.subject,
    checkpoints: scenarios.checkpoints.map(({ wave, pullRequests, result }) => ({
      wave, pull_requests: pullRequests,
      ...(result.result === "clean" ? { result: result.result } : result),
    })),
    excluded_pull_requests: scenarios.excluded.map(({ number, reason }) => ({ number, reason })),
    waves_limitation: scenarios.wavesLimitation,
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<RevertScenariosWire>;
}

function codeownersPayload(codeowners: Codeowners) {
  switch (codeowners.status) {
    case "available":
      return { status: codeowners.status, base_commit: codeowners.base, source: codeowners.source, files: Array.from(codeowners.files, ([path, owners]) => ({ path, owners })) };
    case "unavailable":
      return { status: codeowners.status, base_commit: codeowners.base, reason: codeowners.reason };
    case "missing":
      return { status: codeowners.status, base_commit: codeowners.base };
  }
}

function contributionsPayload(contributions: Contributions) {
  return {
    base_commit: contributions.baseCommit,
    ...(contributions.unavailable === undefined ? {} : { unavailable: contributions.unavailable }),
    files: Array.from(contributions.files, ([path, file]) => ({
      path,
      ...(file.previousPath === undefined ? {} : { previous_path: file.previousPath }),
      file_author: file.fileAuthor === null ? null : noMentions(file.fileAuthor),
      lines: Array.from(file.lines.values(), ({ line, baseLine, contributor }) => ({
        line, base_line: baseLine, contributor: contributor === null ? null : noMentions(contributor),
      })),
      ...(file.unavailable === undefined ? {} : { unavailable: file.unavailable }),
    })),
  };
}

export function exportsRecord(range: string, exports: Exports, unanalysed: readonly UnsupportedLanguage[], codeowners?: Codeowners, contributions?: Contributions, target?: TargetIdentifierMatches) {
  const semantic = {
    range, exports: exportsPayload(exports), unanalysed_languages: unanalysed.map((u) => ({ ...u })),
    ...(codeowners === undefined ? {} : { codeowners: codeownersPayload(codeowners) }),
    ...(contributions === undefined ? {} : { contributions: contributionsPayload(contributions) }),
    ...(target === undefined ? {} : { target_identifier_matches: {
      target_commit: target.targetCommit, repository: target.repository, status: target.status, symbols: target.symbols,
      skipped_candidate_files: target.skippedFiles, ...(target.reason === undefined ? {} : { reason: target.reason }),
    } }),
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<BlastRadiusWire>;
}

function exportsPayload(exports: Exports) {
  if (!exports.available) return { available: false, reason: { ...exports.reason } };
  const s = exports.surface;
  const scan = s.callSiteScan;
  const sites = scan.available ? surfaceSymbols(s).reduce((n, x) => n + (x.callSites?.length ?? 0), 0) : null;
  const mentions = addedExportMentions(s);
  return {
    available: true,
    base: s.base,
    head: s.head,
    added: s.added.map(wire),
    ...(mentions === undefined ? {} : { added_export_mentions: {
      status: mentions.status,
      symbols: mentions.symbols.map(({ symbol, file, testLines, nonTestLines }) => ({
        symbol, file, test_lines: testLines, non_test_lines: nonTestLines,
      })),
    } }),
    removed: s.removed.map(wire),
    signature_changed: s.signatureChanged.map(wire),
    counts: {
      added: s.added.length,
      removed: s.removed.length,
      signature_changed: s.signatureChanged.length,
      // Present only when the scan ran: a count of call sites nobody looked for is not a figure.
      ...(sites === null ? {} : { call_sites: sites }),
    },
    semver_impact: s.semverImpact,
    call_site_scan: scanPayload(scan),
    // Present only when the scan ran, for the same reason `counts.call_sites` is: a grouping of
    // call sites nobody looked for is not a figure (flyingrobots/footprint#11).
    ...(scan.available ? { call_site_systems: systemsPayload(s) } : {}),
    contract: { ...GRAFT_EXPORTS_CONTRACT },
  };
}

/**
 * The grouping, with the rule named on it. The per-system counts are the grouping: every call site
 * is in exactly one system, `(unassigned)` included, so they sum to `counts.call_sites`, and the
 * system of each individual call site rides the call site itself rather than being listed twice.
 */
function systemsPayload(surface: ExportSurface) {
  const workspace = surface.workspace;
  const grouped = (workspace?.packages.length ?? 0) > 0;
  return {
    rule: grouped ? WORKSPACE_SYSTEM_RULE : SYSTEM_RULE,
    rule_detail: grouped ? WORKSPACE_SYSTEM_RULE_DETAIL : SYSTEM_RULE_DETAIL,
    mitigation_rule: MITIGATION_RULE,
    unassigned: UNASSIGNED_SYSTEM,
    ...((workspace?.unavailable.length ?? 0) > 0 ? { unavailable_workspace_manifests: workspace?.unavailable } : {}),
    systems: systemCounts(surfaceCallSiteRows(surface).map((r) => r.site)).map((c) => ({ system: c.system, call_sites: c.callSites })),
  };
}

/** How the call sites were found, or why they were not. Always stated, like every other section. */
function scanPayload(scan: CallSiteScan): WireFields<NonNullable<BlastRadiusWire["exports"]["call_site_scan"]>> {
  if (!scan.available) return { available: false, method: SCAN_METHOD, reason: { ...scan.reason } };
  return {
    available: true,
    method: SCAN_METHOD,
    files_scanned: scan.filesScanned,
    files_skipped: { ...scan.skipped },
  };
}

function wire(s: ExportedSymbol) {
  const counts = s.callSites === undefined ? undefined : callSiteCounts(s.callSites);
  return {
    symbol: s.symbol,
    file: s.file,
    ...(s.kind === undefined ? {} : { kind: s.kind }),
    ...(s.signature === undefined ? {} : { signature: s.signature }),
    ...(s.previousSignature === undefined ? {} : { previous_signature: s.previousSignature }),
    ...(s.callSites === undefined || counts === undefined
      ? {}
      : {
          call_site_counts: { test: counts.test, non_test: counts.nonTest },
          call_sites: s.callSites.map((c) => ({
            file: c.file,
            line: c.line,
            system: c.system,
            mitigation: c.mitigation,
            mitigation_basis: c.mitigationBasis,
          })),
        }),
  };
}

/** The `footprint comment` result: footprint.comment 1.0.0. It carries no digest. */
export function integrationBoardRecord(board: IntegrationBoard) {
  const semantic = {
    repository: board.repository === null ? null : { name: board.repository.nameWithOwner, url: board.repository.url },
    evaluated_at: board.evaluatedAt,
    listing: board.listing,
    pulls: board.pulls.map(({ number, title, base, head, revisions, stack }) => ({
      number, title, base_commit: base, head_commit: head, revisions, stack,
    })),
    pair_budget: board.pairBudget,
    comparisons_attempted: board.compared,
    pairs: board.pairs,
    groups: board.groups,
    ungrouped: board.ungrouped,
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

export function commentRecord(o: CommentOutcome) {
  return {
    event: "result",
    pull_request: o.pullRequest,
    action: o.action,
    adopted: o.adopted,
    dry_run: o.dryRun,
    comment: { id: o.comment.id, url: o.comment.url },
    head_sha: o.headSha,
    row: o.row,
    changelog: { rows: o.changelog.rows, carried: o.changelog.carried, dropped: o.changelog.dropped },
    chars: o.chars,
    limit: o.limit,
  } satisfies WirePayload<CommentWire>;
}

export function registryRecord(range: string, evidence: DependencyRegistryResult) {
  const packages = evidence.packages.map(({ name, registry, manifest, requested, lockfile, locked, previousVersion, reason, facts, limitations }) => ({
    name, registry, manifest, requested: reason === "non_registry_source" ? "external source" : requested,
    ...(lockfile === undefined ? {} : { lockfile }),
    ...(locked === undefined ? {} : { locked_version: locked.version }),
    ...(previousVersion === undefined ? {} : { previous_version: previousVersion }),
    facts, limitations: limitations.map(({ sharedAllowance: _shared, ...limitation }) => limitation),
  }));
  const semantic = { range, packages, unavailable_manifests: evidence.unavailableManifests };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<DependencyRegistryWire>;
}

export function configurationRecord(range: string, evidence: ConfigurationEvidence) {
  const semantic = { range, base_commit: evidence.base, head_commit: evidence.head, names: evidence.names, limitations: evidence.limitations };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<ConfigurationNamesWire>;
}

function patchRange(range: PatchRange) {
  return { base_commit: range.base, head_commit: range.head };
}

function patchCoverage(coverage: PatchEvidence["commits"]) {
  if ("code" in coverage) return coverage;
  return {
    limited: coverage.limited,
    inspected: coverage.entries.length,
    unavailable: coverage.entries.flatMap(({ commit, patch }) => patch !== null && typeof patch === "object"
      ? [{ commit, reason: patch }]
      : []),
  };
}

export function patchComparisonsRecord(range: string, evidence: PullPatchComparisons) {
  const semantic = {
    range,
    mode: "stable",
    limits: evidence.limits,
    subject: "code" in evidence.subject ? evidence.subject : patchRange(evidence.subject),
    listing: { truncated: evidence.listingTruncated, unavailable: evidence.listing, possible_subjects: evidence.possibleSubjects },
    comparisons: evidence.comparisons.map(({ number, baseTip, patch }) => ({
      pull_request: number,
      base_tip: baseTip,
      peer: patchRange(patch.peer),
      commits: {
        status: patch.commits.status, pairs: patch.commits.matches,
        subject: patchCoverage(patch.commits.subject), peer: patchCoverage(patch.commits.peer),
      },
      complete: patch.complete.status === "empty"
        ? { status: patch.complete.status, subject_empty: patch.complete.subjectEmpty, peer_empty: patch.complete.peerEmpty }
        : patch.complete,
    })),
    skipped: evidence.skipped.map(({ number, reason }) => ({ pull_request: number, reason })),
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

export function coChangeRecord(range: string, evidence: CoChanges) {
  const { status, targetCommit, window, subjects, subjectsOmitted, reason } = evidence;
  const semantic = {
    range, status, target_commit: targetCommit, reason,
    method: {
      order: "reachable_topological", merge_commits_excluded: true, rename_following: false,
      generated_paths_excluded: true, broad_commit_rule: "distinct_paths_before_filtering",
      max_commits: COCHANGE_LIMITS.history, max_git_call_ms: COCHANGE_LIMITS.timeoutMs, max_output_bytes: COCHANGE_LIMITS.bytes, max_paths_per_commit: COCHANGE_LIMITS.pathsPerCommit,
      max_subjects: COCHANGE_LIMITS.subjects, max_partners_per_subject: COCHANGE_LIMITS.partnersPerSubject,
      minimum_shared: COCHANGE_LIMITS.minimumShared, minimum_share_numerator: COCHANGE_LIMITS.minimumShareNumerator,
      minimum_share_denominator: COCHANGE_LIMITS.minimumShareDenominator,
    },
    window: window === null ? null : {
      first_commit: window.firstCommit, last_commit: window.lastCommit,
      examined_commits: window.examinedCommits, eligible_commits: window.eligibleCommits,
      history_capped: window.historyCapped,
      skipped: { merges: window.skipped.merges, broad: window.skipped.broad, no_eligible_paths: window.skipped.noEligiblePaths,
        unreadable_paths: window.skipped.unreadablePaths },
    },
    subjects: subjects.map(({ path, commits, partners, partnersOmitted }) => ({
      path, commits, partners, partners_omitted: partnersOmitted,
    })),
    subjects_omitted: subjectsOmitted,
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

function persistedFormatsRecord(range: string, evidence: PersistedFormats) {
  const semantic = {
    range, base_commit: evidence.base, head_commit: evidence.head,
    hunks: evidence.hunks.map(({ path, previousPath, base, head, pathEvidence, types }) => ({
      path, ...(previousPath === undefined ? {} : { previous_path: previousPath }), base, head,
      path_evidence: pathEvidence,
      lexical_types: types.map(({ name, kind, side, decoderMentions }) => ({
        name, kind, side, decoder_mentions: decoderMentions,
      })),
    })),
    limitations: evidence.limitations,
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) } satisfies WirePayload<PersistedFormatsWire>;
}

function credentialEvidenceRecord(range: string, evidence: CredentialEvidence) {
  const semantic = {
    range, base_commit: evidence.base, head_commit: evidence.head,
    findings: evidence.findings, scanned_lines: evidence.scannedLines,
    binary_files: evidence.binaryFiles, unavailable: evidence.unavailable,
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

export function testResultsRecord(range: string, result: TestComparisonResult) {
  const source = (side: TestSide) => {
    if (side.state === "unavailable") return side;
    const { repository, checkedOutCommit, run, source, jobs, unattributedJobs } = side.revision;
    return {
      state: "observed", repository, checked_out_commit: checkedOutCommit, run, source, jobs,
      ...(unattributedJobs === undefined ? {} : { unattributed_jobs: unattributedJobs }),
    };
  };
  const semantic = {
    range,
    repository: result.request.repository,
    base_commit: result.request.base,
    head_commit: result.request.head,
    sources: { base: source(result.evidence.base), head: source(result.evidence.head) },
    comparisons: result.comparisons,
    limitations: result.limitations.map((item) => {
      if (!("expectedCommit" in item)) return item;
      const { expectedCommit, checkedOutCommit, ...rest } = item;
      return { ...rest, expected_commit: expectedCommit, checked_out_commit: checkedOutCommit };
    }),
  };
  return { event: "result", ...semantic, digest: sha256(canonical(semantic)) };
}

/** What `footprint comment --human` prints for its result. */
export function commentProse(o: CommentOutcome): string {
  const verb = o.dryRun ? (o.action === "created" ? "Would create" : "Would update") : o.action === "created" ? "Created" : "Updated";
  return `${verb} the Footprint comment on #${String(o.pullRequest)}${o.comment.url === null ? "" : `: ${o.comment.url}`}${o.adopted ? " (adopted an unmarked one)" : ""} — ${o.changelog.rows} Changelog row${o.changelog.rows === 1 ? "" : "s"}${o.changelog.dropped > 0 ? `, ${o.changelog.dropped} older dropped` : ""}.`;
}

export function stepDetail(d: StepDetail) {
  if (d.kind === "landing") return { read: d.read, guards: d.guards };
  return { files_scanned: d.filesScanned, files_skipped: { ...d.filesSkipped } };
}

export function problem(p: Problem) {
  // In parley's own order: what went wrong, what was measured against what limit, then the remedy.
  return {
    code: p.code,
    problem: p.problem,
    ...(p.measured === undefined ? {} : { measured: p.measured }),
    ...(p.limit === undefined ? {} : { limit: p.limit }),
    remedy: p.remedy,
    ...(p.remedyTarget === undefined ? {} : { remedy_target: p.remedyTarget }),
  };
}

// ---------------------------------------------------------------------------------------------
// The tool, and the port the commands report through.
// ---------------------------------------------------------------------------------------------

/** What a command handler is given in place of parley's Run. */
export interface CommandContext {
  readonly out: OutputPort;
  /** The directory the run reads, as parley resolved it. */
  readonly cwd: string;
  /** `--dry-run`: report what would be written, write nothing. */
  readonly dryRun: boolean;
  readonly credentials: CredentialDetector;
  readonly containsCapturedCredential: (text: string) => boolean;
  readonly redactTestEvidence: (range: string, evidence: TestComparisonResult) => (text: string) => string;
}

export type Handler = (ctx: CommandContext, args: string[]) => Promise<void>;
type ResultValidator = (record: Record<string, unknown>, schemaRef: Parameters<Run["result"]>[1]) => boolean;

async function redactedResultValidator(): Promise<ResultValidator> {
  const [{ default: Ajv2020 }, { default: addFormats }, { generatedValidators }] = await Promise.all([
    import("ajv/dist/2020.js"), import("ajv-formats"), import("./wire-contracts/validators.ts"),
  ]);
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const validators = new Map<string, ReturnType<typeof ajv.compile>>();
  return (record, schemaRef) => {
    const generated = generatedValidators.get(schemaRef.id);
    if (generated !== undefined) return generated.safeParse(record).success;
    const key = `${schemaRef.id}@${schemaRef.version}`;
    const validator = validators.get(key) ?? ajv.compile(schema(schemaRef.id));
    validators.set(key, validator);
    return validator(record) === true;
  };
}

/** The --human text of each result type this run has emitted, and the comment's outcome. */
interface Human {
  composition: CompositionSections;
  landing: string;
  blast: string;
  overlap: string;
  patchComparisons: string;
  registry: string;
  configuration: string;
  reverts: string;
  persistedFormats: string;
  cochanges: string;
  credentials?: string;
  testResults: string;
  comment: CommentOutcome | null;
  board: string;
  summary?: ReportSummary;
}

function assembleReport(human: Human, boundary: ReturnType<typeof credentialBoundary>): string {
  const { opening, evidence, changedFiles } = human.composition;
  const visibleId = (value: string | null) => value !== null && boundary.redactText(value) !== value ? null : value;
  const summary = human.summary === undefined ? "" : encodeSummary({
    ...human.summary,
    subject: visibleId(human.summary.subject), base: visibleId(human.summary.base),
    target: visibleId(human.summary.target), receipt: visibleId(human.summary.receipt),
  });
  const evaluation = boundary.hasMatches() ? readEvaluation(opening) : undefined;
  const visibleOpening = evaluation?.head != null && visibleId(evaluation.head) === null
    ? opening.replace(renderEvaluation(evaluation), renderEvaluation({ ...evaluation, head: null }))
    : opening;
  const report = numberCaptions([visibleOpening, human.overlap, human.patchComparisons, human.reverts, human.blast, evidence, human.credentials, human.testResults, human.registry, human.configuration, human.persistedFormats, human.cochanges, changedFiles, human.landing].filter(Boolean).join("\n\n"), true);
  return noMentions(boundary.redactText(summary === "" ? report : report + "\n\n" + summary));
}

/** An OutputPort over a parley Run. */
export function parleyOutput(run: Run, human: Human, boundary = credentialBoundary(), validate?: ResultValidator): OutputPort {
  function withheld(schemaId: string): number {
    return run.warning({
      code: "credential_evidence.result_withheld",
      problem: boundary.redactText(`Footprint withheld the structured ${schemaId} result because credential redaction could not preserve its schema.`),
      remedy: "Use the credential evidence result for the measured findings.",
    });
  }
  const emit = (
    record: Parameters<Run["result"]>[0], schemaRef: Parameters<Run["result"]>[1], extra?: Parameters<Run["result"]>[2],
    redact = boundary.redactText,
  ) => {
    if (!boundary.hasMatches()) return run.result(record, schemaRef, extra);
    if (boundary.project(schemaRef).changed) return withheld(schemaRef.id);
    const projected = boundary.project(record, true, redact);
    const projectedExtra = boundary.project(extra, false, redact);
    if (!projected.changed && !projectedExtra.changed) return run.result(record, schemaRef, extra);
    const redacted = projected.value as typeof record;
    const { event, digest, ...semantic } = redacted;
    const payload = digest === undefined ? redacted : { event, ...semantic, digest: sha256(canonical(semantic)) };
    const receiptExtra = projectedExtra.value as typeof extra;
    const stream = { t: 0, seq: 1, run: run.id, ...payload, _schema: schemaRef };
    if ((typeof payload.digest === "string" && boundary.redactText(payload.digest) !== payload.digest) ||
      validate === undefined || !validate(stream, schemaRef) ||
      (receiptExtra !== undefined && !validate({ ...receiptExtra, ...stream }, schemaRef))) {
      return withheld(schemaRef.id);
    }
    return run.result(payload, schemaRef, receiptExtra);
  };
  return {
    result(r: FootprintResult) {
      switch (r.kind) {
        case "composition":
          human.composition = r.sections;
          human.summary = {
            subject: r.hunkPlacements.headCommit,
            base: r.hunkPlacements.baseCommit,
            target: null,
            files: r.composition.files,
            added: r.composition.added,
            removed: r.composition.removed,
            open: null,
            intersecting: null,
            exportsAdded: null,
            exportsRemoved: null,
            exportsChanged: null,
            receipt: /^[0-9A-HJKMNP-TV-Z]{26}$/.test(run.id) ? run.id : null,
          };
          emit(compositionRecord(r.range, r.composition, r.gut, r.review, r.hunkPlacements, r.markdownPlacements, r.configPlacements, r.testDeclarations, r.containment, r.moves, r.whitespace), COMPOSITION_TYPE, {
            files: r.files.map(({ previousPath: _before, ...file }) => file),
            markdown: numberCaptions([r.sections.opening, r.sections.evidence, r.sections.changedFiles].join("\n\n")),
          });
          return;
        case "landing":
          human.landing = r.markdown;
          emit(landingRecord(r.range, r.landing), LANDING_TYPE, { markdown: numberCaptions(r.markdown) });
          return;
        case "blast_radius":
          human.blast = r.markdown;
          if (human.summary !== undefined && r.exports.available) {
            const surface = r.exports.surface;
            human.summary = {
              ...human.summary,
              exportsAdded: surface.added.length,
              exportsRemoved: surface.removed.length,
              exportsChanged: surface.signatureChanged.length,
            };
          }
          emit(exportsRecord(r.range, r.exports, r.unanalysed, r.codeowners, r.contributions, r.targetIdentifiers), BLAST_RADIUS_TYPE, { markdown: numberCaptions(r.markdown) });
          return;
        case "overlap":
          if (r.finalComposition !== undefined) human.composition = r.finalComposition;
          // Cochanges follow overlap on the wire but already have their final Markdown.
          human.cochanges = r.cochangeMarkdown;
          if (human.summary !== undefined) {
            const complete = r.overlap.available && !r.overlap.truncated;
            human.summary = {
              ...human.summary,
              target: r.merged.targetCommit,
              open: complete ? r.overlap.openPullRequests : null,
              intersecting: complete && r.overlap.undetermined.length === 0 ? r.overlap.overlapping.length : null,
            };
          }
          // Return only sizes to the renderer. The complete output still passes through assembleReport.
          human.overlap = fitOverlap(r.maxChars - 1, budget =>
            r.renderMarkdown(budget, text => boundary.redactText(text).length),
            overlap => assembleReport({ ...human, overlap }, boundary));
          emit(overlapRecord(r.range, r.overlap, r.merged, r.linked, r.issueMentions, r.contacts, r.timeline, r.newUses), OVERLAP_TYPE, { markdown: numberCaptions(human.overlap) });
          return;
        case "patch_comparisons":
          human.patchComparisons = r.markdown;
          emit(patchComparisonsRecord(r.range, r.evidence), PATCH_COMPARISONS_TYPE, { markdown: r.markdown });
          return;
        case "dependency_registry":
          human.registry = r.markdown;
          emit(registryRecord(r.range, r.evidence), REGISTRY_TYPE, { markdown: numberCaptions(r.markdown) });
          return;
        case "configuration_names":
          human.configuration = r.markdown;
          emit(configurationRecord(r.range, r.evidence), CONFIGURATION_TYPE, { markdown: numberCaptions(r.markdown) });
          return;
        case "revert_scenarios":
          human.reverts = r.markdown;
          emit(revertScenariosRecord(r.range, r.scenarios), REVERT_SCENARIOS_TYPE, { markdown: r.markdown });
          return;
        case "persisted_formats":
          human.persistedFormats = r.markdown;
          emit(persistedFormatsRecord(r.range, r.evidence), PERSISTED_FORMATS_TYPE, { markdown: r.markdown });
          return;
        case "credential_evidence":
          human.credentials = r.markdown;
          emit(credentialEvidenceRecord(r.range, r.evidence), CREDENTIAL_EVIDENCE_TYPE, { markdown: r.markdown });
          return;
        case "test_results":
          human.testResults = r.markdown;
          emit(testResultsRecord(r.range, r.evidence), TEST_RESULTS_TYPE, { markdown: numberCaptions(r.markdown) },
            boundary.distinctRedactor(JSON.stringify([r.range, r.evidence])));
          return;
        case "cochanges":
          human.cochanges = r.markdown;
          emit(coChangeRecord(r.range, r.evidence), COCHANGE_TYPE, { markdown: numberCaptions(r.markdown) });
          return;
        case "integration_board":
          human.board = r.markdown;
          emit(integrationBoardRecord(r.board), BOARD_TYPE, { markdown: noMentions(numberCaptions(r.markdown)) });
          return;
        case "comment":
          human.comment = r.outcome;
          emit(commentRecord(r.outcome), COMMENT_TYPE);
          return;
      }
    },
    step(decision, why, detail) {
      run.step(boundary.redactText(decision), boundary.redactText(why), detail === undefined ? undefined : boundary.project(stepDetail(detail)).value);
    },
    warning(p) {
      const diagnostic = problem(p);
      run.warning(boundary.project(diagnostic).value as typeof diagnostic);
    },
    error(p) {
      const diagnostic = problem(p);
      run.error(boundary.project(diagnostic).value as typeof diagnostic);
    },
  };
}

// Parley writes each receipt record once. Keep composition first and preserve the
// intervening steps, warnings and results until overlap supplies the final opening.
// A partial run without overlap still records the evidence it collected.
async function runFootprint(handler: Handler, ctx: CommandContext, args: string[]) {
  const output = ctx.out;
  let composition: Extract<FootprintResult, { kind: "composition" }> | undefined;
  const pending: (() => void)[] = [];
  function flush(sections?: CompositionSections) {
    if (composition === undefined) return;
    const first = composition;
    composition = undefined;
    output.result(sections === undefined ? first : { ...first, sections });
    for (const emit of pending.splice(0)) emit();
  }
  function send(emit: () => void) {
    if (composition === undefined) emit();
    else pending.push(emit);
  }
  const out: OutputPort = {
    result(result) {
      if (result.kind === "composition") {
        flush();
        composition = result;
        return;
      }
      if (result.kind === "overlap") flush(result.finalComposition);
      send(() => output.result(result));
    },
    step: (...args) => send(() => output.step(...args)),
    warning: problem => send(() => output.warning(problem)),
    error(problem) {
      flush();
      output.error(problem);
    },
  };
  try { await handler({ ...ctx, out }, args); }
  finally { flush(); }
}

export interface CliHooks {
  /** The resolved form of a command's arguments, for the receipt's head. */
  readonly resolved: (args: string[], command: string) => Promise<Record<string, unknown>>;
  /** The files a run reads besides the repository. */
  readonly inputs: (args: string[], command: string) => { path: string }[];
  /** Measure the pinned comparison before the writer records its invocation. */
  readonly prepareCredentials: (args: readonly string[], cwd: string, detector: CredentialDetector) => Promise<void>;
}

/** Keep synchronous sink failures and short writes observable to the Parley writer. */
function writeReportStdout(line: string): void {
  const bytes = Buffer.from(line, "utf8");
  const pause = new Int32Array(new SharedArrayBuffer(4));
  let offset = 0;
  while (offset < bytes.length) {
    try {
      offset += writeSync(1, bytes, offset, bytes.length - offset);
    } catch (error) {
      if (error === null || typeof error !== "object" || !("code" in error) || error.code !== "EAGAIN") throw error;
      Atomics.wait(pause, 0, 0, 1);
    }
  }
}

/**
 * Run footprint's tool over `argv` with these handlers, and return the exit status. `footprint` is
 * the default command: `footprint <range>` names none, so it is named here unless the first
 * positional argument names `comment` or `board`.
 */
export async function runCli(argv: readonly string[], handlers: { footprint: Handler; comment: Handler; board: Handler }, hooks: CliHooks & MainOptions): Promise<number> {
  const human: Human = { composition: { opening: "", evidence: "", changedFiles: "" }, landing: "", blast: "", overlap: "", patchComparisons: "", registry: "", configuration: "", reverts: "", persistedFormats: "", testResults: "", cochanges: "", comment: null, board: "" };
  const boundary = credentialBoundary();
  const writerFlags = new Set(["--human", "--humanize", "--dry-run", "--schema", "--help", "-h"]);
  const dash = argv.indexOf("--");
  const own = dash === -1 ? argv : argv.slice(0, dash);
  const after = dash === -1 ? [] : argv.slice(dash + 1);
  const args = own.filter((arg) => !writerFlags.has(arg));
  const command = args[0];
  const named = command === "comment" || command === "board" ? command : "footprint";
  const cwd = resolve(hooks.cwd ?? process.cwd());
  const env = hooks.env ?? process.env;
  let preparationFailed = false;
  if (named === "footprint" && !own.some((arg) => arg === "--schema" || arg === "--help" || arg === "-h")) {
    try { await hooks.prepareCredentials([...args, ...after], cwd, boundary.detector); }
    catch { preparationFailed = true; }
  }
  // Parley collects declared values before writing the receipt head. Only measured matching
  // values present in the invocation or receipt location enter this private environment copy.
  const invocationSecrets = boundary.invocationSecrets([
    ...argv, cwd, env.XDG_STATE_HOME ?? "", hooks.home ?? homedir(), hooks.session ?? env.PARLEY_SESSION ?? "",
  ]);
  const secretNames = Object.keys(invocationSecrets);
  const validate = boundary.hasMatches() ? await redactedResultValidator() : undefined;
  const tool = defineTool({
    name: "footprint",
    version: pkg.version,
    commands: {
      footprint: {
        intent: "Report what a change touches: its composition by file kind, which files are already on the target, the gut-check flags, which exported symbols moved and where they are called from, how it lands -- what the diff puts before a reviewer, and the after-merge steps read from the repository's own RELEASE.md and AGENTS.md -- and which open pull requests it overlaps",
        // The network is read-only and optional: `gh` for the open pull requests and the repository
        // they belong to, and a `git fetch` of a pull request head the clone lacks, into footprint's
        // scratch repository (flyingrobots/footprint#80).
        // The working tree itself is read for the call sites of the changed symbols (#10).
        // git merge-tree runs in a scratch repository footprint owns, where a pull request head the
        // clone lacks is fetched (flyingrobots/footprint#80, docs/adr/0001); the clone is never written.
        // In a partial clone, git itself fetches the blobs the composition's diff and the call-site
        // scan read, as any git diff there does; the overlap never does (GIT_NO_LAZY_FETCH, and a
        // partial clone is a stated limitation for merges and the symbol level).
        effects: { reads: ["<cwd>/.git", "<cwd>", "Public release metadata from npm, crates.io, and PyPI"], writes: ["$XDG_CACHE_HOME/footprint/scratch/ (default ~/.cache/footprint/scratch/): one bare repository per clone, holding fetched pull request heads (none fetched with --no-fetch) and the objects merge-tree writes", "temporary Git directories for isolated merge batches (removed when each session closes)", "<cwd>/.git/objects, in a partial clone only: blobs git itself fetches on demand for the composition's diff and the call-site scan"], network: true, idempotent: true },
        secrets: secretNames,
        emits: [{ ...COMPOSITION_TYPE, schema: COMPOSITION_SCHEMA }, { ...LANDING_TYPE, schema: LANDING_SCHEMA }, { ...BLAST_RADIUS_TYPE, schema: BLAST_RADIUS_SCHEMA }, { ...OVERLAP_TYPE, schema: OVERLAP_SCHEMA }, { ...PATCH_COMPARISONS_TYPE, schema: PATCH_COMPARISONS_SCHEMA }, { ...REGISTRY_TYPE, schema: REGISTRY_SCHEMA }, { ...CONFIGURATION_TYPE, schema: CONFIGURATION_SCHEMA }, { ...REVERT_SCENARIOS_TYPE, schema: REVERT_SCENARIOS_SCHEMA }, { ...PERSISTED_FORMATS_TYPE, schema: PERSISTED_FORMATS_SCHEMA }, { ...CREDENTIAL_EVIDENCE_TYPE, schema: CREDENTIAL_EVIDENCE_SCHEMA }, { ...TEST_RESULTS_TYPE, schema: TEST_RESULTS_SCHEMA }, { ...COCHANGE_TYPE, schema: COCHANGE_SCHEMA }],
      },
      // flyingrobots/footprint#59: the one Footprint comment of a pull request, found and updated in
      // place or created, with a Changelog row per run. Named first on the command line:
      // `footprint comment <pr> --report <file> --reason <text> [--change <text>] [--remarks <text>]`.
      board: {
        intent: "Measure a bounded integration snapshot of the repository's open pull requests, including observed and unavailable pair comparisons.",
        effects: { reads: ["current repository and open GitHub pull requests", "<cwd>/.git"], writes: ["Footprint scratch Git repository: optional fetched heads and temporary merge objects"], network: true, idempotent: true },
        secrets: [],
        emits: [{ ...BOARD_TYPE, schema: BOARD_SCHEMA }],
      },
      comment: {
        intent: "Post a footprint --human report as the pull request's one Footprint comment. Find the marked comment by the current gh user or adopt their most recent unmarked Footprint report. Preserve Changelog rows and append the posting timestamp, head's short SHA, computed or supplied change, reason, and remarks. Create or update that comment within the 65536-character limit.",
        effects: { reads: ["<--report>"], writes: ["github:<pr> issue comment (one, created or edited in place)"], network: true, idempotent: false },
        secrets: [],
        emits: [{ ...COMMENT_TYPE, schema: COMMENT_SCHEMA }],
      },
    },
    retention: { count: 50 },
    // Overlap supplies the subject merge evidence for the opening.
    // Render at end so a withheld structured result cannot also suppress usable human evidence.
    human: (line) => {
      if (line.event === "result") {
        if (named === "board") return noMentions(numberCaptions(human.board, true));
        return human.comment === null ? "" : noMentions(commentProse(human.comment));
      }
      if (line.event !== "end" || line.status !== 0 || named !== "footprint" || human.composition.opening === "") return null;
      return assembleReport(human, boundary);
    },
  });
  const context = (run: Run): CommandContext => ({
    out: parleyOutput(run, human, boundary, validate),
    cwd: run.cwd,
    dryRun: run.dryRun,
    credentials: boundary.detector,
    containsCapturedCredential: boundary.containsCapturedCredential,
    redactTestEvidence: (range, evidence) => boundary.distinctRedactor(JSON.stringify([range, evidence])),
  });
  // Parley emits a newline for each empty human result before the final composite report.
  const humanReport = named === "footprint" && (own.includes("--human") || own.includes("--humanize"));
  const stdout = humanReport ? (hooks.stdout ?? { write: writeReportStdout }) : undefined;
  let openingPrinted = false;
  return main(tool, ["footprint", ...(named === "footprint" ? ["footprint", ...argv] : argv)], async (run, args) => {
    const ctx = context(run);
    if (preparationFailed) {
      ctx.out.error({ code: "credential_evidence.preparation_failed", problem: "Footprint could not prepare the pinned comparison.", remedy: "Check the repository and rerun the comparison." });
      return;
    }
    try {
      if (named === "footprint") await runFootprint(handlers.footprint, ctx, args);
      else await handlers[named](ctx, args);
    } catch (error) {
      if (!boundary.hasMatches()) throw error;
      throw new Error(boundary.redactText(error instanceof Error ? error.message : String(error)));
    }
  }, {
    ...hooks,
    ...(stdout === undefined ? {} : { stdout: { write(line: string) {
      if (!openingPrinted && line === "\n") return;
      openingPrinted = true;
      stdout.write(line);
    } } }),
    resolved: async (args, command) => boundary.project(await hooks.resolved(args, command)).value as Record<string, unknown>,
    ...(secretNames.length === 0 ? {} : { env: { ...env, ...invocationSecrets } }),
  });
}
