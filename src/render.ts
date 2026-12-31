// The human report leads with observations and folds the evidence under the relevant sections.

import type { ConfigHunkPlacements, ConfigKeyEdit } from "./config-hunks.ts";
import type { DiffHunk, HunkPlacements } from "./hunks.ts";
import type { MarkdownHunkPlacements } from "./markdown-hunks.ts";
import type { Composition, FileChange } from "./footprint.ts";
import type { DependencyRegistryResult } from "./ports/dependencies.ts";
import type { ConfigurationEvidence } from "./configuration-evidence.ts";
import { classify } from "./classify.ts";
import { renderEvaluation, type EvaluationIdentity } from "./report-freshness.ts";
import type { WhitespaceEvidence } from "./whitespace.ts";
import { structuralSummary, type StructuralReview } from "./graft.ts";
import type { BeforeMergeKind, Landing } from "./landing.ts";
import type { Exports, ExportedSymbol } from "./exports.ts";
import { addedExportMentions, callSiteCounts, surfaceCallSiteRows } from "./exports.ts";
import type { MergeResult } from "./merge.ts";
import type { ChangeConflict } from "./merge-status.ts";
import { MITIGATION_RULE, NONE_NEEDED, SYSTEM_RULE_DETAIL, WORKSPACE_SYSTEM_RULE_DETAIL, groupBySystem, mitigationFor, type SystemGroup, type SystemRow } from "./systems.ts";
import { extensionOf, type UnsupportedLanguage } from "./languages.ts";
import type { MergedTarget } from "./merged-target.ts";
import type { NewUses } from "./new-uses.ts";
import type { Overlap, SharedWith } from "./overlap.ts";
import type { RemoteUsage } from "./remote.ts";
import type { LinkedIssues } from "./linked-issues.ts";
import type { IssueMentionSearch } from "./open-issue-mentions.ts";
import type { MoveEvidence } from "./moved-blocks.ts";
import type { PullContacts } from "./pull-contacts.ts";
import { pullTimelineChart, type PullTimeline } from "./pull-timeline.ts";
import type { PullStack } from "./stack.ts";
import { separatesWaves, type OverlapAvailable } from "./overlap.ts";
import type { TestDeclarations } from "./test-declarations.ts";
import type { TestStatusEvidence } from "./test-results.ts";
import { hasTargetAdditions, type TargetContainment } from "./target-containment.ts";
import type { TargetIdentifierMatches } from "./target-identifiers.ts";
import { localSymbolDiagnostic, type Failure, type SymbolLevel } from "./symbols.ts";
import { IMPACT_COLUMNS, IMPACT_FIELDS, IMPACT_NOTE, NOT_ASSESSED, type ImpactIndex } from "./impact.ts";
import { cellText, codeSpan, noMentions } from "./cell.ts";
import { caption, numberCaptions } from "./report-sources.ts";
import type { Codeowners } from "./codeowners.ts";
import type { Contributions } from "./contributions.ts";
import { BLAST_LIMITS, COMPOSITION_BUDGET, LANDING_BUDGET, REPORT_LIMIT, clamp, shrinkToFit, type BlastLimits, type Rendered } from "./bound.ts";

export interface GutCheck {
  readonly headline: string;
  readonly flags: readonly string[];
}

const SOURCE_WITHOUT_TEST_FILES = "**Source changed, no tests changed.** Intentional, or missing?";
const DOCS_ONLY_OBSERVATION = "Documentation only. No executable surface touched.";

/**
 * The one line a reviewer reads. Flags are observations, never verdicts: a large change is not
 * automatically a risky one, and this must not become a gate people game.
 */
export function gutCheck(c: Composition, largeFileCount = 40, dependencyBump = false, changes: readonly FileChange[] = []): GutCheck {
  const lines = c.added + c.removed;
  const headline = `${c.files} file${c.files === 1 ? "" : "s"}, +${c.added}/-${c.removed}`;
  const flags: string[] = [];

  const source = c.byCategory.find((x) => x.category === "source");
  const test = c.byCategory.find((x) => x.category === "test");
  const generated = c.byCategory.find((x) => x.category === "generated");

  if (c.files >= largeFileCount) {
    flags.push(`**${c.files} files changed.** Worth checking this is the change you meant to make.`);
  }
  if (source !== undefined && test === undefined) {
    flags.push(SOURCE_WITHOUT_TEST_FILES);
  }
  if (generated !== undefined && generated.share >= 50) {
    flags.push(
      `**${generated.share}% of changed lines are generated or vendored.** Review the ${
        lines - generated.added - generated.removed
      } hand-written lines; skim the rest.`,
    );
  }
  if (c.byCategory.length === 1 && c.byCategory[0]?.category === "docs" &&
    !changes.some(({ path, previousPath }) => docsSource(path) || (previousPath !== undefined && docsSource(previousPath)))) {
    flags.push(DOCS_ONLY_OBSERVATION);
  }
  if (dependencyBump) flags.push("⬆️ Dependency bump");
  return { headline, flags };
}

function table(c: Composition, whitespace?: WhitespaceEvidence, moves?: MoveEvidence): string {
  const head = "| Kind | Files | +/- | Share |" + (whitespace === undefined ? "" : " Whitespace-only +/- |") +
    "\n| --- | ---: | ---: | ---: |" + (whitespace === undefined ? "" : " ---: |");
  const measured = new Map<string, { added: number; removed: number; unavailable: boolean; known: boolean }>();
  for (const file of whitespace?.files ?? []) {
    const kind = classify(file.path);
    const count = measured.get(kind) ?? { added: 0, removed: 0, unavailable: false, known: false };
    if (file.status === "measured") {
      count.added += file.added;
      count.removed += file.removed;
      count.known = true;
    }
    if (file.status === "unavailable") count.unavailable = true;
    measured.set(kind, count);
  }
  const rows = c.byCategory.map((r) => {
    const count = measured.get(r.category);
    const cell = count?.known === true ? "+" + count.added + "/-" + count.removed + (count.unavailable ? " (partial)" : "") : "—";
    return `| ${r.category} | ${r.files} | +${r.added}/-${r.removed} | ${r.share}% |` + (whitespace === undefined ? "" : " " + cell + " |");
  });
  const totalShare = c.added + c.removed === 0 ? 0 : 100;
  const total = `| **total** | **${c.files}** | **+${c.added}/-${c.removed}** | **${totalShare}%** |`;
  const whitespaceTotal = whitespace === undefined ? "" : whitespace.status === "unavailable" ? " — |" :
    " **+" + whitespace.added + "/-" + whitespace.removed + "**" + (whitespace.status === "partial" ? " (partial)" : "") + " |";
  const movedRow = moves === undefined || moves.added + moves.removed === 0 ? "" :
    "| Matched moved blocks" + (moves.status === "partial" ? " in measured paths" : "") + " (within total) | " +
    moves.files.length + " | +" + moves.added + "/-" + moves.removed + " | — |" + (whitespace === undefined ? "" : " — |");
  return [head, ...rows, total + whitespaceTotal, movedRow].filter(Boolean).join("\n");
}

function details(summary: string, body: string): string {
  // A blank line after <details> is required or GitHub renders the body as raw HTML.
  return `<details>\n<summary>${summary}.</summary>\n\n${body}\n\n</details>`;
}

export interface CompositionSections {
  readonly opening: string;
  readonly evidence: string;
  readonly changedFiles: string;
}

/** Render each report section around its evidence. A section can be a single statement. */
/** Provider text stays on its own line and cannot contain an internal citation record. */
function evidenceText(text: string): string {
  return noMentions(text.replace(/\r\n|[\u0000-\u001f\u007f]/g, " "));
}

function section(title: string, opening: string, ...parts: string[]): string {
  return [`## ${title}`, opening, ...parts].filter((part) => part !== "").join("\n\n");
}

export { numberCaptions };

export function render(
  c: Composition,
  changes: readonly FileChange[],
  range: string,
  review?: StructuralReview | null,
  budget: number = COMPOSITION_BUDGET,
): string {
  const parts = compositionSections(c, changes, range, review, budget);
  return numberCaptions([parts.opening, parts.evidence, parts.changedFiles].join("\n\n"));
}

const FORMATTING_SHOWN = 20;
const FILES_SHOWN = 200;
const COMPOSITION_SEPARATORS = 4;

function renderTargetContainment(result: TargetContainment | undefined): string {
  if (result === undefined || result.status === "no_changes") return "";
  const { status, matchedPaths, unavailablePaths, introducingPullRequests } = result.addedLines;
  if (status === "missing" && matchedPaths.length === 0 && unavailablePaths.length === 0 && introducingPullRequests.length === 0) return "";
  const lines = [`Target ${codeSpan(result.targetRef)}${result.targetCommit === null ? " could not be resolved." : ` at ${codeSpan(result.targetCommit)}.`}`];
  if (status === "no_additions") lines.push("No added lines to compare.");
  if (status === "missing") lines.push("Some added lines were missing or out of order on the target.");
  if (matchedPaths.length > 0) {
    lines.push("Paths whose added lines occur in order on the target:");
    lines.push(matchedPaths.slice(0, 12).map((path) => `- ${codeSpan(path)}`).join("\n"));
    if (matchedPaths.length > 12) lines.push(`${matchedPaths.length - 12} more matching paths.`);
  }
  if (unavailablePaths.length > 0) {
    lines.push("Unavailable added-line comparison paths:");
    lines.push(unavailablePaths.slice(0, 12).map((path) => `- ${codeSpan(path)}`).join("\n"));
    if (unavailablePaths.length > 12) lines.push(`${unavailablePaths.length - 12} more unavailable paths.`);
  }
  if (introducingPullRequests.length > 0) {
    lines.push(`Target history links the introduction of matching added lines to ${introducingPullRequests.map((number) => `#${number}`).join(", ")}.`);
  }
  return details("See the added-line comparison", lines.join("\n\n"));
}

interface WherePlacements {
  readonly source: HunkPlacements;
  readonly markdown: MarkdownHunkPlacements;
  readonly config: ConfigHunkPlacements;
}

const SOURCE_FILE_EXTENSIONS = new Set([
  ".bash", ".c", ".cc", ".cjs", ".clj", ".cpp", ".cs", ".cts", ".cxx", ".dart", ".ex", ".exs", ".fs", ".fsx", ".go",
  ".h", ".hpp", ".hs", ".java", ".js", ".jsx", ".kt", ".kts", ".lua", ".mjs", ".ml", ".mts", ".php",
  ".pl", ".ps1", ".py", ".pyi", ".rb", ".rs", ".scala", ".sh", ".sql", ".svelte", ".swift", ".ts", ".tsx",
  ".vue", ".zig", ".zsh",
]);

function docsSource(path: string): boolean {
  return /(?:^|\/)docs?\//.test(path) && SOURCE_FILE_EXTENSIONS.has(extensionOf(path));
}

function layoutPathList(paths: readonly string[]): string {
  const shown = paths.filter((path) => path.length <= 160).slice(0, 4);
  const omitted = paths.length - shown.length;
  const examples = shown.map((path) => codeSpan(path)).join(", ");
  if (shown.length === 0) return `${paths.length} matching paths`;
  return omitted === 0 ? examples : `${examples} and ${omitted} more`;
}

export interface MergeStatusEvidence {
  readonly targetMeasured: boolean;
  readonly conflict?: ChangeConflict;
  /** Peers whose conflict with this change's head lies wholly in target drift, with those paths. */
  readonly driftOnly?: ReadonlyMap<number, readonly string[]>;
}

export interface ReportBadgeEvidence {
  readonly landing?: Landing;
  readonly exportAdditions?: readonly ExportedSymbol[];
  readonly draft?: boolean;
}

export function renderReportBadges(composition: Composition, evidence: ReportBadgeEvidence): string {
  const docsOnly = composition.files > 0 && composition.byCategory.every(({ category }) => category === "docs");
  const generated = composition.byCategory.find(({ category }) => category === "generated");
  const before = evidence.landing?.before_merge;
  return [
    docsOnly ? "📚 Docs only" : "",
    generated !== undefined && generated.share >= 50 ? "🤖 Mostly generated" : "",
    (evidence.exportAdditions?.length ?? 0) > 0 ? "✨ Export additions (visibility unverified)" : "",
    before?.items.some(({ kind }) => kind === "migration") ? "🗄️ Migration" : "",
    before?.guards.some(({ kind }) => kind === "version") ? "🚢 Version file matched" : "",
    evidence.draft === true ? "🐣 Draft" : "",
  ].filter(Boolean).join(" · ");
}

interface StatusObservation {
  readonly heading: string;
  readonly explanation: string;
}

function reportStatuses(
  composition: Composition, review: StructuralReview | null | undefined,
  target: TargetContainment | undefined, merge: MergeStatusEvidence | undefined,
  credentialFindings: number,
  tests: TestStatusEvidence | undefined,
): readonly StatusObservation[] {
  const observations: StatusObservation[] = [];
  if (hasTargetAdditions(target)) {
    observations.push({
      heading: "🔁 Added lines found on target",
      explanation: `This checks added lines only. Every line added from ${codeSpan(target.comparedRange.base)} to ${codeSpan(target.comparedRange.head)} occurs in order per changed path on ${codeSpan(target.targetRef)} at ${codeSpan(target.targetCommit)}.`,
    });
  }
  if (credentialFindings > 0) observations.push({
    heading: "㊙️ Possible secret",
    explanation: `Supported detectors found ${credentialFindings} ${credentialFindings === 1 ? "match" : "matches"} on measured added lines. The values are withheld.`,
  });
  if (merge?.conflict !== undefined) {
    const { left, right, peer, paths, drift } = merge.conflict;
    const shortest = paths.map((path) => noMentions(codeSpan(path))).reduce<string | undefined>(
      (selected, path) => selected === undefined || path.length < selected.length ? path : selected, undefined,
    );
    const remaining = paths.length - 1;
    const more = remaining === 0 ? "" : ` and ${remaining} more path${remaining === 1 ? "" : "s"}`;
    const shownDrift = (drift ?? []).filter((path) => path.length <= 100).slice(0, 2).map((path) => noMentions(codeSpan(path)));
    const moreDrift = (drift?.length ?? 0) - shownDrift.length;
    const driftScope = peer === undefined || drift === undefined || drift.length === 0 ? ""
      : ` Git also reported ${[...shownDrift, ...(moreDrift > 0 ? [`${moreDrift} more path${moreDrift === 1 ? "" : "s"}`] : [])].join(", ")}, on which #${peer} conflicts with the base without this change.`;
    const pathScope = (shortest === undefined ? "Git reported no individual path." : `Git reported ${shortest}${more}.`) + driftScope;
    observations.push({
      heading: "🥊 Conflicts",
      explanation: `Git merge-tree recorded a conflict between ${codeSpan(left)} and ${peer === undefined ? "" : `the head of #${peer}, `}${codeSpan(right)}. ${pathScope}`,
    });
  }
  if (tests?.passedToFailed !== undefined) {
    const { names, baseCommit, headCommit } = tests.passedToFailed;
    const example = names.map((name) => noMentions(codeSpan(name))).reduce<string | undefined>(
      (shortest, name) => name.length <= 160 && (shortest === undefined || name.length < shortest.length) ? name : shortest,
      undefined,
    );
    observations.push({
      heading: "💔 Breaks tests",
      explanation: `CI reports that ${example ?? "at least one test"} passed at the evaluated base ${codeSpan(baseCommit)} and failed at the evaluated head ${codeSpan(headCommit)}. See CI test results for the test context.`,
    });
  }
  const breaking = (review?.breakingDescriptions ?? review?.breakingChanges)?.find((change) => change.trim() !== "");
  if (breaking !== undefined) observations.push({
    heading: "💥 Breaking changes",
    explanation: `Graft struct review reports ${codeSpan(breaking)}. See Evidence for the structural comparison.`,
  });
  if (composition.files >= 40) observations.push({
    heading: "🐘 Extra large",
    explanation: `Git numstat counted ${composition.files} changed files.`,
  });
  if (composition.byCategory.some(({ category }) => category === "source") &&
    !composition.byCategory.some(({ category }) => category === "test")) {
    observations.push({
      heading: "😱 No test files changed",
      explanation: "The diff includes source changes and zero changed test-classified files under Footprint’s path rules.",
    });
  }
  return observations;
}

function boundedOpening(core: string, notes: readonly string[], identity: string, budget: number): string {
  const optional = notes.filter(Boolean).map(noMentions);
  const complete = [core, ...optional].join("\n\n");
  if (complete.length <= budget) return complete;
  const notice = "Some opening details were omitted to fit the report.";
  if (core.length > budget) {
    return clamp([identity, "The status and its scope were omitted to fit the report."].filter(Boolean).join("\n\n"),
      budget, "the opening", true);
  }
  const kept = [core];
  for (const note of optional) {
    if ([...kept, note, notice].join("\n\n").length <= budget) kept.push(note);
  }
  if ([...kept, notice].join("\n\n").length <= budget) kept.push(notice);
  return kept.join("\n\n");
}

export function compositionSections(
  c: Composition,
  changes: readonly FileChange[],
  range: string,
  review?: StructuralReview | null,
  budget: number = COMPOSITION_BUDGET,
  gut: GutCheck = gutCheck(c, undefined, false, changes),
  containment?: TargetContainment,
  placements?: WherePlacements,
  whitespace?: WhitespaceEvidence,
  moves?: MoveEvidence,
  identity?: EvaluationIdentity,
  merge?: MergeStatusEvidence,
  badges?: ReportBadgeEvidence,
  credentialFindings = 0,
  testComparison?: TestStatusEvidence,
): CompositionSections {
  const [first, ...also] = reportStatuses(c, review, containment, merge, credentialFindings, testComparison);
  const title = first?.heading ?? "🦶 Treads lightly";
  const scope = first?.explanation ?? "The available evidence surfaced no higher-priority status.";
  const otherStatuses = also.length === 0 ? "" : `**Also found** · ${also.map(({ heading }) => heading).join(" · ")}`;
  const testNote = {
    pending: "The selected CI evidence is evaluated later in this run.",
    available: "See CI test results for the measured comparison.",
    partial: "CI test results cover only part of the comparison.",
    unavailable: "Comparable CI test results were unavailable.",
  };
  const limitations = testComparison === undefined
    ? merge?.targetMeasured === true ? "Test results were unavailable." : "Test results and target mergeability were unavailable."
    : [testNote[testComparison.availability], merge?.targetMeasured === true ? "" : "Target mergeability was unavailable."]
      .filter(Boolean).join(" ");
  const badgeLine = badges === undefined ? "" : renderReportBadges(c, badges);
  const headline = changes.length === 0
    ? `No changes in ${codeSpan(range)}.`
    : `**${gut.headline}** · ${codeSpan(range)}`;
  const layoutPaths = [...new Set(changes.flatMap(({ path, previousPath }) => previousPath === undefined ? [path] : [previousPath, path]))].sort();
  const sourcePaths = layoutPaths.filter(docsSource);
  const buildPaths = layoutPaths.filter((path) => /(?:^|\/)(?:build|out)\//.test(path));
  const layoutNotes = [
    ...(sourcePaths.length === 0 ? [] : [
      `The diff touches files with source extensions under \`doc/\` or \`docs/\` (${layoutPathList(sourcePaths)}). Keep source outside these directories so it is classified with other source files.`,
    ]),
    ...(buildPaths.length === 0 ? [] : [
      `The diff touches tracked paths under \`build/\` or \`out/\` (${layoutPathList(buildPaths)}). Keep build output out of Git and add its paths to \`.gitignore\`.`,
    ]),
  ];
  const warning = layoutNotes.length === 0 ? "" : "> [!WARNING]\n> " + layoutNotes.join("\n>\n> ");
  const flags = gut.flags.filter((fact) => fact !== SOURCE_WITHOUT_TEST_FILES && (sourcePaths.length === 0 || fact !== DOCS_ONLY_OBSERVATION))
    .map((fact) => `- ${fact}`).join("\n");
  const evaluation = identity === undefined ? "" : renderEvaluation(identity);
  const otherEvidence = also.length === 0 ? ""
    : details("See what supports the other statuses", also.map(({ heading, explanation }) => `**${heading}**\n\n${explanation}`).join("\n\n"));
  const notes = [warning, flags === "" ? "" : details("See the composition observations", flags),
    renderTargetContainment(containment)];
  const targetLimit = containment?.addedLines.status === "unavailable"
    ? `Added-line comparison was unavailable for ${containment.addedLines.unavailablePaths.length} changed paths.`
    : containment?.addedLines.status === "no_additions" && containment.status !== "no_changes"
      ? "No added lines to compare."
      : "";
  const fullCore = noMentions(`# Footprint\n\n${section(title, evaluation, scope, otherStatuses, badgeLine, limitations, targetLimit, headline, otherEvidence)}`);
  const openingCore = also.length === 0 || fullCore.length <= budget
    ? fullCore
    : noMentions(`# Footprint\n\n${section(title, evaluation, scope, "Other statuses were omitted to fit the report.", badgeLine, limitations, targetLimit, headline)}`);
  const identityOpening = `# Footprint\n\n${section("Status and facts", evaluation)}`;
  const opening = boundedOpening(openingCore, notes, identityOpening, budget);
  const available = Math.max(0, budget - opening.length - COMPOSITION_SEPARATORS);
  const evidence = clamp(
    shrinkToFit({ formatting: FORMATTING_SHOWN }, (limits) => compositionEvidence(c, review, limits.formatting, whitespace, moves), available).text,
    available,
    "the composition and structural evidence",
    true,
  );
  const filesBudget = available - evidence.length;
  const rows = changedFileRows(changes, placements);
  const changedFiles = clamp(
    shrinkToFit({ rows: FILES_SHOWN }, (limits) => compositionFiles(changes.length, rows, limits.rows), filesBudget).text,
    filesBudget,
    "the changed files",
    true,
  );
  return { opening, evidence, changedFiles };
}

function compositionEvidence(
  c: Composition,
  review: StructuralReview | null | undefined,
  formattingLimit: number,
  whitespace?: WhitespaceEvidence,
  moves?: MoveEvidence,
): Rendered<"formatting"> {
  const evidence: string[] = [];
  let formattingSize = 0;
  if (review != null) {
    const s = structuralSummary(review);
    evidence.push(
      `**Structural**, from \`graft struct review\`: ${s.structural} file${s.structural === 1 ? "" : "s"} labelled \`structural\`` +
        ` (${s.symbolsAdded} added, ${s.symbolsRemoved} removed, ${s.symbolsChanged} changed symbols), ${s.formatting} labelled \`formatting\`. ` +
        "Graft compares method names and parameters. Bodies and modifiers are outside that signature comparison.",
    );
    const formatting = review.files.filter((file) => file.category === "formatting");
    if (formatting.length > 0) {
      const shown = formatting.slice(0, formattingLimit);
      const left = formatting.length - shown.length;
      const paths = shown.map((file) => codeSpan(file.path)).join(", ");
      const omitted = left === 0 ? "" : `${paths === "" ? "" : ", and "}${left} more formatting-labelled file${left === 1 ? "" : "s"} omitted (the \`files\` field of the receipt and graft's own output name every one)`;
      const note = `- Graft labelled these files \`formatting\`: ${paths}${omitted}. A change to a body, modifier or initializer can carry graft's label.`;
      formattingSize = note.length;
      evidence.push(note);
    }
    if (review.breakingChanges.length > 0) {
      evidence.push(`> :warning: **${review.breakingChanges.length} breaking change(s)**, as \`graft struct review\` lists them.`);
    }
  }

  const opening = review != null
    ? "Git measures the line counts, and graft supplies the structural observations."
    : c.files === 0
      ? "Git measured an empty diff. Structural analysis was unnecessary."
      : "Git measured the line counts. Structural analysis unavailable.";
  const moveSource = moves !== undefined && moves.added + moves.removed > 0
    ? " The moved-block subset matches exact text in Git’s zero-context hunks." : "";
  const method = "`git diff --numstat` and Footprint’s file classifier." + (whitespace === undefined ? "" :
    " The whitespace column subtracts a second numstat run with `-w --ignore-blank-lines`.");
  evidence.push(table(c, whitespace, moves), caption("Table", "Changed lines and files by kind.", method + moveSource));
  if (whitespace?.status === "partial") evidence.push("The whitespace comparison is partial. The composition result lists the incomparable paths and reasons.");
  if (whitespace?.status === "unavailable") evidence.push("The whitespace comparison was unavailable. " + evidenceText(whitespace.reason ?? "See the composition result for the reasons."));

  if (moves !== undefined && moves.added > 0) {
    const sourcePaths = [...new Set(moves.files.flatMap(({ sources }) => sources))].sort();
    const shown = sourcePaths.filter((path) => path.length <= 100).slice(0, 3);
    const sources = shown.length === 0 ? "" : " from " + shown.map(codeSpan).join(", ");
    const more = sourcePaths.length > shown.length ? " The composition result lists the remaining sources." : "";
    evidence.push(moves.added + " of " + c.added + " added lines match moved blocks" + sources + "." + more);
  }
  if (moves?.status === "partial") evidence.push("Moved-block evidence is partial. See the composition result for unmeasured paths.");
  if (moves?.status === "unavailable") evidence.push("Moved-block evidence is unavailable. " + evidenceText(moves.reason?.reason ?? ""));
  return {
    text: section("Evidence", opening,
      details("See composition and structural evidence", evidence.join("\n\n"))),
    sizes: { formatting: formattingSize },
  };
}

function renderTestDeclarations(tests: TestDeclarations | undefined, limit: number): string {
  if (tests === undefined) return "";
  const { added, removed, unavailable } = tests;
  const total = added.length + removed.length;
  if (total === 0 && unavailable.length === 0) return "";
  const fitsRow = ({ name, path }: { readonly name: string; readonly path: string }): boolean =>
    name.length + path.length <= 512;
  const shownAdded = added.filter(fitsRow).slice(0, limit);
  const shownRemoved = removed.filter(fitsRow).slice(0, limit - shownAdded.length);
  const lines = [
    `**Test declarations on changed lines** · ${added.length} on added lines, ${removed.length} on removed lines.`,
    "Footprint quotes names from Git's zero-context diff in supported test files. A declaration can appear on both sides.",
    ...shownAdded.map(({ name, path, line }) => `- Added line ${codeSpan(`${path}:${line}`)} names ${codeSpan(name || '""')}.`),
    ...shownRemoved.map(({ name, path, line }) => `- Removed line ${codeSpan(`${path}:${line}`)} names ${codeSpan(name || '""')}.`),
  ];
  const omitted = total - shownAdded.length - shownRemoved.length;
  if (omitted > 0) lines.push(`The receipt lists ${omitted} more declaration${omitted === 1 ? "" : "s"}.`);
  if (unavailable.length > 0) lines.push("Some changed test paths could not be assessed. The receipt records the affected paths and reasons.");
  return lines.join("\n");
}

interface ChangedFileRow {
  readonly measured: boolean;
  readonly where: string;
  readonly added: number | "—";
  readonly removed: number | "—";
}

function hunkRow(hunk: DiffHunk, where: string, measured: boolean): ChangedFileRow {
  return { where, measured, added: hunk.head.count, removed: hunk.base.count };
}

const PLACEMENT_DIAGNOSTICS: Readonly<Record<string, string>> = {
  "file.unreadable": "Git could not read the committed document.",
  "git.hunk_content_failed": "Git could not read the committed file.",
  "git.hunks_failed": "Git could not read the file's hunks.",
  "graft.outline_failed": "Graft could not read the source outline.",
  "graft.outline_partial": "Graft returned a partial source outline.",
  "graft.outline_refused": "Graft declined to outline this file.",
  "graft.outline_timeout": "Graft's source outline timed out.",
};

function unplaced(failure: Failure): string {
  const reason = Object.hasOwn(PLACEMENT_DIAGNOSTICS, failure.code) ? PLACEMENT_DIAGNOSTICS[failure.code] : undefined;
  return `Unplaced · ${codeSpan(reason ?? failure.reason)}`;
}

function headingPath(parts: readonly string[]): string {
  return parts.map(codeSpan).join(" › ");
}

function keyPath(path: ConfigKeyEdit["path"]): string {
  if (path.length === 0) return "Document root";
  return path.map((segment) => {
    if (typeof segment === "string") return codeSpan(segment);
    if (typeof segment === "number") return `${codeSpan(String(segment))} (index)`;
    const { value, yaml_type: yamlType } = segment;
    const spelling = value !== null && typeof value === "object" ? value.decimal : String(value);
    const type = yamlType ?? (value === null ? "null" : typeof value === "boolean" ? "boolean" : "integer");
    return `${codeSpan(spelling)} (YAML ${type} key)`;
  }).join(" › ");
}

function changedFileRows(
  changes: readonly FileChange[],
  placements: WherePlacements | undefined,
) {
  // Distinct Git paths can decode alike. Each analyser preserves occurrence order within a path.
  const source = Map.groupBy(placements?.source.files ?? [], (file) => file.path);
  const markdown = Map.groupBy(placements?.markdown.files ?? [], (file) => file.path);
  const config = Map.groupBy(placements?.config.files ?? [], (file) => file.path);
  const occurrences = new Map<string, number>();
  let spentHunks = 0;
  let spentFiles = 0;
  const listed = changes.flatMap((change) => {
    const { path } = change;
    const fileRow = (where: string): ChangedFileRow => ({
      where, measured: false, added: change.binary ? "—" : change.added, removed: change.binary ? "—" : change.removed,
    });
    const index = occurrences.get(path) ?? 0;
    occurrences.set(path, index + 1);
    const sourceFile = source.get(path)?.[index];
    const markdownFile = markdown.get(path)?.[index];
    const configFile = config.get(path)?.[index];
    let spentInFile = 0;
    const rows: ChangedFileRow[] = [];
    if (sourceFile !== undefined) {
      if (sourceFile.hunks === null) rows.push(fileRow(unplaced(sourceFile.reason)));
      else {
        for (const hunk of sourceFile.hunks) {
          const { placement } = hunk;
          if (placement.kind === "unplaced" && placement.code === "hunk.outline_budget_spent") {
            spentInFile++;
            continue;
          }
          const where = placement.kind === "unplaced" ? unplaced(placement)
            : placement.kind === "outside" ? "Outside top-level symbols"
            : `${codeSpan(placement.symbolKind)} ${codeSpan(placement.name)} (${hunk.side})`;
          // A boundary or a span without a kind still tells us where the hunk fell.
          const measured = placement.kind !== "unplaced" || placement.code === "hunk.crosses_symbol_boundary" ||
            placement.code === "graft.outline_kind_missing";
          rows.push(hunkRow(hunk, where, measured));
        }
      }
    }
    if (markdownFile !== undefined) {
      if (markdownFile.hunks === null) rows.push(fileRow(unplaced(markdownFile.reason)));
      else {
        for (const hunk of markdownFile.hunks) {
          rows.push(hunkRow(hunk, hunk.locations.map((location) => {
            if (location.kind === "heading") return headingPath(location.path) + (location.newHeading ? " (new heading)" : "");
            if (location.kind === "outside") return "Outside Markdown headings";
            return unplaced(location);
          }).join("<br>"), hunk.locations.some((location) => location.kind !== "unplaced")));
        }
      }
    }
    if (configFile?.status === "unavailable") rows.push(fileRow(unplaced(configFile.reason)));
    if (configFile?.status === "unparsed") {
      const reasons = configFile.issues.map((issue) => `${issue.side}: ${unplaced(issue)}`).join("<br>");
      for (const hunk of configFile.hunks) rows.push(hunkRow(hunk, reasons, false));
    }
    if (configFile?.status === "parsed") {
      for (const hunk of configFile.hunks) {
        const where = hunk.edits.length > 0 ? hunk.edits.map((edit) => keyPath(edit.path) +
          (edit.historicalCredential === true ? " (historical credential-shaped text withheld)" : "")).join("<br>") : "Outside changed configuration keys";
        rows.push(hunkRow(hunk, where, true));
      }
    }
    if (spentInFile > 0) {
      spentFiles++;
      spentHunks += spentInFile;
    } else if (rows.length === 0) {
      rows.push(fileRow(`No hunk placement · ${classify(path)}${change.binary ? " (binary)" : ""}`));
    }
    return rows.map((row) => ({ path, ...row }));
  });
  return { listed, spentHunks, spentFiles };
}

function compositionFiles(
  fileCount: number,
  { listed: rows, spentHunks, spentFiles }: ReturnType<typeof changedFileRows>,
  limit: number,
): Rendered<"rows"> {
  if (fileCount === 0) return { text: section("Where it changed", "No files changed."), sizes: { rows: 0 } };
  // Keep measured placements first when space runs out, then restore file and hunk order.
  const visible = keepFirst(rows, limit, (row) => row.measured ? 0 : 1);
  const parts: string[] = [];
  if (visible.length > 0) {
    const lines = visible.map(({ path, where, added, removed }) => `| ${pipes(codeSpan(path))} | ${pipes(where)} | ${added} | ${removed} |`);
    parts.push(["| File | Where | + | − |", "| --- | --- | ---: | ---: |", ...lines].join("\n"),
      caption("Table", "Changed paths and hunk placements.", "`git diff -U0`, Graft source outlines, Markdown headings, and JSON and YAML key paths. File-only rows use `git diff --numstat`."));
  }
  if (spentHunks > 0) {
    parts.push(`${spentHunks} hunk${spentHunks === 1 ? "" : "s"} in ${spentFiles} file${spentFiles === 1 ? "" : "s"} ` +
      `${spentHunks === 1 ? "was" : "were"} not placed because the source hunk outline budget was spent.`);
  }
  const omitted = rows.length - visible.length;
  if (omitted > 0) parts.push(`${omitted} placement row${omitted === 1 ? "" : "s"} omitted to fit the report.`);
  const listing = details(`See placements for ${fileCount} changed file${fileCount === 1 ? "" : "s"}`, parts.join("\n\n"));
  return {
    text: section("Where it changed", spentHunks > 0 ? "Hunks are grouped by file." :
      "Hunks are grouped by file. Files without a hunk row show their file totals.",
      listing, "The receipt carries the full placement evidence and path list."),
    sizes: { rows: listing.length },
  };
}

const BEFORE_MERGE_LABEL: Record<BeforeMergeKind, string> = {
  contract: "Contract paths",
  migration: "Migration.",
  generated: "Generated files.",
  regenerate: "May need regenerating.",
};

/** Render Landing with visible path observations and before-merge hazards above the fold. */
export function renderLanding(l: Landing, budget: number = LANDING_BUDGET): string {
  return clamp(shrinkToFit({ rows: LANDING_ROWS_SHOWN }, (x) => landingSection(l, x.rows), budget).text, budget, "the landing section", true);
}

/** How many before-merge items and after-merge steps are written out before the rest are counted. */
const LANDING_ROWS_SHOWN = 50;

function landingSection(l: Landing, limit: number): Rendered<"rows"> {
  const before = l.before_merge;
  const after = l.after_merge;
  const note = before.unguarded
    ? `> [!NOTE]\n> ${evidenceText(before.unguarded_because)}`
    : "";
  const visible = before.items.slice(0, limit);
  const warnings = (l.unreadableDocuments ?? []).map((file) =>
    `> [!WARNING]\n> Could not read ${noMentions(codeSpan(file))} for after-merge instructions.`);
  const rows: string[] = [];
  for (const [kind, label] of [["version", "Version file"], ["flag", "Feature flag path"]] as const) {
    const matches = before.guards.filter((guard) => guard.kind === kind)
      .map(({ path }) => noMentions(codeSpan(path))).sort((a, b) => a.length - b.length);
    const first = matches[0];
    if (first === undefined) continue;
    const rest = matches.length - 1;
    rows.push(`- ${label} matched: ${first}${rest === 0 ? "" : ` and ${rest} more`}.`);
  }
  for (const item of visible) {
    const text = `**${BEFORE_MERGE_LABEL[item.kind]}** ${evidenceText(item.says)}`;
    if (item.kind === "migration" || item.kind === "regenerate") {
      warnings.push(`> [!WARNING]\n> ${text}`);
    } else {
      rows.push(`- ${text}`);
    }
  }
  const itemsLeft = before.items.length - visible.length;
  if (itemsLeft > 0) {
    rows.push(`- <sub>${itemsLeft} more before-merge item${itemsLeft === 1 ? "" : "s"} omitted to keep the comment under GitHub's ${REPORT_LIMIT}-character limit; the landing result line carries every one.</sub>`);
  }
  const steps = after.steps.slice(0, limit).map((step) =>
    `- [ ] ${evidenceText(step.step)} <sub>— ${codeSpan(step.file)} › ${evidenceText(step.heading)}</sub>`);
  const left = after.steps.slice(limit);
  if (left.length > 0) {
    const files = [...new Set(left.map((step) => step.file))].map((file) => codeSpan(file)).join(", ");
    steps.push(`- <sub>${left.length} more step${left.length === 1 ? "" : "s"} omitted to keep the comment under GitHub's ${REPORT_LIMIT}-character limit; read them in ${files} or in the landing result line.</sub>`);
  }
  const body = [
    rows.length === 0 ? "" : `### Before merge\n\n${rows.join("\n")}`,
    after.steps.length > 0 ? `### After merge\n\n${evidenceText(after.statement)}` : "",
    steps.join("\n"),
  ].filter((part) => part !== "").join("\n\n");
  if (body === "" && note === "" && warnings.length === 0) return { text: "", sizes: { rows: 0 } };
  return {
    text: section("Landing", "Changed paths can carry landing observations or declared steps.",
      note, ...warnings, body === "" ? "" : details("See landing observations", body),
      "Footprint checks documented path patterns and reads declared steps from repository files."),
    sizes: { rows: body.length + warnings.reduce((sum, warning) => sum + warning.length, 0) },
  };
}

// ---- blast radius (flyingrobots/footprint#9) ---------------------------------------------------

/**
 * The export-surface section of the comment. One section whatever the outcome: a list when
 * symbols moved, a sentence when none did, and the stated reason when graft could not answer —
 * an absent section would read like a clean one.
 *
 * The section is held to `budget` characters (flyingrobots/footprint#51): when the full rendering
 * is over it, the larger of the symbols table and the call-site tables is cut in half until it
 * fits, and every cut says how many rows it left out. `limits` is where that starts.
 *
 * `impact` is the posting agent's reading of the call sites (`--impact`, flyingrobots/footprint#59):
 * each table shows the supplied readings and names missing columns once under the table.
 */
export function blastRadius(
  exports: Exports,
  unanalysed: readonly UnsupportedLanguage[] = [],
  budget: number = REPORT_LIMIT,
  limits: BlastLimits = BLAST_LIMITS,
  impact?: ImpactIndex,
  codeowners?: Codeowners,
  testDeclarations?: TestDeclarations,
  contributions?: Contributions,
  targetIdentifiers?: TargetIdentifierMatches,
): string {
  const start = { symbols: limits.symbols, sites: limits.sites, languages: unanalysed.length, tests: 10 };
  return clamp(shrinkToFit(start,
    (l) => blastSections(exports, unanalysed, { ...limits, ...l }, impact, codeowners, testDeclarations, contributions, targetIdentifiers),
    budget).text, budget, "the blast-radius section", true);
}

function renderTargetIdentifiers(result: TargetIdentifierMatches | undefined, limit: number): string {
  if (result === undefined) return "";
  const basis = "Pinned target " + codeSpan(result.targetCommit) + ". Matches use whole-word identifier text.";
  if (result.status === "unavailable") {
    return details("See target identifier matches", basis + " " + evidenceText(result.reason?.reason ?? "The target scan was unavailable."));
  }
  const limitations = result.skippedFiles === 0 ? "" :
    result.skippedFiles + " target candidate files were skipped or only partly measured. " + evidenceText(result.reason?.reason ?? "");
  const total = result.symbols.reduce((sum, entry) => sum + entry.matches.length, 0);
  if (total === 0) {
    return details("See target identifier matches", [basis, "The scan found no matches in the files it read.", limitations].filter(Boolean).join("\n\n"));
  }
  const rows: string[] = [];
  for (const entry of result.symbols) {
    for (const site of entry.matches) {
      if (rows.length >= limit) break;
      const path = site.file.split("/").map((part) => encodeURIComponent(part).replace(/[()]/g, (char) => char === "(" ? "%28" : "%29")).join("/");
      const link = result.repository === null ? "—" :
        "[Open line](https://github.com/" + result.repository + "/blob/" + result.targetCommit + "/" + path + "#L" + site.line + ")";
      rows.push("| " + pipes(codeSpan(entry.symbol)) + " | " + pipes(codeSpan(site.file + ":" + site.line)) + " | " + link + " |");
    }
  }
  const table = rows.length === 0 ? "" : [
    "| Symbol | Target file and line | Source |",
    "| --- | --- | --- |",
    ...rows,
    "",
    caption("Table", "Identifier matches in the pinned target tree.", "Git tree candidate files and Footprint’s whole-word identifier scan at the target commit."),
  ].join("\n");
  const omitted = total - rows.length;
  return details("See target identifier matches", [basis, table, limitations,
    omitted === 0 ? "" : omitted + " additional measured target matches are in the blast-radius result.",
  ].filter(Boolean).join("\n\n"));
}

function codeownersNote(codeowners: Codeowners | undefined): string {
  switch (codeowners?.status) {
    case "available":
      return `Declared owners come from ${codeSpan(codeowners.source)} at the pinned base ${codeSpan(codeowners.base)}. GitHub account and team permissions were not checked.`;
    case "missing":
      return `No CODEOWNERS file at the pinned base ${codeSpan(codeowners.base)}.`;
    case "unavailable":
      return `Declared CODEOWNERS unavailable. ${evidenceText(codeowners.reason.reason)}`;
    default:
      return "";
  }
}

/** One rendering of the section at the given limits, with how much each trimmable part took. */
function blastSections(
  exports: Exports,
  unanalysed: readonly UnsupportedLanguage[],
  limits: BlastLimits & { readonly languages: number; readonly tests: number },
  impact: ImpactIndex | undefined,
  codeowners: Codeowners | undefined,
  testDeclarations: TestDeclarations | undefined,
  contributions: Contributions | undefined,
  targetIdentifiers: TargetIdentifierMatches | undefined,
): Rendered<"symbols" | "sites" | "languages" | "tests"> {
  const out: string[] = [];
  const languages = languageCoverage(unanalysed, limits.languages);
  const tests = renderTestDeclarations(testDeclarations, limits.tests);
  const exportCount = exports.available ? exports.surface.added.length : 0;
  const exportAdditions = exportCount === 0 ? "" :
    `Graft reported ${exportCount} addition${exportCount === 1 ? "" : "s"} to the export surface. The blast-radius result carries the full list.`;
  const removedNames = new Set(testDeclarations?.removed.map(({ path, name }) => `${path}\0${name}`));
  const newName = testDeclarations?.added.some(({ path, name }) => !removedNames.has(`${path}\0${name}`)) ?? false;
  const title = exportCount > 0 || newName ? "What it adds" : "Changed test declarations";
  const additions = exportAdditions === "" && tests === "" ? "" : section(title, exportAdditions, tests);
  const target = renderTargetIdentifiers(targetIdentifiers, limits.sites);
  const sizes = { symbols: 0, sites: target.length, languages: languages.detail.length, tests: tests.length };
  if (!exports.available) {
    out.push(
      `Export-surface diff unavailable (\`${exports.reason.code}\`): ${evidenceText(exports.reason.detail)}.`,
      "",
      FROM_GRAFT,
      "",
      languages.detail,
    );
    return {
      text: [section("Blast radius", "The export-surface comparison could not run.",
        languages.summary,
        codeownersNote(codeowners),
        details("See the unavailable evidence and language coverage", out.join("\n")),
        target,
        "The report cannot establish which exports changed."), additions].filter(Boolean).join("\n\n"),
      sizes,
    };
  }

  const s = exports.surface;
  const rows = [
    ...s.added.map((x) => ["added", x] as const),
    ...s.removed.map((x) => ["removed", x] as const),
    ...s.signatureChanged.map((x) => ["signature-changed", x] as const),
  ];
  const scan = s.callSiteScan;
  const opening = `**${s.added.length} added, ${s.removed.length} removed, ${s.signatureChanged.length} signature-changed exported symbols**` +
    ` · ${codeSpan(s.base)} → ${codeSpan(s.head)}` +
    (s.semverImpact === null ? "." : ` · \`graft struct exports\` reads this as a **${evidenceText(s.semverImpact)}** change.`);
  if (rows.length === 0) {
    out.push(details("See the export comparison", "No exported symbol was added, removed or re-signed."), "");
  } else {
    const head = scan.available
      ? "| Change | Symbol | File | Kind | Identifier matches | Signature |\n| --- | --- | --- | --- | ---: | --- |"
      : "| Change | Symbol | File | Kind | Signature |\n| --- | --- | --- | --- | --- |";
    // Past the limit the table keeps the symbols whose change matters most -- signature-changed,
    // then removed, then added -- and prints them in the order the full table would.
    const kept = keepFirst(rows, limits.symbols, ([change]) => (change === "signature-changed" ? 0 : change === "removed" ? 1 : 2));
    const body = kept.map(([change, x]) => {
      const counts = x.callSites === undefined ? undefined : callSiteCounts(x.callSites);
      const tally = counts === undefined ? "—" : `${counts.nonTest} non-test / ${counts.test} test`;
      return `| ${change} | ${pipes(codeSpan(x.symbol))} | ${pipes(codeSpan(x.file))} | ${x.kind === undefined ? "" : pipes(evidenceText(x.kind))} | ` +
        (scan.available ? `${tally} | ` : "") +
        `${cell(x.previousSignature === undefined ? x.signature : `${x.previousSignature} → ${x.signature ?? ""}`)} |`;
    });
    const left = rows.length - kept.length;
    const parts = body.length > 0 ? [[head, ...body].join("\n"), caption("Table", "Changes to the export surface reported by graft.", EXPORT_SOURCE)] : [];
    if (body.length > 0 && scan.available) {
      parts.push(scan.skipped.unreadable > 0
        ? "Identifier counts cover the readable files. Some tracked files could not be read."
        : "Identifier counts use the file classifier and include matching lines in declaring files.");
    }
    if (left > 0) {
      parts.push(
        `<sub>${left} more exported symbol${left === 1 ? "" : "s"} omitted (${kept.length} of ${rows.length} shown, signature-changed and removed first) ` +
          `to keep the comment under GitHub's ${REPORT_LIMIT}-character limit; the blast-radius result line carries every one.</sub>`,
      );
    }
    const block = details(`See exported symbols (${rows.length})`, parts.join("\n\n"));
    sizes.symbols = block.length;
    out.push(block, "");
  }

  // The call sites themselves, grouped by system: one table per system
  // (flyingrobots/footprint#11). Collapsed, because this is the longest part of the comment, and
  // stated when the scan could not run: an absent list would read as a symbol nothing calls.
  if (!scan.available) {
    out.push(details("See the unavailable identifier scan", `Call sites not listed (\`${scan.reason.code}\`): ${evidenceText(scan.reason.detail)}.`), "");
  } else if (rows.length > 0) {
    const siteRows = surfaceCallSiteRows(s);
    const groups = groupBySystem(siteRows);
    const total = rows.reduce((n, [, x]) => n + (x.callSites?.length ?? 0), 0);
    const heavy = heavySymbols(siteRows, limits.summariseAbove);
    const body = [
      ...(heavy.length > 0 ? [heavyTable(heavy, limits.summariseAbove, limits.sites, impact)] : []),
      ...groups.map((g) => systemTable(g, limits.sites, new Set(heavy.map((h) => h.symbol)), impact, codeowners?.status === "available" ? codeowners.files : undefined, contributions)),
      ...unreferenced(rows.map(([, x]) => x), limits.sites),
    ].join("\n\n");
    const attribution = impact !== undefined && IMPACT_FIELDS.slice(2).some((field) => body.includes(`| ${IMPACT_COLUMNS[field]} |`))
      ? caption("Listing", "Behaviour readings in the call-site tables.",
        "Readings supplied by the posting agent through `--impact`.")
      : "";
    const summary =
      `Call sites by system (${total} across ${groups.length} system${groups.length === 1 ? "" : "s"}, ` +
      `${scan.filesScanned} scanned file${scan.filesScanned === 1 ? "" : "s"}) are listed below`;
    const block = details(summary, [body, attribution].filter(Boolean).join("\n\n"));
    sizes.sites += block.length;
    out.push(block, "");
  }

  const mentions = addedExportMentions(s);
  if (mentions !== undefined && mentions.status !== "available") {
    out.push("The identifier scan could not establish which added exports have no matches in other non-test files.", "");
  } else if (mentions !== undefined) {
    const unmatched = mentions.symbols.filter(({ nonTestLines }) => nonTestLines === 0);
    const displayed = unmatched.slice(0, limits.symbols);
    const lines = displayed.map(({ symbol, file, testLines }) =>
      `| ${pipes(codeSpan(symbol))} | ${pipes(codeSpan(file))} | ${testLines} |`);
    if (unmatched.length > 0) {
      const table = lines.length === 0 ? "" : [
        "| Added export | Declaring file | Matching test lines |",
        "| --- | --- | ---: |",
        ...lines,
      ].join("\n");
      const omitted = displayed.length === unmatched.length ? ""
        : `${unmatched.length - displayed.length} more rows in the blast-radius result.`;
      const block = details("Added exports with no non-test matches outside their declaring files",
        [table, omitted, "Whole-word matches in tracked non-binary files of the working tree. The counts exclude the declaring file."].filter(Boolean).join("\n\n"));
      sizes.symbols += block.length;
      out.push(block, "");
    }
  }

  const method = [FROM_GRAFT];
  if (scan.available) {
    const detail = (s.workspace?.packages.length ?? 0) > 0 ? WORKSPACE_SYSTEM_RULE_DETAIL : SYSTEM_RULE_DETAIL;
    method.push(FROM_SCAN, `**The grouping.** ${detail} **The mitigations.** ${MITIGATION_RULE}`);
    const unavailable = s.workspace?.unavailable.length ?? 0;
    if (unavailable > 0) {
      method.push(`Workspace grouping could not use ${unavailable} manifest${unavailable === 1 ? "" : "s"}. The receipt lists the paths and reasons.`);
    }
  }
  if (impact !== undefined && scan.available && rows.length > 0) method.push(IMPACT_NOTE);
  if (contributions?.unavailable !== undefined) {
    method.push("Contribution history unavailable. " + evidenceText(contributions.unavailable.reason));
  } else if (contributions?.baseCommit != null) {
    const unavailable = [...contributions.files.values()].filter((file) => file.unavailable !== undefined).length;
    method.push("File authors come from rename-following Git history at " + codeSpan(contributions.baseCommit)
      + ". Last line contributors come from Git blame on unchanged lines aligned to that base. Bot identities and revisions listed in the base ignore-revisions file are skipped."
      + (unavailable === 0 ? "" : " Contribution history was unavailable for " + unavailable + " files. See the blast-radius result for the reasons."));
  }
  method.push(languages.detail);
  out.push(details("See the scan method and language coverage", method.join("\n\n")));
  const text = section("Blast radius", opening,
    scan.available ? "" : "Call sites not listed. See the scan details for the reason.",
    languages.summary, codeownersNote(codeowners), out.join("\n"), target,
    "The export comparison lists structural evidence for the evaluated range.");
  return { text: [text, additions].filter((part) => part !== "").join("\n\n"), sizes };
}

/**
 * The first `limit` items by `priority` (lower first, ties by position), returned in their
 * original order, so a cut table reads like the full one with rows missing rather than reordered.
 */
function keepFirst<T>(items: readonly T[], limit: number, priority: (item: T) => number): T[] {
  if (items.length <= limit) return [...items];
  const chosen = items
    .map((item, index) => ({ index, p: priority(item) }))
    .sort((a, b) => a.p - b.p || a.index - b.index)
    .slice(0, Math.max(0, limit))
    .map((x) => x.index)
    .sort((a, b) => a - b);
  return chosen.map((i) => items[i]!);
}

/** A symbol with more call sites than the summarising threshold, and what it comes to per system. */
interface HeavySymbol {
  readonly symbol: string;
  readonly total: number;
  readonly bySystem: ReadonlyMap<string, number>;
  /** Call sites whose mitigation is not `None needed`: the ones the skill asks a reader to check. */
  readonly needLook: number;
}

function heavySymbols(rows: readonly SystemRow[], above: number): HeavySymbol[] {
  if (!Number.isFinite(above)) return [];
  const by = new Map<string, { total: number; bySystem: Map<string, number>; needLook: number }>();
  for (const r of rows) {
    const e = by.get(r.symbol) ?? { total: 0, bySystem: new Map<string, number>(), needLook: 0 };
    e.total += 1;
    e.bySystem.set(r.site.system, (e.bySystem.get(r.site.system) ?? 0) + 1);
    if (r.site.mitigation !== NONE_NEEDED) e.needLook += 1;
    by.set(r.symbol, e);
  }
  return [...by.entries()]
    .filter(([, e]) => e.total > above)
    .map(([symbol, e]) => ({ symbol, ...e }))
    .sort((a, b) => b.total - a.total || a.symbol.localeCompare(b.symbol));
}

// Decide on each optional column from the displayed rows. A supplied value that happens
// to spell "Unavailable" or "not assessed" is still evidence.
function callSiteColumns(count: number, unit: "call site" | "symbol") {
  const unavailable: string[] = [];
  const unassessed: string[] = [];
  function include(label: string, present: boolean, missing: "Unavailable" | typeof NOT_ASSESSED) {
    if (!present) (missing === "Unavailable" ? unavailable : unassessed).push(label);
    return present;
  }
  function note() {
    if (!count || !(unavailable.length || unassessed.length)) return "";
    const parts = [`${count} shown ${unit}${count === 1 ? "" : "s"}.`];
    if (unavailable.length) parts.push(`${unavailable.join(", ")} — Unavailable.`);
    if (unassessed.length) parts.push(`${unassessed.join(", ")} — ${NOT_ASSESSED}.`);
    return parts.join(" ");
  }
  return { include, note };
}

function displayedImpactFields(impact: ImpactIndex | undefined) {
  if (impact === undefined) return [];
  return IMPACT_FIELDS.filter((field) => field === "impact" || field === "dataFlow" ||
    impact.entries.some((entry) => entry[field] !== undefined));
}

/**
 * The symbols too widely matched to list: one row each, with the count per system. A name such as
 * `type` is a whole-word match in nearly every file, so its sites are not evidence of reach; the
 * count says so, and the result line still carries every site.
 */
function heavyTable(heavy: readonly HeavySymbol[], above: number, limit: number, impact: ImpactIndex | undefined): string {
  const shown = heavy.slice(0, Math.max(0, limit));
  const optional = callSiteColumns(shown.length, "symbol");
  const summaries = shown.map((h) => ({
    h, systems: [...h.bySystem.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([system, count]) => ({ system, count, assessment: impact?.forSystem(h.symbol, system) })),
  }));
  const fields = displayedImpactFields(impact).filter((field) => optional.include(IMPACT_COLUMNS[field],
    summaries.some(({ systems }) => systems.some(({ assessment }) => assessment?.[field] !== undefined)), NOT_ASSESSED));
  const rows = summaries.map(({ h, systems }) => {
    const per = systems.map(({ system, count }) => `${pipes(codeSpan(system))} ${count}`).join(", ");
    // A summarised symbol is assessed per system: one line per system it is called in.
    const row = `| ${pipes(codeSpan(h.symbol))} | ${h.total} | ${per} | ${h.needLook} |`;
    if (!fields.length) return row;
    const assessed = fields.map((field) =>
      systems.map(({ system, assessment }) => `${pipes(codeSpan(system))}: ${cellText(assessment?.[field] ?? NOT_ASSESSED)}`).join("<br>"));
    return `${row} ${assessed.join(" | ")} |`;
  });
  const out = [
    `**Symbols with more than ${above} call sites** — counted by system instead of listed, because a name that common matches whole-word almost anywhere. The result line carries every site.`,
  ];
  const columns = ["Symbol", "Call sites", "By system", "Not `None needed`"];
  columns.push(...fields.map((field) => IMPACT_COLUMNS[field]));
  const head = `| ${columns.join(" | ")} |\n| ${columns.map((_, index) => index === 1 || index === 3 ? "---:" : "---").join(" | ")} |`;
  if (rows.length > 0) out.push("", `${head}\n${rows.join("\n")}`, "", caption("Table", "Identifier matches counted by system.", IDENTIFIER_SOURCE));
  if (optional.note()) out.push("", `<sub>${optional.note()}</sub>`);
  const left = heavy.length - shown.length;
  if (left > 0) {
    out.push("", `<sub>${left} more symbol${left === 1 ? "" : "s"} with more than ${above} call sites omitted; the blast-radius result line carries every one.</sub>`);
  }
  return out.join("\n");
}

/**
 * How many call sites of one symbol are spelled out inside one system's table before the comment
 * just says how many more there are. The result line carries every one of them; this is a
 * pull-request comment, and a symbol with four hundred call sites would bury everything else in
 * it. The remainder is a sentence under the table rather than a row, because a row with nothing in
 * its mitigation cell is exactly the padded row flyingrobots/footprint#11 forbids.
 */
const CALL_SITES_SHOWN = 20;

/** How many symbols one system's table names a capped remainder for, before counting the rest together. */
const NOTES_SHOWN = 10;

/**
 * One system, one table: a row per call site, each with the mitigation its basis derived. Symbols
 * in `skip` are the summarised ones and have no row here. At most `limit` rows are written; the
 * ones with a mitigation other than `None needed` are kept first, and the rest are counted.
 */
function ownerCell(owners: readonly string[]): string {
  return owners.length === 0 ? "—" : owners.map((owner) => pipes(codeSpan(owner))).join(", ");
}

function systemTable(group: SystemGroup, limit: number, skip: ReadonlySet<string>, impact: ImpactIndex | undefined, owners: ReadonlyMap<string, readonly string[]> | undefined, contributions?: Contributions): string {
  const columns = ["Symbol", "Call site", "Mitigation"];
  if (owners !== undefined) columns.push("Declared owners");
  const candidates: SystemRow[] = [];
  const elided = new Map<string, number>();
  let symbol: string | null = null;
  let shown = 0;
  let summarised = 0;
  for (const row of group.rows) {
    if (skip.has(row.symbol)) {
      summarised += 1;
      continue;
    }
    if (row.symbol !== symbol) {
      symbol = row.symbol;
      shown = 0;
    }
    shown += 1;
    if (shown <= CALL_SITES_SHOWN) candidates.push(row);
    else elided.set(row.symbol, (elided.get(row.symbol) ?? 0) + 1);
  }
  const kept = keepFirst(candidates, limit, (r) => (r.site.mitigation === NONE_NEEDED ? 1 : 0));
  const optional = callSiteColumns(kept.length, "call site");
  const sites = kept.map((row) => {
    const file = contributions?.files.get(row.site.file);
    const line = file?.lines.get(row.site.line);
    const unavailable = file?.unavailable !== undefined || contributions?.unavailable !== undefined;
    return {
      row,
      author: file?.fileAuthor ?? (unavailable ? undefined : "None"),
      contributor: line?.contributor ?? (unavailable || line?.baseLine != null ? undefined : "None"),
      assessment: impact?.forRow(row.symbol, row.site.system, row.site.file),
    };
  });
  const showAuthor = contributions !== undefined && optional.include("File author", sites.some((s) => s.author !== undefined), "Unavailable");
  const showContributor = contributions !== undefined && optional.include("Last line contributor", sites.some((s) => s.contributor !== undefined), "Unavailable");
  if (showAuthor) columns.push("File author");
  if (showContributor) columns.push("Last line contributor");
  const fields = displayedImpactFields(impact).filter((field) => optional.include(IMPACT_COLUMNS[field],
    sites.some(({ assessment }) => assessment?.[field] !== undefined), NOT_ASSESSED));
  columns.push(...fields.map((field) => IMPACT_COLUMNS[field]));
  const head = `| ${columns.join(" | ")} |\n| ${columns.map(() => "---").join(" | ")} |`;
  const body = sites.map(({ row, author, contributor, assessment }) => {
    const cells = [pipes(codeSpan(row.symbol)), pipes(codeSpan(`${row.site.file}:${row.site.line}`)), pipes(mitigationCell(row))];
    if (owners !== undefined) cells.push(ownerCell(owners.get(row.site.file) ?? []));
    if (showAuthor) cells.push(cellText(author ?? "Unavailable"));
    if (showContributor) cells.push(cellText(contributor ?? "Unavailable"));
    cells.push(...fields.map((field) => cellText(assessment?.[field] ?? NOT_ASSESSED)));
    return `| ${cells.join(" | ")} |`;
  });
  const title = `**${codeSpan(group.system)}** — ${group.rows.length} call site${group.rows.length === 1 ? "" : "s"}`;
  const notes: string[] = [];
  if (optional.note()) notes.push(optional.note());
  if (owners !== undefined && summarised > 0) {
    const grouped = [...new Set(group.rows.filter((row) => skip.has(row.symbol)).flatMap((row) => owners.get(row.site.file) ?? []))].sort();
    const shownOwners = grouped.slice(0, Math.min(10, limit));
    const omittedOwners = grouped.length - shownOwners.length;
    const more = omittedOwners === 0 ? "" : ` ${omittedOwners} more declared owner${omittedOwners === 1 ? "" : "s"} in the result.`;
    notes.push(`Declared owners for the files of summarised matches: ${ownerCell(shownOwners)}.${more}`);
  }
  // One note per capped symbol, up to NOTES_SHOWN of them and never more than the row limit; the
  // symbols past that are counted together, so the total of omitted sites stays exact.
  const all = [...elided.entries()];
  const noted = all.slice(0, Math.max(0, Math.min(limit, NOTES_SHOWN)));
  const rest = noted.map(([sym, n]) => `…and ${n} more for ${codeSpan(sym)}`);
  const more = all.slice(noted.length);
  if (more.length > 0) {
    const sites = more.reduce((n, [, c]) => n + c, 0);
    rest.push(`…and ${sites} more call site${sites === 1 ? "" : "s"} for ${more.length} more symbol${more.length === 1 ? "" : "s"}`);
  }
  if (rest.length > 0) notes.push(`${rest.join(", ")}; the result line carries every one.`);
  if (summarised > 0) notes.push(`${summarised} call site${summarised === 1 ? "" : "s"} here belong to the symbols counted above rather than listed.`);
  const left = candidates.length - kept.length;
  if (left > 0) {
    const look = candidates.filter((r) => r.site.mitigation !== NONE_NEEDED).length - kept.filter((r) => r.site.mitigation !== NONE_NEEDED).length;
    notes.push(
      `${left} more call site${left === 1 ? "" : "s"} in this system omitted (${look} of them with a mitigation other than \`${NONE_NEEDED}\`) ` +
        `to keep the comment under GitHub's ${REPORT_LIMIT}-character limit; the blast-radius result line carries every one.`,
    );
  }
  return [title, "", ...(body.length > 0 ? [head, ...body, "", caption("Table", "Identifier matches listed for this system.", owners === undefined ? IDENTIFIER_SOURCE : `${IDENTIFIER_SOURCE} Declared owners use CODEOWNERS from the pinned comparison base.`)] : []), ...(notes.length === 0 ? [] : ["", `<sub>${notes.join(" ")}</sub>`])].join("\n");
}

/**
 * The symbols with no call site at all. They belong to no system, so no table holds them, and
 * leaving them out would read as a symbol that was never looked up — which is a different claim
 * from one nothing references.
 */
function unreferenced(symbols: readonly ExportedSymbol[], limit: number): string[] {
  const none = symbols.filter((x) => x.callSites !== undefined && x.callSites.length === 0).map((x) => codeSpan(x.symbol));
  const missing = symbols.filter((x) => x.callSites === undefined).map((x) => codeSpan(x.symbol));
  const names = (all: readonly string[]): string => {
    const shown = all.slice(0, Math.max(0, limit));
    const left = all.length - shown.length;
    if (left === 0) return shown.join(", ");
    return `${shown.length > 0 ? `${shown.join(", ")} and ` : ""}${left} more omitted (the blast-radius result line names every one)`;
  };
  const out: string[] = [];
  if (none.length > 0) out.push(`<sub>No call site found in the tracked files for ${names(none)}.</sub>`);
  if (missing.length > 0) out.push(`<sub>Not scanned, and so in no system: ${names(missing)}. The scan carries no entry for them.</sub>`);
  return out;
}

/**
 * A row's mitigation as the --human table shows it. The result line carries the sentence verbatim
 * (a shipped contract); here the system named in it, a path's first directory read verbatim from
 * git, is written as a code span so it cannot leave its cell or its line (flyingrobots/footprint#66).
 */
function mitigationCell(row: SystemRow): string {
  const m = row.site.mitigation;
  if (m !== mitigationFor("other_system", row.site.system)) return m;
  return `Call site in ${codeSpan(row.site.system)}, outside the changed file.`;
}

/** A table cell cannot carry a pipe. Mitigations are derived from paths, which may hold one. */
function pipes(text: string): string {
  return text.replace(/\|/g, "\\|");
}


const FROM_SCAN =
  "Call sites are footprint's own whole-word identifier scan, not graft's: every whole-word occurrence of the name in the tracked, non-binary files of the working tree (`grep -w`'s boundary -- a letter, digit or underscore in any script). It counts the declaration itself and a mention in a comment, a string or prose, and it cannot see a call through dynamic dispatch or a re-export under another name. Evidence to check, not a call graph.";

/**
 * The languages this change could not have been symbol-analysed in, independent of whether graft
 * itself ran: present whether the exports section above succeeded, failed, or was unavailable
 * (flyingrobots/footprint#12).
 */
function languageCoverage(unanalysed: readonly UnsupportedLanguage[], limit: number): { summary: string; detail: string } {
  if (unanalysed.length === 0) {
    return {
      summary: "",
      detail: "Every changed source file was in a language footprint recognises graft's grammars can parse.",
    };
  }
  const total = unanalysed.reduce((n, u) => n + u.count, 0);
  const count = `${total} changed file${total === 1 ? "" : "s"} in unanalysed language${unanalysed.length === 1 ? "" : "s"}`;
  const shown = unanalysed.slice(0, limit);
  const left = unanalysed.length - shown.length;
  const byExtension = shown.map((u) => `${u.count} ${codeSpan(u.extension)}`).join(", ");
  const omission = left === 0 ? "" : `${left} more language group${left === 1 ? "" : "s"} omitted. The blast-radius result carries them all.`;
  return { summary: `${count}.`, detail: [byExtension === "" ? "" : `**${count}:** ${byExtension}.`, omission].filter((line) => line !== "").join(" ") };
}

const FROM_GRAFT =
  "Graft’s export surface includes fields in config and lock files.";
const EXPORT_SOURCE = "`graft struct exports --json` (`graft.cli.struct_exports` 1.0.0). Identifier counts, when shown, come from Footprint’s whole-word scan.";
const IDENTIFIER_SOURCE = "Footprint’s whole-word scan of tracked, non-binary working-tree files.";

/** A signature is verbatim in the result; a table cell cannot carry its newlines or pipes. */
function cell(signature: string | undefined): string {
  if (signature === undefined) return "";
  return `\`${signature.replace(/\s+/g, " ").replace(/\|/g, "\\|").trim()}\``;
}

/**
 * The cross-pull-request section of the comment, rendered from the same record the
 * `footprint.overlap` result carries. It is its own section with its own provenance note, so the
 * composition section above stays exactly what it was.
 */
export function renderOverlap(o: Overlap, budget: number = REPORT_LIMIT, merged?: MergedTarget, linked?: LinkedIssues, issueMentions?: IssueMentionSearch, contacts?: PullContacts, timeline?: PullTimeline, newUses?: NewUses, driftOnly?: ReadonlyMap<number, readonly string[]>, measure: (text: string) => number = text => text.length, usage?: RemoteUsage): string {
  let reads = "";
  if (usage && (usage.refused || usage.failed || linked?.status === "partial" || linked?.status === "unavailable" ||
    issueMentions?.status === "partial" || issueMentions?.status === "unavailable")) {
    const counts = Object.entries(usage.counts).map(([name, count]) => name + " " + count).join(", ");
    const note = `\n\n**Remote reads** · ${usage.used} of ${usage.limit} used. ${counts}. ` +
      (usage.refused ? "Some reads were skipped to stay within the allowance." : "Some remote evidence was unavailable.");
    const size = Math.max(note.length, measure(note));
    if (size < budget / 2) {
      reads = note;
      budget -= size;
    }
  }
  const summarized = reads !== "" && usage?.refused === true;
  const mergedReasons = summarized && merged?.reason?.code === "gh.budget_spent"
    ? merged.otherLimitations ?? [] : merged?.reason ? [merged.reason] : [];
  const ordered = o.available ? { ...o, overlapping: [...o.overlapping].sort((a, b) =>
    overlapPriority(a) - overlapPriority(b) || a.number - b.number) } : o;
  const alertBudget = Math.min(1100, Math.floor(budget / 2));
  const alert = !ordered.available ? "" : clamp(shrinkToFit({ peers: 4 }, ({ peers }) => {
    const { text } = overlapCallout(ordered, peers, driftOnly);
    return { text, sizes: { peers: text.length } };
  }, alertBudget).text, alertBudget, "the intersecting pull request alert", true);
  const sectionBudget = Math.max(0, budget - (alert === "" ? 0 : alert.length + 2));
  const timelineBudget = Math.floor(sectionBudget / 3);
  const timelineText = timeline === undefined ? "" : clamp(
    shrinkToFit({ pulls: 12 }, ({ pulls }) => renderTimeline(timeline, pulls), timelineBudget).text,
    timelineBudget, "the intersecting work timeline", true,
  );
  const timelineSize = timelineText === "" ? 0 : timelineText.length + 2;
  const showMerged = merged !== undefined && (merged.status !== "complete" || merged.pullRequests.length > 0);
  const showLinked = linked !== undefined && (linked.status !== "available" || linked.issues.length > 0);
  const showMentions = issueMentions !== undefined && (issueMentions.status !== "available" ||
    issueMentions.terms.some(({ status, issues }) => status !== "available" || issues.length > 0));
  const supplements = [showMerged ? merged : undefined, showLinked ? linked : undefined,
    showMentions ? issueMentions : undefined, contacts, newUses].filter((part) => part !== undefined).length;
  const supplementBudget = Math.floor((sectionBudget - timelineSize) / Math.max(3, supplements * 2));
  const issueBudget = supplementBudget;
  const issueText = !showMentions ? "" : clamp(
    shrinkToFit({ terms: 12, issues: 6 }, ({ terms, issues }) => renderIssueMentions(issueMentions, terms, issues, summarized), supplementBudget).text,
    supplementBudget, "open issue mentions", true,
  );
  const linkedBudget = supplementBudget;
  const linkedText = !showLinked ? "" : clamp(
    shrinkToFit({ issues: 12 }, ({ issues }) => renderLinkedIssues(linked, issues, summarized), linkedBudget).text,
    linkedBudget, "issues linked by pull requests", true,
  );
  const contactText = contacts === undefined ? "" : clamp(
    shrinkToFit({ pulls: 12, paths: 4 }, ({ pulls, paths }) => renderPullContacts(contacts, pulls, paths), supplementBudget).text,
    supplementBudget, "pull request roles", true,
  );
  const mergedBudget = supplementBudget;
  const mergedText = !showMerged ? "" : clamp(
    shrinkToFit({ paths: 5, pulls: 12 }, (limits) => renderMergedTarget(merged, limits, mergedReasons), mergedBudget).text,
    mergedBudget,
    "merged pull requests on the target",
    true,
  );
  const newUsesText = newUses === undefined ? "" : clamp(
    shrinkToFit({ hits: 12, unavailable: 8 }, (limits) => renderNewUses(newUses, limits, summarized), supplementBudget).text,
    supplementBudget, "added-line export name matches", true,
  );
  const occupied = [mergedText, issueText, linkedText, contactText, timelineText, newUsesText].filter(Boolean).reduce((total, part) => total + part.length + 2, 0);
  const remaining = Math.max(0, sectionBudget - occupied);
  // A name match can separate two PRs only when both entered the wave plan.
  const placed = new Set(o.available && newUses ? o.waves.flatMap(wave => wave.pullRequests) : []);
  const includesNameEdges = o.available && o.self !== null && newUses?.waveSubject === o.self &&
    placed.has(o.self) && newUses.hits.some(hit => hit.number !== o.self && placed.has(hit.number));
  const full = shrinkToFit({ pulls: PULLS_SHOWN }, ({ pulls }) => overlapSection(ordered, pulls, includesNameEdges, summarized), remaining);
  if (ordered.available && full.text.length > remaining && (ordered.overlapping.length > 0 ||
    ordered.undetermined.length > 0 || includesNameEdges || subjectPeers(ordered).size > 0)) {
    // Preserve complete values for the output boundary's whole-value redaction.
    const causes = (failures: readonly (Failure | undefined)[]): string => {
      const distinct = new Map<string, string>();
      for (const failure of failures) {
        if (failure && !(summarized && sharedRefusal(failure.code))) distinct.set(failure.code, failure.reason);
      }
      if (!distinct.size) return "";
      const labels = [...distinct].map(([code, reason]) => distinct.size === 1 && reason.length <= 160
        ? evidenceText(reason) : codeSpan(code));
      return " — " + labels.join(", ");
    };
    const note = (label: string, brief: string, failures: readonly (Failure | undefined)[],
      status?: "available" | "complete" | "partial" | "unavailable", suffix = ""): OverlapNote => ({
      status: !status && failures.some(Boolean) ? brief : label + suffix,
      detail: label + causes(failures) + suffix, brief,
      priority: status === "unavailable" ? 0 : status === "partial" || suffix || failures.some(Boolean) ? 1 : 2,
    });
    const roleLimits = [
      contacts?.pulls.some(p => p.author === null) ? "author unavailable" : "",
      contacts?.pulls.some(p => p.requestedReviewers === null) ? "reviewers unavailable" : "",
      contacts?.pulls.some(p => p.reviewersTruncated) ? "reviewer list truncated" : "",
    ].filter(Boolean);
    const rolesIncomplete = contacts && (roleLimits.length > 0 || contacts.ownership.status === "unavailable"
      || contacts.pulls.some(p => p.unavailable));
    const roleCount = contacts?.pulls.length ?? 0;
    const timelineStatus = timeline?.unavailable.length ? timeline.pulls.length ? "partial" : "unavailable" : undefined;
    const summaries = [
      showLinked ? note(`Linked issues (${linked.status})`, `Issues ${linked.limitReached && linked.status === "available" ? "limited" : linked.status}`, [
        ...(linked.unavailablePullRequests ?? []).map(p => p.reason), ...linked.issues.map(issue => issue.unavailable),
      ], linked.status, linked.limitReached ? " (limit reached)" : "") : undefined,
      showMentions ? note(`Issue mentions (${issueMentions.status})`, `Mentions ${issueMentions.status}`, [
        issueMentions.reason, ...issueMentions.terms.map(term => term.reason),
      ], issueMentions.status) : undefined,
      contacts ? note(rolesIncomplete ? "Roles incomplete" : `Roles for ${roleCount} pull request${roleCount === 1 ? "" : "s"}`,
        rolesIncomplete ? "Roles incomplete" : `Roles for ${roleCount} PR${roleCount === 1 ? "" : "s"}`,
        [contacts.ownership.reason, ...contacts.pulls.map(p => p.unavailable)],
        rolesIncomplete ? "partial" : "available", roleLimits.length ? ` (${roleLimits.join(", ")})` : "") : undefined,
      timeline ? note(timelineStatus ? `Timeline ${timelineStatus}` : `Timeline for ${timeline.pulls.length} pull requests`,
        timelineStatus ? `Timeline ${timelineStatus}` : `Timeline for ${timeline.pulls.length} PRs`,
        timeline.unavailable.map(p => p.reason), timelineStatus) : undefined,
      showMerged ? note(`Merged comparisons (${merged.status})`, `Merged ${merged.status}`, mergedReasons, merged.status) : undefined,
      newUses ? note(`${newUses.hits.length} added-line matches, ${newUses.unavailable.length} unavailable`,
        newUses.unavailable.length ? `${newUses.unavailable.length} match checks unavailable` : `${newUses.hits.length} matches`,
        newUses.unavailable) : undefined,
    ].filter(entry => entry !== undefined);
    return compactOverlap(ordered, budget, summaries, includesNameEdges, measure, summarized, driftOnly) + reads;
  }
  const open = clamp(full.text, remaining, "the overlap section", true);
  return [alert, open, newUsesText, timelineText, linkedText, issueText, contactText, mergedText].filter((part) => part !== "").join("\n\n") + reads;
}

function sharedRefusal(code: string): boolean {
  return code === "gh.budget_spent" || code === "gh.remote_budget_spent";
}

function renderNewUses(result: NewUses, limits: { readonly hits: number; readonly unavailable: number }, summarized: boolean): Rendered<"hits" | "unavailable"> {
  const hits = result.hits.slice(0, limits.hits).map(({ number, file, line, symbol }) =>
    `- #${number} · ${codeSpan(file + ":" + line)} · ${codeSpan(symbol)}`);
  const unavailable = result.unavailable.slice(0, limits.unavailable).map(({ number, code, reason }) =>
    `- #${number} · ${summarized && sharedRefusal(code) ? "Patch unavailable" : evidenceText(reason)}`);
  const omittedHits = result.hits.length - hits.length;
  const omittedPulls = result.unavailable.length - unavailable.length;
  const scope = `${result.scanned.length} PR diffs fully scanned. ${result.requestsAttempted} of ${result.requestLimit} patch requests attempted. The scan accepts up to ${result.maxPatchBytes} bytes per diff.`;
  const text = [
    scope,
    "Whole-word matches in added lines from `gh pr diff` for names this change removes or re-signs. The evidence shows lexical mentions. A match can separate the two pull requests in the proposed waves when the listing confirms the evaluated head.",
    ...(result.listingTruncated ? ["GitHub’s open PR list reached its limit. Other PRs may be outside the scan."] : []),
    ...(result.possibleSubjects.length > 1 ? ["Multiple PRs matched the evaluated head. The scan excluded those candidates and their numbers are in the overlap result."] : []),
    ...(hits.length > 0 ? [hits.join("\n")] : []),
    ...(omittedHits > 0 ? [`${omittedHits} more matches in the overlap result.`] : []),
    ...(unavailable.length > 0 ? ["**PR diffs with incomplete or unavailable evidence**", unavailable.join("\n")] : []),
    ...(omittedPulls > 0 ? [`${omittedPulls} more PRs with incomplete or unavailable evidence in the overlap result.`] : []),
  ].join("\n\n");
  return { text: details("See added-line export name matches", text), sizes: {
    hits: hits.join("\n").length, unavailable: unavailable.join("\n").length,
  } };
}

export function renderConfigurationEvidence(result: ConfigurationEvidence, budget: number): string {
  function render({ names }: { names: number }): Rendered<"names"> {
    const tableRows = result.names.slice(0, names).map((row) => {
      const reading = row.reads.slice(0, 4).map(({ path, line }) => codeSpan(path + ":" + line)).join(", ");
      const readNote = row.reads.length <= 4 ? "" : " and " + (row.reads.length - 4) + " more";
      const mentions = row.mentions.files.slice(0, 5).map(codeSpan).join(", ");
      const mentionNote = row.mentions.files.length <= 5 ? "" : " and " + (row.mentions.files.length - 5) + " more";
      const mentionLabel = row.mentions.status === "unavailable" ? "Mention lookup unavailable" :
        row.mentions.status === "partial" ? (mentions === "" ? "Mention lookup partial" : mentions + mentionNote + " (partial)") :
          mentions === "" ? "Mentioned nowhere else" : mentions + mentionNote;
      const novelty = row.novelty === "new" ? "" : " (base unconfirmed)";
      return "| " + pipes(codeSpan(row.name)) + " | " + (row.kind === "environment" ? "Environment variable" : "Long flag") +
        novelty + " | " + pipes(reading + readNote) + " | " + pipes(mentionLabel) + " |";
    });
    const parts: string[] = [];
    if (tableRows.length > 0) parts.push([
      "| Name | Kind | Added reads or definitions | Other tracked mention paths |",
      "| --- | --- | --- | --- |", ...tableRows, "",
      caption("Table", "Configuration names on added source lines.", "Supported literal patterns on pinned Git hunks, a base scan for the same patterns, and whole-word matches in pinned tracked text."),
    ].join("\n"));
    if (result.limitations.length > 0) parts.push("Some evidence was unavailable. The configuration result names the affected stages and paths.");
    if (tableRows.length < result.names.length) parts.push("More names are in the configuration result.");
    return { text: details("See configuration names", parts.join("\n\n")), sizes: { names: tableRows.join("\n").length } };
  }
  return clamp(shrinkToFit({ names: 12 }, render, budget).text, budget, "configuration names", true);
}

function renderTimeline(timeline: PullTimeline, limit: number): Rendered<"pulls"> {
  const chart = pullTimelineChart(timeline, limit);
  const omitted = timeline.pulls.length - Math.min(timeline.pulls.length, limit);
  const notes: string[] = [];
  if (chart !== "") notes.push(
    "```mermaid\n" + chart + "\n```",
    "The axis uses your browser time. Open bars end at the saved evaluation time. Stack order markers indicate branch dependencies. Very short merged spans may appear as a merge marker.",
    caption("Figure", "When intersecting pull requests were open.", "GitHub pull request opening and merge times, verified stack branches, and the saved evaluation time."),
  );
  const merged = timeline.pulls.slice(0, limit).flatMap(({ number, openedAt, mergedAt }) =>
    mergedAt === null ? [] : ["| #" + number + " | " + openedAt + " | " + mergedAt + " |"]);
  if (merged.length > 0) notes.push([
    "| Pull request | Opened (UTC) | Merged (UTC) |",
    "| --- | --- | --- |", ...merged, "",
    caption("Table", "Exact timestamps for displayed merges.", "GitHub pull request opening and merge times."),
  ].join("\n"));
  if (timeline.unavailable.length > 0) notes.push(
    "Usable dates were unavailable for " + timeline.unavailable.slice(0, 5).map(({ number }) => "#" + number).join(", ") +
    (timeline.unavailable.length > 5 ? " and " + (timeline.unavailable.length - 5) + " more" : "") + ". See the overlap result for the reasons.",
  );
  if (omitted > 0) notes.push("Measured dates for " + omitted + (omitted === 1 ? " more pull request are" : " more pull requests are") + " in the overlap result.");
  return { text: details("See when intersecting work was open", notes.join("\n\n")), sizes: { pulls: chart.length } };
}

export function renderDependencyRegistry(result: DependencyRegistryResult, budget: number): string {
  const byRelease = new Map<string, DependencyRegistryResult["packages"][number][]>();
  for (const row of result.packages) {
    const key = [row.registry, row.name, row.locked?.version ?? row.requested].join("\0");
    const group = byRelease.get(key) ?? [];
    if (group.length === 0) byRelease.set(key, group);
    group.push(row);
  }
  function render({ packages }: { packages: number }): Rendered<"packages"> {
    const rows = [...byRelease.values()].slice(0, packages).flatMap((group) => {
      const row = group[0];
      if (row === undefined) return [];
      const version = row.locked === undefined ? "Unavailable" : codeSpan(row.locked.version);
      const details = group.flatMap(({ facts }) => facts.map(({ label, value, url, field }) =>
        pipes(evidenceText(label) + " " + evidenceText(String(value)) + " ([registry](" + url + ") " + codeSpan(field) + ")")));
      const limitations = group.flatMap(({ limitations }) => limitations.map(({ field, reason, url, sharedAllowance }) =>
        pipes(evidenceText(field) + " unavailable" + (sharedAllowance ? "" : ": " + evidenceText(reason)) + (url === undefined ? "" : " ([registry](" + url + "))"))));
      return ["| " + pipes(codeSpan(row.name)) + " (" + row.registry + ") | " + version + " | " +
        [...new Set([...details, ...limitations])].join("<br>") + " |"];
    });
    const body: string[] = ["Dependency versions come from pinned manifest and lockfile comparisons."];
    if (rows.length !== 0) body.push([
      "| Package | Locked version | Registry observations |",
      "| --- | --- | --- |", ...rows, "",
      caption("Table", "Registry evidence for changed dependencies.", "Pinned manifests and lockfiles, with the public endpoint and field named beside each fact."),
    ].join("\n"));
    if (rows.length < byRelease.size) body.push("Additional packages and their lookup status are in the dependency registry result.");
    if (result.unavailableManifests.length > 0) body.push("Some manifests could not be compared. See the dependency registry result for their paths.");
    return { text: details("See registry evidence for changed dependencies", body.join("\n\n")), sizes: { packages: rows.join("\n").length } };
  }
  return clamp(shrinkToFit({ packages: 10 }, render, budget).text, budget, "dependency registry evidence", true);
}

function renderPullContacts(contacts: PullContacts, pullLimit: number, pathLimit: number): Rendered<"pulls" | "paths"> {
  const { ownership, pulls } = contacts;
  const basis = ownership.status === "available" && ownership.source !== undefined
    ? "Declared owners come from " + codeSpan(ownership.source) + " at " + codeSpan(ownership.base ?? "") + "."
    : ownership.status === "missing" ? "The pinned comparison base has no CODEOWNERS file."
      : "Declared owners unavailable. " + evidenceText(ownership.reason?.reason ?? "");
  let pathSize = 0;
  const rows = pulls.slice(0, pullLimit).map((pull) => {
    const name = (value: string) => pipes(codeSpan(noMentions(value)));
    const author = pull.author === null ? "Unavailable" : name(pull.author);
    const reviewers = pull.requestedReviewers === null ? "Unavailable" :
      pull.requestedReviewers.map(({ kind, name: value }) => name(value) + (kind === "team" ? " (team)" : "")).join(", ") || "None returned";
    const reviewerCell = reviewers + (pull.reviewersTruncated ? " · Partial" : "");
    const declarations = pull.declaredOwners.slice(0, pathLimit).map(({ path, owners }) =>
      name(path) + " · " + (owners.length === 0 ? "None declared" : owners.map(name).join(", ")));
    const remainingPaths = pull.declaredOwners.length - declarations.length;
    if (remainingPaths > 0) declarations.push(remainingPaths + " more shared paths in the result");
    const declared = declarations.join("<br>") || "—";
    pathSize += declared.length;
    return "| #" + pull.number + " | " + pull.relations.join(", ") + " | " + author + " | " + reviewerCell + " | " + declared + " |";
  });
  const omitted = pulls.length - rows.length;
  const incomplete = pulls.filter(({ unavailable }) => unavailable !== undefined).length;
  const table = rows.length === 0 ? "" : [
    "| Pull request | Relation | PR author | Requested reviewers | Declared owners of shared files |",
    "| --- | --- | --- | --- | --- |", ...rows, "",
    caption("Table", "Roles for intersecting pull requests.", "GitHub pull request authors and review requests, and CODEOWNERS at the pinned comparison base."),
  ].join("\n");
  return {
    text: details("See pull request roles", [basis, table,
      incomplete === 0 ? "" : "GitHub role evidence was unavailable for " + incomplete + " pull requests. See the overlap result for details.",
      omitted === 0 ? "" : omitted + " additional pull requests are in the overlap result.",
    ].filter(Boolean).join("\n\n")),
    sizes: { pulls: rows.join("\n").length - pathSize, paths: pathSize },
  };
}

function renderIssueMentions(search: IssueMentionSearch, termLimit: number, issueLimit: number, summarized: boolean): Rendered<"terms" | "issues"> {
  const shown = search.terms.filter((term) => term.issues.length > 0 || term.status === "common");
  let issueSize = 0;
  const rows = shown.slice(0, termLimit).map((term) => {
    const links = term.issues.slice(0, issueLimit).map(({ number }) => search.repository === undefined ? "#" + number :
      "[#" + number + "](https://github.com/" + search.repository + "/issues/" + number + ")").join(", ");
    const omitted = term.issues.length - Math.min(issueLimit, term.issues.length);
    issueSize += links.length;
    const matches = term.status === "common" ? term.candidates + " GitHub search candidates. Common symbol." :
      links + (omitted === 0 ? "" : " and " + omitted + " more verified matches");
    return "| " + term.kind + " | " + pipes(codeSpan(term.name)) + " | " + matches + " |";
  });
  const text: string[] = [];
  if (search.status !== "available") {
    const reasons = new Map<string, string>();
    for (const reason of [search.reason, ...search.terms.map((term) => term.reason)]) {
      if (summarized && reason?.code === "gh.budget_spent") continue;
      if (reason !== undefined && !reasons.has(reason.code)) reasons.set(reason.code, reason.reason);
    }
    text.push(search.status === "partial" ? "The open issue search was partial." : "The open issue search was unavailable.");
    if (reasons.size > 0) text.push([...reasons.values()].map((reason) => "- " + evidenceText(reason)).join("\n"));
  } else if (shown.length === 0) {
    text.push("No verified open issue mentions for the searched terms.");
  }
  const tableSize = rows.join("\n").length;
  if (rows.length > 0) text.push([
    "| Kind | Search term | Measured issue evidence |",
    "| --- | --- | --- |", ...rows, "",
    caption("Table", "Open issues mentioning changed paths or exported names.", "GitHub Search candidates checked against the issue title and body."),
  ].join("\n"));
  const skipped = search.terms.filter((term) => term.status === "unavailable").length;
  if (skipped > 0) text.push(skipped + " search terms lack evidence. See the overlap result for each reason.");
  if (shown.length > rows.length) text.push((shown.length - rows.length) + " more terms with results are in the overlap result.");
  return { text: details("See open issue mentions", text.join("\n\n")), sizes: { terms: tableSize - issueSize, issues: issueSize } };
}

function renderLinkedIssues(linked: LinkedIssues, limit: number, summarized: boolean): Rendered<"issues"> {
  const body: string[] = [];
  if (linked.status !== "available") {
    body.push(linked.status === "partial" ? "Some linked issue evidence is unavailable." : "Linked issue evidence is unavailable.");
    const firstFailure = linked.unavailablePullRequests?.find(p => !summarized || p.reason.code !== "gh.budget_spent");
    if (firstFailure !== undefined) body.push("Pull request #" + firstFailure.number + " · " + evidenceText(firstFailure.reason.reason));
    if (linked.limitReached) body.push("The reference limit was reached.");
  }
  const rows = linked.issues.slice(0, limit).map((issue) => {
    const key = issue.repository + "#" + issue.number;
    const link = "[" + key + "](https://github.com/" + issue.repository + "/issues/" + issue.number + ")";
    const state = issue.state ?? "Unavailable";
    const dependencies = issue.blockedBy?.slice(0, 8).map((ref) => pipes(codeSpan(ref))).join(", ");
    const remaining = Math.max(0, (issue.blockedBy?.length ?? 0) - 8);
    const blocked = (dependencies || "—") + (remaining === 0 ? "" : " and " + remaining + " more");
    return "| " + link + " | " + state + " | " + issue.pullRequests.map((n) => "#" + n).join(", ") + " | " + blocked + " |";
  });
  if (rows.length > 0) body.push([
    "| Issue | State | Linked by | Declared dependencies |",
    "| --- | --- | --- | --- |", ...rows, "",
    caption("Table", "Issues linked by the evaluated and intersecting pull requests.", "GitHub closing references, rendered pull request links, and issue-dag/2 frontmatter."),
  ].join("\n"));
  if (linked.issues.length === 0 && linked.status === "available") body.push("No issue links in the inspected pull requests.");
  const omitted = linked.issues.length - rows.length;
  if (omitted > 0) body.push(omitted + " additional issues are in the overlap result.");
  return { text: details("See linked issues", body.join("\n\n")), sizes: { issues: rows.join("\n").length } };
}

function renderMergedTarget(merged: MergedTarget, limits: { readonly paths: number; readonly pulls: number }, reasons: readonly Failure[]): Rendered<"paths" | "pulls"> {
  let pathSize = 0;
  const rows = merged.pullRequests.slice(0, limits.pulls).map(({ number, baseBranch, sharedFiles }) => {
    const shown = sharedFiles.slice(0, limits.paths);
    const paths = shown.map(codeSpan).join(", ");
    const more = sharedFiles.length - shown.length;
    pathSize += paths.length;
    const evidence = paths === "" ? `${more} shared path${more === 1 ? "" : "s"} in the result line` :
      paths + (more === 0 ? "" : ` and ${more} more`);
    return `- #${number}${merged.targetBranch === null ? ` → ${codeSpan(baseBranch)}` : ""} · ${evidence}`;
  });
  const pullSize = rows.join("\n").length - pathSize;
  const omitted = merged.pullRequests.length - rows.length;
  if (omitted > 0) rows.push(`- ${omitted} more merged pull request${omitted === 1 ? " is" : "s are"} in the result line.`);
  if (merged.reason !== undefined) {
    const detail = reasons.map(failure => cellText(failure.reason)).join(" ");
    rows.unshift(`Coverage ${merged.status}${detail ? ": " + detail : "."}`);
  }
  const target = `Target ${codeSpan(merged.targetRef)}${merged.targetCommit === null ? "" : ` at ${codeSpan(merged.targetCommit)}`}.`;
  const destination = merged.targetBranch === null ? "" : ` GitHub destination ${codeSpan(merged.repository + ":" + merged.targetBranch)}.`;
  return {
    text: `### Merged since the target merge base\n\n${target}${destination}\n\n${rows.join("\n")}`,
    sizes: { paths: pathSize, pulls: pullSize },
  };
}

/** How many pull requests, conflicts and waves the overlap section names before it counts the rest. */
const PULLS_SHOWN = 50;
/** How many shared files one overlapping pull request lists. */
const SHARED_FILES_SHOWN = 10;
/** How many symbols of one side of one shared file the section names. */
const SYMBOLS_SHOWN = 5;
/** Room for the paths in the above-fold shared-file summary. */
const SHARED_PATH_SUMMARY_CHARS = 1024;

/**
 * The symbol level of one overlap or edge, one nested bullet per shared file: the symbols each
 * side changes when disjoint, the shared ones when overlapping, the reason when undetermined.
 * Bounded like the file list it sits under, and each cut says how many it left out.
 */
function symbolLines(level: SymbolLevel, a: string, b: string, limit: number, indent: string, summarized: boolean): string[] {
  const cap = Math.min(limit, SHARED_FILES_SHOWN);
  const names = (xs: readonly string[]): string => {
    if (xs.length === 0) return "no symbol";
    const shown = xs.slice(0, Math.min(limit, SYMBOLS_SHOWN));
    const left = xs.length - shown.length;
    return shown.map((x) => codeSpan(x)).join(", ") + (left > 0 ? ` and ${left} more` : "");
  };
  const out = level.files.slice(0, cap).map((f) => {
    const via = f.github === undefined ? "" : ` <sub>(${f.github.map((x) => (x === "a" ? a : b)).join(" and ")} read over the GitHub API)</sub>`;
    if (f.level === "symbol-disjoint") return `${indent}- ${codeSpan(f.path)}: different symbols — ${a} ${names(f.a!.symbols)}; ${b} ${names(f.b!.symbols)}${via}`;
    if (f.level === "symbol-overlapping") return `${indent}- ${codeSpan(f.path)}: the same symbols — ${names(f.shared!)}${via}`;
    const status = `${indent}- ${codeSpan(f.path)}: symbol level undetermined`;
    if (summarized && f.code === "gh.budget_spent") {
      // A failed compare also carries the local reason for attempting a remote read.
      const local = localSymbolDiagnostic(f);
      return local ? status + " — " + evidenceText(local) : status;
    }
    return status + " — " + evidenceText(f.reason ?? "no reason given");
  });
  const left = level.files.length - Math.min(level.files.length, cap);
  if (left > 0) out.push(`${indent}- <sub>${left} more shared file${left === 1 ? "" : "s"} at the symbol level omitted; the overlap result line carries every one.</sub>`);
  return out;
}

/** A merge result in prose (flyingrobots/footprint#80): what git merge-tree said, or why it said nothing. */
function mergeText(m: MergeResult, limit: number): string {
  if (m.result === "clean") return "git merge-tree merges them cleanly";
  if (m.result === "conflicted") {
    const shown = m.paths.slice(0, Math.min(limit, SHARED_FILES_SHOWN));
    const left = m.paths.length - shown.length;
    if (m.paths.length === 0) return "git merge-tree conflicts but names no single file (a directory-rename split, for one)";
    return `git merge-tree conflicts in ${shown.map((f) => codeSpan(f)).join(", ")}${left > 0 ? ` and ${left} more file${left === 1 ? "" : "s"}` : ""}`;
  }
  return `merge result unavailable (\`${m.code}\`): ${evidenceText(m.reason)}`;
}

function stackBadges(stack: PullStack): string[] {
  if (stack.cycleAt !== null) return [];
  const parent = stack.below[0];
  const tags: string[] = [];
  if (parent !== undefined) tags.push(`⏳ Waits on #${parent}`);
  if (parent !== undefined || stack.above.length > 0) tags.push("🧱 Stacked");
  return tags;
}

function stackLines(stack: PullStack | null, limit: number): readonly string[] {
  if (stack === null) return [];
  const related = stack.below.length + stack.above.length;
  const tags = stackBadges(stack);
  const lines = tags.length === 0 ? [] : [`**${tags.join(" · ")}**`];
  const below = stack.below.slice(0, limit).map((number) => `#${number}`);
  const above = stack.above.slice(0, limit).map(({ number, parent }) => `#${number} (based on #${parent})`);
  if (below.length > 0) lines.push(`${below.join(", ")} below this pull request, nearest first.`);
  if (above.length > 0) lines.push(`${above.join(", ")} above this pull request.`);
  const omitted = related - below.length - above.length;
  if (omitted > 0) lines.push(`The overlap result carries ${omitted} more stack entries.`);

  if (stack.aboveUnconfirmed) lines.push("Listed pull requests target this head branch, with their stack parent unconfirmed.");
  if (stack.truncated) lines.push("The stack's branch listing reached its limit.");
  if (stack.cycleAt !== null) lines.push(`The listed base branches form a cycle at #${stack.cycleAt}.`);
  if (stack.base !== null) {
    const branch = codeSpan(stack.base.branch);
    if (stack.base.match === "ambiguous") lines.push(`Several listed pull requests use ${branch} as their head.`);
    if (stack.base.match === "unconfirmed") lines.push(`The incomplete listing does not confirm a pull request for ${branch}.`);
  } else if (stack.cycleAt === null) {
    lines.push("GitHub did not report the stack's base branch.");
  }
  return lines;
}

function mergeOrderGraphs(o: OverlapAvailable, limit: number): string {
  const { self, stack } = o;
  if (self === null || stack === null || stack.cycleAt !== null || limit === 0) return "";
  const stackLimit = Math.min(limit, 6);
  const below = stack.below.slice(0, stackLimit).reverse();
  const shown = new Set([...below, self]);
  const stackGraph = ["gitGraph", '    commit id:"Stack base"'];
  for (const number of [...below, self]) {
    stackGraph.push("    branch pr-" + number, '    commit id:"PR ' + number + '"' + (number === self ? " type:HIGHLIGHT" : ""));
  }
  let current = self;
  for (const { number, parent } of stack.above.slice(0, stackLimit)) {
    if (shown.has(number) || !shown.has(parent)) continue;
    if (parent !== current) stackGraph.push("    checkout pr-" + parent);
    stackGraph.push("    branch pr-" + number, '    commit id:"PR ' + number + '"');
    shown.add(number);
    current = number;
  }
  if (shown.size < 2) return "";
  const graph = (root: string, lines: readonly string[]) =>
    "```mermaid\n---\nconfig:\n  gitGraph:\n    mainBranchName: " + root + "\n---\n" + lines.join("\n") + "\n```";
  const notes = [
    graph("stack-base", stackGraph),
    "The highlighted node is the evaluated pull request. The stack-base node is schematic. Each PR branch follows its verified stack parent.",
    caption("Figure", "Verified pull request stack order.", "Confirmed head and base branch matches from the second GitHub pull request listing."),
  ];
  const omitted = stack.below.length + stack.above.length + 1 - shown.size;
  if (omitted > 0) notes.push("Additional confirmed stack links are in the overlap result.");

  const conflicts = new Set(o.conflicts.filter(({ symbolLevel, merge }) => separatesWaves(symbolLevel, merge)).flatMap(({ a, b }) => [a, b]));
  const proposed = o.waves.flatMap(({ wave, pullRequests }) => pullRequests.filter((number) => conflicts.has(number)).map((number) => ({ wave, number })));
  const waveLimit = Math.min(limit, 8);
  const representatives = new Map<number, number>();
  for (const { wave, number } of proposed) {
    if (!representatives.has(wave)) representatives.set(wave, number);
  }
  const selected = new Set([...representatives.values()].slice(0, waveLimit));
  for (const { number } of proposed) {
    if (selected.size >= waveLimit) break;
    selected.add(number);
  }
  const waveRows = proposed.filter(({ number }) => selected.has(number));
  const showsWaveGraph = representatives.size > 1 && waveRows.length > 1;
  if (showsWaveGraph) {
    const wavesGraph = ["gitGraph", '    commit id:"Wave proposal"'];
    for (const { number, wave } of waveRows) {
      wavesGraph.push("    checkout wave-proposal", "    branch pr-" + number, '    commit id:"PR ' + number + '" tag:"Wave ' + wave + '"');
    }
    notes.push(graph("wave-proposal", wavesGraph), "Wave labels are a proposal. The shared root is schematic.",
      caption("Figure", "Proposed conflict waves.", "The greedy first-fit wave calculation and the recorded file, symbol and text-merge comparisons."));
    if (waveRows.length < proposed.length) notes.push("Additional proposed wave entries are in the overlap result.");
  } else if (representatives.size > 1) {
    notes.push("The proposed-wave graph was omitted for space. The overlap result lists each wave.");
  }
  // This diagram samples separating file conflicts, a subset of the wave list.
  const label = showsWaveGraph && !selected.has(self)
    ? "See the stack order and proposed waves for other PRs" : "See how the stack is ordered";
  return details(label, notes.join("\n\n"));
}

// A peer whose conflict with this change's head is wholly target drift (flyingrobots/footprint#291):
// paths this change does not modify, on which the peer also conflicts with the change's base.
function textConflictReason(outside: readonly string[] | undefined): string {
  if (outside === undefined || outside.length === 0) return "Text merge conflicts.";
  const shown = outside.filter((path) => path.length <= 100).slice(0, 2);
  const remaining = outside.length - shown.length;
  const named = [...shown.map((path) => noMentions(codeSpan(path))), ...(remaining > 0 ? [`${remaining} more path${remaining === 1 ? "" : "s"}`] : [])];
  return `Text merge conflicts only outside this change: ${named.join(", ")}.`;
}

function overlapCallout(o: OverlapAvailable, limit: number, driftOnly?: ReadonlyMap<number, readonly string[]>, includeAdvice = true) {
  const peers = new Map<number, { paths: readonly string[]; reason: string }>();
  for (const peer of o.overlapping) {
    if (!separatesWaves(peer.symbolLevel, peer.merge)) continue;
    const reason = peer.merge.result === "conflicted" ? textConflictReason(driftOnly?.get(peer.number))
      : peer.symbolLevel.level === "symbol-overlapping" ? "Same symbols changed; text merge unavailable."
      : "Symbol overlap undetermined.";
    peers.set(peer.number, { paths: peer.sharedFiles, reason });
  }
  const subjectWave = o.waves.find(({ pullRequests }) => o.self !== null && pullRequests.includes(o.self))?.wave;
  if (subjectWave !== undefined && subjectWave > 1) {
    const earlier = new Set(o.waves.filter(({ wave }) => wave < subjectWave).flatMap(({ pullRequests }) => pullRequests));
    for (const edge of o.conflicts) {
      const peer = edge.a === o.self ? edge.b : edge.b === o.self ? edge.a : null;
      if (peer === null || !earlier.has(peer) || !separatesWaves(edge.symbolLevel, edge.merge)) continue;
      const existing = peers.get(peer);
      const reason = existing === undefined ? "An earlier peer in the proposed waves."
        : existing.reason + " An earlier peer in the proposed waves.";
      const paths = [...new Set([...(existing?.paths ?? []), ...edge.sharedFiles])];
      peers.set(peer, { paths, reason });
    }
  }
  const first = peers.keys().next().value;
  if (first === undefined) return { text: "", brief: "" };
  const others = peers.size - 1;
  const brief = `> [!IMPORTANT]\n> Inspect #${first}` + (others
    ? ` and ${others} more intersecting pull request${others === 1 ? "" : "s"}.` : " for overlap.");
  const visible = [...peers].slice(0, Math.max(1, Math.min(limit, 4)));
  const examples = visible.map(([number, { paths, reason }]) => {
    const shown = paths.filter((path) => path.length <= 100).slice(0, 2).map(codeSpan);
    const remaining = paths.length - shown.length;
    const location = [...shown, ...(remaining > 0 ? [`${remaining} more shared path${remaining === 1 ? "" : "s"}`] : [])].join(", ");
    return `> - #${number}${location === "" ? "" : " · " + location} · ${reason}`;
  });
  const omitted = peers.size - visible.length;
  const text = [
    "> [!IMPORTANT]",
    "> **Intersecting pull requests to inspect**",
    ">",
    ...examples,
    ...(omitted > 0 ? [`> - ${omitted} more intersecting pull requests in the overlap result.`] : []),
    ...(includeAdvice ? [
      ">",
      "> For branches in the same repository, a GitHub stack can put the later pull request on the earlier branch. If auto-merge is enabled for the later request, it and every pull request below it must meet the merge requirements.",
    ] : []),
  ].join("\n");
  return { text, brief };
}

function stackContext(o: OverlapAvailable, limit: number, includesNameEdges: boolean) {
  const stack = o.stack;
  const hasLinks = stack !== null && stack.below.length + stack.above.length > 0;
  const cyclic = stack?.cycleAt != null;
  const unconfirmed = o.self !== null && (stack?.base?.match !== "none" || stack.aboveUnconfirmed || stack.truncated);
  // A wave listing that names only the pull request under review orders nothing against it.
  const showsWaves = o.waves.some(({ pullRequests }) => pullRequests.some((number) => number !== o.self));
  const scope = waveScope(o, includesNameEdges);
  const stackNote = cyclic ? "The cycle leaves stack order unresolved."
    : hasLinks ? (showsWaves && !scope.othersOnly ? "Follow the stack prerequisites before applying the file-overlap waves." : "Follow the stack prerequisites.")
    : unconfirmed ? "Stack order is unconfirmed."
    : o.self !== null && stack !== null ? "The listing shows no required stack order for this pull request." : "";
  const lines = [
    ...stackLines(stack, limit),
    stack === null && o.self !== null ? "The listing evidence could not identify a unique open pull request for the stack." : "",
    stackNote,
  ];
  return { scope, showsWaves, lines };
}

const OVERLAP_KINDS = ["text conflicts", "shared symbols", "shared source files", "other files"] as const;

function overlapPriority(p: SharedWith): 0 | 1 | 2 | 3 {
  if (p.merge.result === "conflicted") return 0;
  if (p.symbolLevel.level === "symbol-overlapping") return 1;
  return p.sharedFiles.some(path => classify(path) === "source") ? 2 : 3;
}

function comparisonPaths(p: SharedWith, spare?: number, measure: (text: string) => number = text => text.length, expandOther = false): string {
  const source: string[] = [];
  const other: string[] = [];
  for (const path of p.sharedFiles) (classify(path) === "source" ? source : other).push(path);
  const paths = [...source, ...other];
  const limit = spare === undefined ? Math.max(SHARED_FILES_SHOWN, source.length) : Math.max(1, source.length);
  function suffix(count: number): string {
    const left = paths.length - count;
    return left === 0 ? "" : ` and ${left} more file${left === 1 ? "" : "s"}`;
  }
  // Measure each prefix once. The last path can cost less than the suffix it replaces.
  const values: string[] = [];
  let budget = Infinity;
  let length = 0;
  let shown = 0;
  for (const path of paths) {
    if (spare === undefined && values.length === limit) break;
    const value = noMentions(codeSpan(path));
    length += measure(value) + (values.length ? 2 : 0);
    if (length > budget) break;
    values.push(value);
    const size = length + suffix(values.length).length;
    if (values.length === 1 && spare !== undefined) budget = size + spare;
    // Only replace the secondary count with the whole group. Until all peers
    // have had a turn at source paths, allow only cost-neutral replacements.
    if (spare !== undefined && values.length === limit && !expandOther) budget = Math.min(budget, size);
    if (values.length > limit && values.length < paths.length) continue;
    if (size <= budget) shown = values.length;
  }
  return values.slice(0, shown).join(", ") + suffix(shown);
}

// The local diff and GitHub's file list for the evaluated PR may cover different ranges.
function subjectPeers(o: OverlapAvailable): Set<number> {
  const peers = new Set<number>();
  if (o.self === null) return peers;
  for (const { a, b } of o.conflicts) {
    if (a === o.self) peers.add(b);
    if (b === o.self) peers.add(a);
  }
  return peers;
}

function humanOverlapSummary(o: OverlapAvailable, peers: ReadonlySet<number> | undefined): string {
  const missing = o.undetermined.length;
  const unreadable = missing ? `${missing} pull ${missing === 1 ? "request's" : "requests'"} files could not be read.` : "";
  if (peers && (peers.size !== o.overlapping.length || o.overlapping.some(p => !peers.has(p.number)))) {
    const count = (n: number) => n === 0 ? "no other PR" : `${n} other PR${n === 1 ? "" : "s"}`;
    const local = `Among readable file lists, the local range shares paths with ${count(o.overlapping.length)}.`;
    const listed = `GitHub’s file list for #${o.self} shares paths with ${count(peers.size)}.`;
    return [local, listed, unreadable].filter(Boolean).join(" ");
  }
  if (missing === 0 || o.overlapping.length > 0) return evidenceText(o.summary);
  return `File overlap is unconfirmed. ${unreadable}`;
}

interface OverlapNote {
  readonly status: string;
  readonly detail: string;
  readonly brief: string;
  readonly priority: number;
}

function waveScope(o: OverlapAvailable, includesNameEdges: boolean) {
  const self = o.self;
  const peers = self !== null && o.waves.some(wave => wave.pullRequests.includes(self)) ? subjectPeers(o) : undefined;
  const involved = self === null ? o.overlapping.length > 0 : !!peers?.size;
  const othersOnly = !includesNameEdges && !involved;
  const label = includesNameEdges ? "Proposed waves" : othersOnly ? "Overlap among other PRs" : "File-overlap waves";
  const count = `${o.waves.length} wave${o.waves.length === 1 ? "" : "s"}`;
  return { othersOnly, count, title: `See ${label} (${count})`, summary: humanOverlapSummary(o, peers) };
}

/** Keep the alert and comparisons together. Measure whole prefixes including their omission notices. */
function compactOverlap(o: OverlapAvailable, budget: number, supplements: readonly OverlapNote[],
  includesNameEdges: boolean, measure: (text: string) => number, summarized: boolean, driftOnly?: ReadonlyMap<number, readonly string[]>): string {
  const { text: alert, brief } = overlapCallout(o, 1, driftOnly, false);
  const paths = new Set(alert ? [] : o.overlapping.flatMap(peer => peer.sharedFiles));
  const examples = [...paths].slice(0, 2).filter(path => path.length <= 100);
  const pathSummary = paths.size === 0 ? "" : examples.length === paths.size
    ? `Shared paths: ${examples.map(codeSpan).join(", ")}.` : `${paths.size} shared path${paths.size === 1 ? "" : "s"}.`;
  function row(p: SharedWith, spare: number, expandOther = false): string {
    const comparison = p.merge.result === "conflicted" ? textConflictReason(driftOnly?.get(p.number))
      : p.merge.result === "clean" ? "Clean text merge." : "Text merge unavailable.";
    const symbols = p.symbolLevel.level === "symbol-overlapping" ? "Shared symbols."
      : p.symbolLevel.level === "symbol-disjoint" ? "Disjoint symbols." : "Symbol overlap undetermined.";
    const title = p.title.length > 100 ? "(title omitted)" : evidenceText(p.title);
    return noMentions(`- **#${p.number}** ${title}${p.isDraft ? " _(draft)_" : ""} — ${comparisonPaths(p, spare, measure, expandOther)} · ${comparison} ${symbols}`);
  }
  // Reserve one whole path per comparison before spending spare space on more paths.
  const rows = o.overlapping.map(p => row(p, 0));
  const listing = o.truncated ? "Listing truncated." : "";
  const badges = o.stack ? stackBadges(o.stack) : [];
  const stackOptions = o.stack?.cycleAt != null ? [`Stack cycle at #${o.stack.cycleAt}.`, `Cycle at #${o.stack.cycleAt}`]
    : badges.length ? [badges.join(" "), ...badges] : [];
  const { lines, showsWaves, scope } = stackContext(o, 1, includesNameEdges);
  const summary = [...lines, scope.summary, listing].filter(Boolean).join("\n\n");
  const codes = new Set<string>();
  for (const peer of o.overlapping) {
    if (peer.merge.result === "unavailable") codes.add(peer.merge.code);
    for (const file of peer.symbolLevel.files) if (file.code && !(summarized && sharedRefusal(file.code))) codes.add(file.code);
  }
  if (o.baseMerge.result === "unavailable") codes.add(o.baseMerge.code);
  const limitations = codes.size === 0 ? [] : ["Comparison limitations — " + [...codes].map(codeSpan).join(", ")];
  // Unreadable lists limit the comparison set itself, ahead of any supplement.
  const missing = o.undetermined.length;
  const coverage = `${missing} unknown file list${missing === 1 ? "" : "s"}`;
  const summaries = missing === 0 ? supplements :
    [{ status: coverage, detail: coverage, brief: coverage, priority: -1 }, ...supplements];
  const otherWaves = showsWaves && scope.othersOnly
    ? details(scope.title, "The overlap result lists the proposed groups.") : "";
  const context = showsWaves && !scope.othersOnly ? [scope.count] : [];
  const statuses = summaries.map(entry => entry.status);
  const notes = [...summaries.map(entry => entry.detail), ...context];
  const extra = [...notes, ...limitations].map(note => note + ". ").join("");
  const summariesByLength = new Set([extra.trim()]);
  if (statuses.length) {
    summariesByLength.add(notes.join(". ") + ".");
    summariesByLength.add([...statuses, ...context].join(". ") + ".");
  }
  const labels = [...summaries, ...context.map(brief => ({ brief, priority: 3 }))];
  // Prefer unavailable measurements, then partial ones. Within each group,
  // take the shortest labels first and print them in the usual report order.
  const ranked = [...labels].sort((a, b) => a.priority - b.priority || a.brief.length - b.brief.length);
  function shortLine(room: number, limitationsOnly = false): string {
    const selected = new Set<typeof labels[number]>();
    for (const label of ranked) {
      if (limitationsOnly && label.priority > 1) break;
      const cost = label.brief.length + (selected.size ? 2 : 1);
      if (cost > room) continue;
      selected.add(label);
      room -= cost;
    }
    return labels.filter(label => selected.has(label)).map(label => label.brief + ".").join(" ");
  }
  const footer = extra + "See the overlap result for full comparisons and measurement details.";
  const counts = OVERLAP_KINDS.map(() => 0);
  const sizes = rows.map(text => measure(text));
  let rowSize = sizes.reduce((total, size) => total + size, 0);
  for (let count = rows.length; count >= 0; count--) {
    const dropped = o.overlapping[count];
    if (dropped) {
      const rank = overlapPriority(dropped);
      counts[rank] = (counts[rank] ?? 0) + 1;
      rowSize -= sizes[count] ?? 0;
    }
    if (rowSize > budget) continue;
    const omitted = rows.length - count;
    const reasons = OVERLAP_KINDS.map((label, rank) => {
      const n = counts[rank];
      return n === 0 ? "" : `${n} with ${label}`;
    }).filter(Boolean);
    const notice = omitted === 0 ? "" : `${omitted} more pull request${omitted === 1 ? "" : "s"} omitted (${reasons.join(", ")}).`;
    const join = (...parts: string[]) => parts.filter(Boolean).join("\n\n");
    // Reserve the nearest prerequisite or cycle and incomplete measurements
    // before optional badges. Expand source paths before pricing any wave detail.
    const peers = o.overlapping.slice(0, count);
    const minimum = rows.slice(0, count).join("\n");
    const room = budget - measure(section("Intersecting work", listing, minimum, notice));
    if (count && room < 0) continue;
    const primary = o.stack?.cycleAt != null ? stackOptions[1] : badges[0];
    const reserved = primary && primary.length + 2 <= room ? primary.length + 2 : 0;
    const required = shortLine(room - reserved - 2, true);
    const requiredSize = required ? required.length + 2 : 0;
    let available = room - reserved - requiredSize;
    const expanded = peers.map((peer, index) => {
      const text = row(peer, available);
      available -= measure(text) - (sizes[index] ?? 0);
      return text;
    });
    const visible = expanded.join("\n");
    const stack = stackOptions.find(text => text.length + 2 <= available + reserved) ?? "";
    const opening = join(stack, listing);
    // Unfold the comparisons before dropping a peer. The rows themselves then
    // carry the visible paths and the merge and symbol qualifications.
    const layouts = [
      (body: string) => join(alert, section("Intersecting work", summary, pathSummary,
        count ? details("See shared paths and the corresponding comparisons", join(body, notice, footer))
          : join(notice, footer))),
      (body: string) => join(alert, section("Intersecting work", summary, body, notice, extra.trim())),
      (body: string) => join(alert, section("Intersecting work", opening, body, notice, extra.trim())),
    ];
    for (const line of summariesByLength) {
      layouts.push(body => section("Intersecting work", opening, body, notice, line));
    }
    const bare = (body: string) => section("Intersecting work", opening, body, notice);
    const line = shortLine(budget - measure(bare(visible)) - 2);
    if (line && statuses.length) layouts.push(body => join(bare(body), line));
    // Keep incomplete measurements ahead of a fold about other PRs.
    const foldLayouts = otherWaves && required ? layouts.slice() : layouts;
    if (count > 0) {
      // The short alert can introduce the visible comparisons itself. Keep the
      // ordinary heading as the minimum layout for every nonempty prefix.
      if (brief) layouts.push(
        body => join(brief, bare(body)),
        body => join(brief, opening, body, notice),
      );
      if (line && !statuses.length) layouts.push(body => join(bare(body), line));
      layouts.push(bare);
    }
    const candidates = otherWaves
      ? [...foldLayouts.map(layout => (body: string) => join(layout(body), otherWaves)), ...layouts] : layouts;
    for (const layout of candidates) {
      const report = noMentions(layout(visible));
      const size = measure(report);
      if (size > budget) continue;
      let spare = budget - size;
      for (const [index, peer] of peers.entries()) {
        if (spare <= 0) break;
        if (peer.sharedFiles.length < 2 || !peer.sharedFiles.some(path => classify(path) !== "source")) continue;
        const used = measure(expanded[index] ?? "");
        const text = row(peer, spare + used - (sizes[index] ?? 0), true);
        spare -= measure(text) - used;
        expanded[index] = text;
      }
      const detailed = noMentions(layout(expanded.join("\n")));
      return measure(detailed) <= budget ? detailed : report;
    }
    if (count === 0) {
      const plain = noMentions(section("Intersecting work", summary, notice, footer));
      if (measure(plain) <= budget) return plain;
      if (missing > 0) {
        const unheaded = join(opening, notice, coverage + ".");
        if (unheaded.length <= budget) return unheaded;
        const minimum = join(notice, coverage + ".");
        if (minimum.length <= budget) return minimum;
      }
      const headed = section("Intersecting work", stack, notice);
      if (headed.length <= budget) return headed;
      if (notice.length <= budget) return notice;
      return clamp(plain, budget, "the overlap section", true);
    }
  }
  return "";
}

function overlapSection(o: Overlap, limit: number, includesNameEdges: boolean, summarized: boolean): Rendered<"pulls"> {
  const out: string[] = [];
  const omitted = (n: number, what: string): string =>
    `<sub>${n} more ${what} omitted to keep the comment under GitHub's ${REPORT_LIMIT}-character limit; the overlap result line carries every one.</sub>`;

  if (!o.available) {
    return { text: section("Intersecting work", evidenceText(o.summary)), sizes: { pulls: 0 } };
  }



  const { scope, showsWaves, lines } = stackContext(o, limit, includesNameEdges);
  const files = (fs: readonly string[]): string => {
    const shown = fs.slice(0, Math.min(limit, SHARED_FILES_SHOWN));
    const left = fs.length - shown.length;
    const paths = shown.map((f) => codeSpan(f)).join(", ");
    return paths + (left === 0 ? "" : `${paths === "" ? "" : " and "}${left} more file${left === 1 ? "" : "s"}`);
  };
  // Trim wave, graph and symbol detail independently of the comparison rows.
  for (const p of o.overlapping) {
    out.push(`- **#${p.number}** ${evidenceText(p.title)}${p.isDraft ? " _(draft)_" : ""} — ${comparisonPaths(p)} · ${mergeText(p.merge, Math.max(1, limit))}`);
    out.push(...symbolLines(p.symbolLevel, "this change", `#${p.number}`, limit, "  ", summarized));
  }

  if (o.overlapping.length > 0) out.push("");

  for (const u of o.undetermined.slice(0, limit)) out.push(`- **#${u.number}** ${evidenceText(u.title)} — files unknown: ${evidenceText(u.reason)}`);
  if (o.undetermined.length > limit) out.push("", omitted(o.undetermined.length - limit, `pull requests whose files are unknown`));
  if (o.undetermined.length > 0) out.push("");

  const evidence = out.join("\n").trim();
  out.length = 0;
  if (evidence !== "") out.push(details("See shared paths and the corresponding comparisons", evidence), "");
  if (showsWaves) {
    const waves = o.waves
      .slice(0, limit)
      .map((w) => `**Wave ${w.wave}** — ${w.pullRequests.map((n) => `#${n}`).join(", ")}${w.wave === 1 ? "" : `, after wave ${w.wave - 1}`}`)
      .join("\n\n");
    const noEdges = o.undetermined.length || o.truncated
      ? o.openPullRequests - o.undetermined.length < 2
        ? "Fewer than two listed pull requests have readable file lists."
        : "No shared files were found among the listed pull requests with readable file lists."
      : "No two open pull requests change the same file.";
    const edges = o.conflicts.length === 0
      ? noEdges
      : o.conflicts.slice(0, limit).map((c) => [`- ${evidenceText(c.reason)}`, ...(c.merge.result === "unavailable" ? [`  - ${mergeText(c.merge, limit)}`] : []), ...symbolLines(c.symbolLevel, `#${c.a}`, `#${c.b}`, limit, "  ", summarized)].join("\n")).join("\n");
    const notes = [
      ...(o.waves.length > limit ? [omitted(o.waves.length - limit, `wave${o.waves.length - limit === 1 ? "" : "s"}`)] : []),
      ...(o.conflicts.length > limit ? [omitted(o.conflicts.length - limit, `conflict${o.conflicts.length - limit === 1 ? "" : "s"}`)] : []),
    ];
    const disjoint = o.conflicts.filter((c) => c.symbolLevel.level === "symbol-disjoint").length;
    const rule = disjoint === 0 ? "" : `<sub>Symbol analysis found disjoint symbols in ${disjoint} shared-file comparison${disjoint === 1 ? "" : "s"}. Wave placement also considers text merges and added-line matches.</sub>`;
    out.push(details(scope.title, [waves, edges, includesNameEdges ? "Added-line export name matches also inform these waves." : "", rule, ...notes].filter((x) => x !== "").join("\n\n")), "");
  }

  const method = "The first `gh pr list` supplies the file-overlap counts, and the second supplies stack branches. Files come from GitHub’s pull request files API; the symbols of a shared file come from `git diff -U0` against each side's merge base and the top-level symbols of `graft read outline` at both ends" +
    ` (${o.symbolAnalysis.outlinesRun} of at most ${o.symbolAnalysis.outlineBudget} outline calls${o.symbolAnalysis.remoteCalls > 0 ? ` and ${o.symbolAnalysis.remoteCalls} read-only \`gh api\` calls for pull requests not in the clone` : ""} this run); merge results from \`git merge-tree --write-tree --stdin\` on head pairs grouped by merge base` +
    ` (${o.mergeAnalysis.mergesRun} of at most ${o.mergeAnalysis.mergeBudget} pair attempts; ${o.mergeAnalysis.fetch ? `${o.mergeAnalysis.fetched} missing head${o.mergeAnalysis.fetched === 1 ? "" : "s"} fetched into footprint's scratch repository, never the clone` : "\`--no-fetch\`: no head was fetched"}), textual evidence and not a guarantee the changes work together. Text conflicts separate waves. Added-line export name matches can also separate waves. Merge waves are greedy first-fit over the recorded edges: a proposal, not a minimum, and not a gate.`;
  out.push(details("See how the overlaps and waves were measured", method));
  const sharedPaths = [...new Set(o.overlapping.flatMap((pull) => pull.sharedFiles))].sort();
  const inlinePaths = files(sharedPaths);
  const orderGraphs = mergeOrderGraphs(o, limit);
  if (orderGraphs !== "") out.push(orderGraphs);
  const pathSummary = sharedPaths.length === 0 ? "" : inlinePaths.length <= SHARED_PATH_SUMMARY_CHARS
    ? `Shared paths: ${inlinePaths}.`
    : `${sharedPaths.length} shared paths. See the folded comparisons for details.`;
  const opening = [
    ...lines,
    `**${scope.summary}**`,
    pathSummary,
    o.truncated ? `The pull-request list reached its limit of ${o.limit}. There may be more open pull requests.` : "",
  ].filter((part) => part !== "").join("\n\n");
  const text = section("Intersecting work", opening, out.join("\n").trim(),
    `This change against its base: ${mergeText(o.baseMerge, limit)}.`);
  return { text, sizes: { pulls: text.length } };
}
