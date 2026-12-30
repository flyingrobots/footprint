#!/usr/bin/env bun
// footprint speaks the Parley output protocol (flyingrobots/parley, spec v0.2): JSON Lines on
// stdout and stderr, a receipt per run, `--human` for the Markdown comment.
import { gitPatchReads } from "./adapters/git/patch-reads.ts";
import { PATCH_LIMITS, readPullPatchComparisons, unavailablePullPatchComparisons, type PullPatchComparisons } from "./pull-patches.ts";
import { renderPullPatchComparisons } from "./pull-patch-render.ts";
import { coChangeGit } from "./adapters/git/cochanges.ts";
import { readCoChanges, renderCoChanges } from "./cochanges.ts";
import { BOARD_PULL_LIMIT, boardOptions, readIntegrationBoard } from "./board.ts";
import { renderIntegrationBoard } from "./render-board.ts";
import { dependencyManifestPaths, gitDependencyInputs } from "./adapters/dependency-input.ts";
import { dependencyRegistry } from "./adapters/registry.ts";
import { readDependencyRegistry } from "./dependency-registry.ts";
import { FULL_COMMIT, remoteAllowance, type RemoteAllowance } from "./remote.ts";
import { readConfigurationEvidence } from "./configuration-evidence.ts";
import { measureCredentialEvidence, renderCredentialEvidence } from "./credential-evidence.ts";
import { readWorkspaces } from "./adapters/workspaces.ts";
import { readNewUses, type NewUses } from "./new-uses.ts";
import { readPullTimeline } from "./pull-timeline.ts";
import { gitReadQueries } from "./adapters/git/reads.ts";
import { compose } from "./footprint.ts";
import { compareWhitespace } from "./whitespace.ts";
import { gitNumstat } from "./adapters/git/numstat.ts";
import { blastRadius, compositionSections, gutCheck, renderConfigurationEvidence, renderDependencyRegistry, renderLanding, renderOverlap, type MergeStatusEvidence } from "./render.ts";
import { structuralReview } from "./graft.ts";
import { graftCli, resolveGraft } from "./adapters/graft.ts";
import type { CommitId, GhPort, GitIdentityPort, GraftPort } from "./ports/index.ts";
import type { CredentialDetector } from "./ports/credentials.ts";
import { landingPlan, readLandingDocs, LANDING_DOCUMENTS } from "./landing.ts";
import { computeOverlap, unavailableOverlap, type Merges, type Overlap } from "./overlap.ts";
import { isPartialClone, mergeRunner } from "./adapters/git/merge-runner.ts";
import { notRun, pullSide, type MergeResult, type Side } from "./merge.ts";
import type { MergePair } from "./ports/merge-batch.ts";
import { measureReverts, renderRevertScenarios, type RevertScenarios } from "./revert-scenarios.ts";
import { conflictOfChange, driftOnlyConflicts, type MergeAttempt } from "./merge-status.ts";
import { collectTestDeclarations } from "./test-declarations.ts";
import { sourceHunkPlacements } from "./hunks.ts";
import { measurePersistedFormats, renderPersistedFormats } from "./persisted-formats.ts";
import { collectMovedBlocks } from "./moved-blocks.ts";
import { committedTextFiles, gitHunks } from "./adapters/git/hunks.ts";
import { configDocuments } from "./adapters/config-documents.ts";
import { configHunkPlacements, hasDependencyBump } from "./config-hunks.ts";
import { markdownHunkPlacements } from "./markdown-hunks.ts";
import { mergedTarget } from "./merged-target.ts";
import { mergedHistoryGit } from "./adapters/git/merged-history.ts";
import { hasTargetAdditions, targetContainment } from "./target-containment.ts";
import { readTargetIdentifiers } from "./target-identifiers.ts";
import { gitIdentity } from "./adapters/git/identity.ts";
import { isFailure, listOpenPullRequests, pinHead, pullContext, pullSource, pullSourceFor, rangeBranch, type PinnedHead } from "./pulls.ts";
import { ghCli, resolveGh } from "./adapters/gh.ts";
import { githubTestEvidence, type TestCheckSelection } from "./adapters/gh-remote.ts";
import { compareTestResults, testStatusEvidence, unavailableTestResults, type TestComparisonResult } from "./test-results.ts";
import { renderTestResults } from "./render-test-results.ts";
import { analyseSymbols, edgeKey, type Symbols } from "./symbols.ts";
import { attachCallSites, exportSurface, rangeBase, rangeEnds, surfaceCallSiteRows, surfaceSymbols } from "./exports.ts";
import { unsupportedLanguages } from "./languages.ts";
import { readLinkedIssues } from "./linked-issues.ts";
import { searchIssueMentions, type IssueMentionSearch } from "./open-issue-mentions.ts";
import { BLAST_LIMITS, COMPOSITION_BUDGET, LANDING_BUDGET, MIN_REPORT_CHARS, REPORT_LIMIT, blastBudget, overlapBudget } from "./bound.ts";
import { SOURCES_FRAME_BUDGET } from "./report-sources.ts";
import { REPORT_SUMMARY_BUDGET } from "./report-summary.ts";
import { readCodeowners } from "./codeowners.ts";
import { intersectingPulls, readPullContacts } from "./pull-contacts.ts";
import { readContributions } from "./contributions.ts";
import type { Contributions } from "./contributions.ts";
import { parseArgs } from "./args.ts";
import { impactIndex, unmatchedEntries, type ImpactIndex } from "./impact.ts";
import { parseImpact } from "./adapters/impact.ts";
import { commentCommand } from "./comment.ts";
import { runCli, type CommandContext } from "./adapters/output.ts";
import { noMentions } from "./cell.ts";
import { join, resolve as resolvePath } from "node:path";
import { systemClock, systemEnvironment, systemFiles } from "./adapters/system.ts";


/** The host's files, clock and environment: the one place footprint builds these adapters. */
const SYSTEM = { files: systemFiles(), clock: systemClock(), environment: systemEnvironment() };
const retiredPublicationIssuer = SYSTEM.environment.get("FOOTPRINT_RETIRED_ISSUER") || undefined;

// Parley resolves the invocation before running its handler. Share the pinned base and
// target so a ref moving between those phases cannot make the receipt describe another tree.
const comparisonPins = new Map<string, Promise<CommitId | null>>();

function pinComparisonRef(git: GitIdentityPort, ref: string): Promise<CommitId | null> {
  const pinned = comparisonPins.get(ref);
  if (pinned !== undefined) return pinned;
  const next = git.resolve(ref);
  comparisonPins.set(ref, next);
  return next;
}

const targetPins = new Map<string, Promise<PinnedHead>>();

function pinTarget(git: GitIdentityPort, ref: string): Promise<PinnedHead> {
  const previous = targetPins.get(ref);
  if (previous !== undefined) return previous;
  const target = (async () => {
    const symbolic = await git.symbolicRef(ref);
    return { ref, symbolic, commit: await pinComparisonRef(git, symbolic?.ref ?? ref) };
  })();
  targetPins.set(ref, target);
  return target;
}

let defaultBaseChoice: Promise<string | null> | undefined;

function defaultBase(): Promise<string | null> {
  return defaultBaseChoice ??= detectDefaultBase();
}

async function detectDefaultBase(): Promise<string | null> {
  const git = gitIdentity(".");
  for (const ref of ["origin/main", "origin/master", "main", "master"]) {
    if (await git.resolve(ref) !== null) return ref;
  }
  return null;
}

const USAGE = "footprint [<range>] [--max-chars <n>] [--impact <file.jsonl>] [--target <ref>] [--no-fetch] [--no-registry] [--ci-checks <app-id>:<base-check-id>:<head-check-id>]";

const FOOTPRINT_OPTIONS = ["--max-chars", "--impact", "--target", "--ci-checks"] as const;
const FOOTPRINT_SWITCHES = ["--no-fetch", "--no-registry"] as const;

function ciChecks(text: string): TestCheckSelection | null {
  const parts = /^([1-9][0-9]*):(-|[1-9][0-9]*):(-|[1-9][0-9]*)$/.exec(text);
  if (parts === null) return null;
  const app = Number(parts[1]);
  const base = parts[2] === "-" ? undefined : Number(parts[2]);
  const head = parts[3] === "-" ? undefined : Number(parts[3]);
  if (!Number.isSafeInteger(app) || (base === undefined && head === undefined)) return null;
  if ((base !== undefined && !Number.isSafeInteger(base)) || (head !== undefined && !Number.isSafeInteger(head))) return null;
  return { app, ...(base === undefined ? {} : { base }), ...(head === undefined ? {} : { head }) };
}

async function collectTestEvidence(
  cwd: string, gh: GhPort | null, allowance: RemoteAllowance,
  selection: TestCheckSelection, base: string | null, head: string | null,
): Promise<TestComparisonResult> {
  const repo = await gh?.repository();
  if (gh === null || repo === undefined || "code" in repo) {
    return unavailableTestResults({ repository: null, base, head }, "provider-error");
  }
  const repository = repo.nameWithOwner;
  if (base === null || head === null) {
    return unavailableTestResults({ repository, base, head }, "unresolved-comparison");
  }
  return compareTestResults(githubTestEvidence(gh.location, cwd, selection, allowance, gh.remote), { repository, base, head });
}

const parseFootprintArgs = (args: readonly string[]) => parseArgs(args, FOOTPRINT_OPTIONS, FOOTPRINT_SWITCHES);

async function readPinnedComparison(cwd: string, range: string, targetRef: string, detector: CredentialDetector) {
  const ends = rangeEnds(range);
  const git = gitIdentity(cwd);
  const targetPin = await pinTarget(git, targetRef);
  const baseId = targetRef === ends.base ? targetPin.commit : await pinComparisonRef(git, ends.base);
  const pinnedHead = await pinHead(git, ends.head);
  const headId = pinnedHead.commit;
  const pinned = baseId !== null && headId !== null ? `${baseId}${ends.threeDot ? "..." : ".."}${headId}` : range;
  const numstat = gitNumstat(cwd);
  const diff = await numstat.numstat(pinned, false);
  if ("exitCode" in diff) return diff;

  const readGit = gitReadQueries(cwd);
  const baseRef = await rangeBase(readGit, pinned);
  const hunkRange = baseRef.ok && baseId !== null && headId !== null
    ? { base: baseRef.ref, head: headId }
    : { code: "git.hunk_range_unavailable", reason: baseRef.ok ? "The range's commits could not be pinned." : baseRef.detail };
  const hunkGit = gitHunks(cwd);
  const credentials = await measureCredentialEvidence(hunkGit, hunkRange, diff.changes, diff.ambiguous, detector);
  const headFiles = "code" in hunkRange ? null : committedTextFiles(hunkGit, hunkRange.head);
  const config = "code" in hunkRange || headFiles === null ? null : {
    base: configDocuments(committedTextFiles(hunkGit, hunkRange.base)),
    head: configDocuments(headFiles),
  };
  const configPlacements = await configHunkPlacements(diff.changes, hunkRange, hunkGit, config, detector);
  return { git, targetPin, baseId, pinnedHead, pinned, numstat, diff, readGit, baseRef, hunkRange, hunkGit, credentials, headFiles, configPlacements };
}

let preparedComparison: { cwd: string; range: string; target: string; promise: ReturnType<typeof readPinnedComparison> } | undefined;

function pinnedComparison(cwd: string, range: string, target: string, detector: CredentialDetector) {
  if (preparedComparison?.cwd === cwd && preparedComparison.range === range && preparedComparison.target === target) {
    return preparedComparison.promise;
  }
  const promise = readPinnedComparison(cwd, range, target, detector);
  preparedComparison = { cwd, range, target, promise };
  return promise;
}

/** Seal the same comparison the handler uses before Parley writes invocation metadata. */
async function prepareCredentials(args: readonly string[], cwd: string, detector: CredentialDetector): Promise<void> {
  const parsed = parseFootprintArgs(args);
  if (!parsed.ok || parsed.positionals.length > 1 || parsed.flags["--target"] === "") return;
  const spec = parsed.positionals[0] ?? await defaultBase();
  if (spec === null) return;
  const range = spec.includes("..") ? spec : `${spec}...HEAD`;
  await pinnedComparison(cwd, range, parsed.flags["--target"] ?? rangeEnds(range).base, detector);
}

async function board(ctx: CommandContext, args: string[]): Promise<void> {
  const options = boardOptions(args);
  if ("code" in options) {
    ctx.out.error({
      code: "args.invalid", problem: options.reason,
      remedy: "Run footprint board [--pair-budget <n>] [--no-fetch] [--human].",
    });
    return;
  }
  const evaluatedAt = new Date(SYSTEM.clock.now()).toISOString();
  const gh = ghFor(ctx.cwd);
  const repository = gh === null ? { code: "gh.not_found", reason: "gh is not installed or not on PATH" } : await gh.repository();
  const unavailableMerges = { async mergeMany() { return []; } };
  if (gh === null || "code" in repository) {
    const failure = "code" in repository ? repository : { code: "gh.not_found", reason: "GitHub was unavailable." };
    const evidence = await readIntegrationBoard(unavailableMerges, failure, null, evaluatedAt, options.pairBudget);
    ctx.out.result({ kind: "integration_board", board: evidence, markdown: renderIntegrationBoard(evidence) });
    return;
  }
  const pulls = await listOpenPullRequests(gh, BOARD_PULL_LIMIT);
  const source = await pullSourceFor(repository, gitIdentity(ctx.cwd));
  const runner = mergeRunner({
    repo: ctx.cwd, fetch: options.fetch, fetchFrom: source.fetchFrom, mergeBudget: options.pairBudget,
  });
  const evidence = await readIntegrationBoard(runner, pulls, repository, evaluatedAt, options.pairBudget);
  ctx.out.result({ kind: "integration_board", board: evidence, markdown: renderIntegrationBoard(evidence) });
}

async function footprint(ctx: CommandContext, args: string[]): Promise<void> {
  const out = ctx.out;
  const evaluatedAt = new Date(SYSTEM.clock.now()).toISOString();
  const parsed = parseFootprintArgs(args);
  if (!parsed.ok || parsed.positionals.length > 1) {
    out.error({ code: "args.invalid", problem: parsed.ok ? `expected at most one range, got ${JSON.stringify(parsed.positionals)}` : parsed.problem, remedy: `usage: ${USAGE}` });
    return;
  }
  if (parsed.flags["--target"] === "") {
    out.error({ code: "args.invalid", problem: "--target needs a nonempty revision", remedy: `usage: ${USAGE}` });
    return;
  }
  // The bound on the --human report (flyingrobots/footprint#59): GitHub's 65536 unless a caller
  // needs room beside it, as `footprint comment` does for the Changelog.
  const selectionText = parsed.flags["--ci-checks"];
  const testSelection = selectionText === undefined ? null : ciChecks(selectionText);
  if (selectionText !== undefined && testSelection === null) {
    out.error({ code: "args.invalid", problem: "--ci-checks requires a positive app ID and at least one positive check ID", remedy: "use --ci-checks <app-id>:<base-check-id>:<head-check-id>, with - for an unavailable side" });
    return;
  }
  const maxCharsText = parsed.flags["--max-chars"];
  const maxChars = maxCharsText === undefined ? REPORT_LIMIT : /^[0-9]+$/.test(maxCharsText) ? Number(maxCharsText) : NaN;
  if (!(maxChars >= MIN_REPORT_CHARS && maxChars <= REPORT_LIMIT)) {
    out.error({ code: "args.invalid", problem: `--max-chars must be a whole number from ${MIN_REPORT_CHARS} to ${REPORT_LIMIT}, got ${JSON.stringify(maxCharsText)}`, remedy: `usage: ${USAGE}` });
    return;
  }
  // The posting agent's reading of the call sites, rendered in --human only (flyingrobots/footprint#59).
  let impact: ImpactIndex | undefined;
  const impactPath = parsed.flags["--impact"];
  if (impactPath !== undefined) {
    const at = resolvePath(ctx.cwd, impactPath);
    const text = await SYSTEM.files.readText(at);
    if (typeof text !== "string") {
      out.error({ code: "impact.invalid", problem: `the impact file ${at} could not be read: ${text.reason}`, remedy: "write one JSON object per line, {symbol, system, file?, impact, dataFlow}; an empty file is allowed", remedyTarget: at });
      return;
    }
    const entries = parseImpact(text);
    if (!entries.ok) {
      out.error({ code: "impact.invalid", problem: `${at} line ${entries.line}: ${entries.problem}`, remedy: "write one JSON object per line, {symbol, system, file?, impact, dataFlow}", remedyTarget: `${at}:${entries.line}` });
      return;
    }
    impact = impactIndex(entries.entries);
    out.step(`impact columns from ${entries.entries.length} entr${entries.entries.length === 1 ? "y" : "ies"}`, "--impact was given: the posting agent's reading of the call sites, rendered in the --human call-site tables only and labelled as the agent's; no result line carries it");
  }
  const given = parsed.positionals[0];
  const spec = given ?? (await defaultBase());
  if (spec === null) {
    out.error({ code: "base.not_found", problem: "No default branch found: none of origin/main, origin/master, main or master exists", remedy: "pass a base explicitly", remedyTarget: "<base>" });
    return;
  }
  // Three dots: compare against the merge base, so unrelated default-branch commits are excluded.
  const range = spec.includes("..") ? spec : `${spec}...HEAD`;

  // Both ends pinned to commit ids before anything is read (flyingrobots/footprint#56): the run
  // takes minutes of gh calls, and a branch that advances meanwhile must not be read once for the
  // changed files and again for the symbols. Every section compares the pinned range; `range`, as
  // written, is what the report shows. A range git cannot resolve stays as written, so the diff
  // below fails with git's own message.
  const ends = rangeEnds(range);
  const targetRef = parsed.flags["--target"] ?? ends.base;
  const comparison = await pinnedComparison(ctx.cwd, range, targetRef, ctx.credentials);

  // Config settings known to change numstat's counts are pinned to git's defaults, against the
  // user's and the repository's config alike (flyingrobots/footprint#66): -M (diff.renames),
  // -l1000 (diff.renameLimit), --diff-algorithm=myers (diff.algorithm), --no-relative
  // (diff.relative), --no-ext-diff and --no-textconv (external diff and textconv commands),
  // --ignore-submodules=none (diff.ignoreSubmodules), core.bigFileThreshold=512m, and
  // core.attributesFile=/dev/null (the user's attributes file, $XDG_CONFIG_HOME/git/attributes by
  // default). Every other setting is read as usual: the user's global config must still be read,
  // because git takes safe.directory only from global, system or command-line config, and a
  // container checkout depends on it. The repository's own attributes, its committed .gitattributes
  // and the clone's .git/info/attributes, still apply, and with them diff.<driver>.binary for a
  // driver they name; so does core.useReplaceRefs. -z gives each path verbatim, a rename under its
  // new path.
  if ("exitCode" in comparison) {
    out.error({ code: "git.diff_failed", problem: `git diff --numstat ${range} exited ${comparison.exitCode}: ${comparison.detail}`, remedy: "pass a range git can resolve", remedyTarget: range });
    return;
  }
  const { git, targetPin, baseId, pinnedHead, pinned, numstat, diff, readGit, baseRef, hunkRange, hunkGit, credentials, headFiles, configPlacements } = comparison;
  const targetCommit = targetPin.commit;
  const headId = pinnedHead.commit;
  const { changes, ambiguous } = diff;
  const whitespaceDiff = await numstat.numstat(pinned, true);
  const whitespace = "exitCode" in whitespaceDiff
    ? compareWhitespace(changes, null, ambiguous, "Git could not read numstat with whitespace and blank lines ignored.")
    : compareWhitespace(changes, whitespaceDiff.changes, new Set([...ambiguous, ...whitespaceDiff.ambiguous]));
  const head = headId ?? ends.head;
  const credentialMarkdown = renderCredentialEvidence(credentials);
  out.step(`compare ${range}`, given === undefined ? `no base was given; ${spec} is the first of origin/main, origin/master, main, master that exists` : given.includes("..") ? "the range was given on the command line" : "the base was given on the command line; three dots compare against the merge base");

  // graft runs, and its answers are decoded, only in its adapter (flyingrobots/footprint#106).
  const graftAt = await resolveGraft(SYSTEM.environment.get("FOOTPRINT_GRAFT"));
  const graft = graftAt === null ? null : graftCli(graftAt, ctx.cwd);
  out.step(graft === null ? "structural analysis unavailable" : `structural analysis via ${graft.location}`, graft === null ? "graft could not be resolved through the package or PATH; the report states the limitation rather than omitting the section" : "graft resolved through the package dependency, PATH or FOOTPRINT_GRAFT");
  const reviewed = graft === null || changes.length === 0 || !baseRef.ok ? null : await structuralReview(graft, baseRef.ref, head);
  const review = reviewed === null || "failed" in reviewed ? null : reviewed;
  if (graft !== null && changes.length > 0 && review === null) {
    const why = reviewed !== null && "failed" in reviewed ? reviewed.failed : null;
    out.warning({ code: "graft.review_failed", problem: baseRef.ok ? `${why ?? "graft struct review failed"}; structural analysis unavailable for this run` : `${baseRef.detail}; structural analysis unavailable for this run`, remedy: "run graft struct review --json by hand to see why", remedyTarget: graft.location });
  }

  const composition = compose(changes);
  const hunkPlacements = await sourceHunkPlacements(changes, hunkRange, hunkGit, graft).finally(() => {
    const cleanup = graft?.dispose() ?? null;
    if (cleanup !== null) out.warning({ code: cleanup.code, problem: cleanup.reason, remedy: "remove the directory by hand; the composition result is unaffected" });
  });
  const markdownPlacements = await markdownHunkPlacements(changes, hunkRange, hunkGit, headFiles);
  const persistedFormats = await measurePersistedFormats(changes, hunkRange, hunkGit, graft, ambiguous).finally(() => {
    const cleanup = graft?.dispose() ?? null;
    if (cleanup !== null) out.warning({ code: cleanup.code, problem: cleanup.reason, remedy: "remove the directory by hand; the persisted-format result is unaffected" });
  });
  const persistedMarkdown = renderPersistedFormats(persistedFormats);
  const cochanges = changes.length === 0 ? undefined : await readCoChanges(
    coChangeGit(ctx.cwd), targetCommit,
    changes.flatMap(({ path, previousPath }) => previousPath === undefined ? [path] : [previousPath, path]),
    ambiguous.size > 0,
  );
  const cochangeMarkdown = cochanges === undefined ? "" : renderCoChanges(cochanges, ctx.containsCapturedCredential);
  const moves = await collectMovedBlocks(changes, hunkRange, hunkGit, ambiguous);
  const dependencyInputs = "code" in hunkRange
    ? { dependencies: [], unavailableManifests: dependencyManifestPaths(changes) }
    : await gitDependencyInputs(hunkGit).changedDependencies(changes, hunkRange.base, hunkRange.head, ambiguous);
  const hasRegistryEvidence = dependencyInputs.dependencies.length + dependencyInputs.unavailableManifests.length > 0;
  const registryBudget = hasRegistryEvidence ? Math.min(4096, Math.floor(maxChars / 5)) : 0;
  const configuration = await readConfigurationEvidence(hunkGit, hunkRange, changes, ambiguous);
  const configurationBudget = configuration === undefined ? 0 : 2048;
  const testBudget = testSelection === null ? 0 : Math.min(4096, Math.floor(maxChars / 8));
  const testDeclarations = await collectTestDeclarations(changes, hunkRange, hunkGit, ambiguous);
  const containment = await targetContainment(
    hunkGit, "code" in hunkRange ? null : hunkRange, targetRef, targetCommit, changes, ambiguous,
  );
  const gut = gutCheck(composition, undefined, hasDependencyBump(configPlacements), changes);
  const placements = { source: hunkPlacements, markdown: markdownPlacements, config: configPlacements };
  const identity = { head: headId, evaluatedAt };
  const sections = compositionSections(composition, changes, range, review, COMPOSITION_BUDGET, gut, containment,
    placements, whitespace, moves, identity, undefined, undefined, credentials.findings.length, testSelection === null ? undefined : { availability: "pending" });
  out.result({ kind: "composition", range, composition, gut, review, hunkPlacements, markdownPlacements, configPlacements, testDeclarations, containment, moves, whitespace, files: changes, sections });

  // The landing plan is a second result in the same run: what the diff puts in front of a reviewer
  // before the merge, and the steps to take after, read from the repository rather than invented.
  const landing = landingPlan(changes.map((c) => c.path), await readLandingDocs(SYSTEM.files, ctx.cwd));
  out.step(
    `landing plan: ${landing.after_merge.statement}`,
    `after-merge steps are read from ${LANDING_DOCUMENTS.join(" and ")} under the working directory, never invented; ` +
      `the before-merge guard rule is path patterns over the changed files, and found ${landing.before_merge.guards.length}`,
    { kind: "landing", read: landing.after_merge.read, guards: landing.before_merge.guards },
  );
  const landingMarkdown = renderLanding(landing, LANDING_BUDGET);
  out.result({ kind: "landing", range, landing, markdown: landingMarkdown });

  // The export surface, the third result in the same run (flyingrobots/footprint#9), and the call
  // sites of every symbol it names (flyingrobots/footprint#10).
  const graftSurface = await exportSurface(graft, readGit, pinned);
  const surface = await attachCallSites(graftSurface, ctx.cwd, readGit, SYSTEM.files, (paths) => readWorkspaces(SYSTEM.files, ctx.cwd, paths));
  if (surface.available) {
    const scan = surface.surface.callSiteScan;
    const symbols = surfaceSymbols(surface.surface).length;
    out.step(
      scan.available
        ? `call sites of ${symbols} symbol${symbols === 1 ? "" : "s"}: ${scan.filesScanned} file${scan.filesScanned === 1 ? "" : "s"} scanned`
        : `call sites unavailable (${scan.reason.code})`,
      scan.available
        ? "every whole-word occurrence of each symbol's name in the tracked, non-binary files of the working tree, by git ls-files; no graft contract answers with a call site's line, so this is footprint's own scan and it counts declarations, comments and strings"
        : scan.reason.detail,
      scan.available ? { kind: "call_sites", filesScanned: scan.filesScanned, filesSkipped: scan.skipped } : undefined,
    );
    if (!scan.available) {
      out.warning({ code: "callsites.scan_failed", problem: `the call sites of the changed symbols could not be found (${scan.reason.code}): ${scan.reason.detail}`, remedy: "run footprint from inside a git repository", remedyTarget: ctx.cwd });
    }
  }
  if (!surface.available && surface.reason.code !== "graft.not_resolved") {
    out.warning({ code: "graft.exports_failed", problem: `the export-surface diff is unavailable (${surface.reason.code}): ${surface.reason.detail}`, remedy: "run graft struct exports <base> <head> --json by hand to see why", remedyTarget: graft?.location ?? range });
  }
  // Changed files in languages graft's grammars cannot parse at all -- independent of whether
  // graft ran or what it returned (flyingrobots/footprint#12).
  const unanalysed = unsupportedLanguages(changes.map((c) => c.path));
  // The report is posted as one GitHub comment, which holds at most REPORT_LIMIT characters
  // (flyingrobots/footprint#51): the blast radius gets what composition and landing left.
  const compositionLength = sections.opening.length + sections.evidence.length + sections.changedFiles.length;
  // The final heading may add tested commits, paths and an Also found line.
  const compositionReserve = Math.min(COMPOSITION_BUDGET, compositionLength + 1024);
  const cochangeSize = cochangeMarkdown === "" ? 0 : cochangeMarkdown.length + 2;
  const otherEvidenceSize = registryBudget + configurationBudget + persistedMarkdown.length + credentialMarkdown.length + cochangeSize;
  const blastLimit = blastBudget(compositionReserve, landingMarkdown.length, maxChars - SOURCES_FRAME_BUDGET - otherEvidenceSize - testBudget - REPORT_SUMMARY_BUDGET - 4);
  const sites = surface.available ? surfaceCallSiteRows(surface.surface) : [];
  const codeowners = await readCodeowners(hunkGit, baseId, sites.map((row) => row.site.file));
  const contributionBase = sites.length === 0 || baseId === null || headId === null
    ? null
    : ends.threeDot ? baseRef : await rangeBase(readGit, baseId + "..." + headId);
  let contributions: Contributions | undefined;
  if (sites.length > 0) {
    contributions = contributionBase?.ok === true
      ? await readContributions(hunkGit, { readText: (path) => SYSTEM.files.readText(join(ctx.cwd, path)) },
        contributionBase.ref, sites.map((row) => row.site))
      : { baseCommit: null, files: new Map(), unavailable: {
        code: "git.contribution_base_unavailable", reason: "Git could not pin the merge base for contribution history.",
      } };
  }
  const targetIdentifiers = targetCommit !== null && hasTargetAdditions(containment)
    ? await readTargetIdentifiers(hunkGit, git, { ...targetPin, commit: targetCommit }, graftSurface)
    : undefined;
  const blastMarkdown = blastRadius(surface, unanalysed, blastLimit, BLAST_LIMITS, impact, codeowners, testDeclarations, contributions, targetIdentifiers);
  if (impact !== undefined) {
    const unmatched = unmatchedEntries(impact, sites);
    if (unmatched.length > 0) {
      out.warning({
        code: "impact.unmatched",
        problem: `${unmatched.length} impact entr${unmatched.length === 1 ? "y matches" : "ies match"} no call-site row of this range: ${unmatched.slice(0, 20).map((e) => `${e.symbol} in ${e.system}${e.file === undefined ? "" : ` at ${e.file}`}`).join("; ")}${unmatched.length > 20 ? `; and ${unmatched.length - 20} more` : ""}`,
        remedy: "check each entry's symbol, system and file against the call-site tables of this head; an entry for an earlier head is stale",
      });
    }
  }
  out.result({ kind: "blast_radius", range, exports: surface, unanalysed, codeowners,
    ...(contributions === undefined ? {} : { contributions }),
    ...(targetIdentifiers === undefined ? {} : { targetIdentifiers }), markdown: blastMarkdown });

  // Collect remote and merge evidence after the local results have been emitted.
  const fetchHeads = parsed.flags["--no-fetch"] === undefined;
  const allowance = remoteAllowance();
  const gh = ghFor(ctx.cwd, allowance);
  const testEvidence = testSelection === null ? undefined : await collectTestEvidence(ctx.cwd, gh, allowance, testSelection,
    baseId !== null && baseRef.ok ? baseRef.ref : null, headId);
  const redactTests = testEvidence === undefined ? undefined : ctx.redactTestEvidence(range, testEvidence);
  const testMarkdown = testEvidence === undefined ? "" : renderTestResults(testEvidence, testBudget, redactTests);
  if (testEvidence !== undefined) {
    out.result({ kind: "test_results", range, evidence: testEvidence, markdown: testMarkdown });
  }
  const departingNames = graftSurface.available
    ? [...graftSurface.surface.removed, ...graftSurface.surface.signatureChanged].map(({ symbol }) => symbol) : [];
  const { overlap, revertScenarios, newUses, patchComparisons, mergeStatus, draft } = await crossPullRequest(
    ctx, git, gh, changes.map((c) => c.path), pinnedHead, baseRef, graft, departingNames,
    new Set(changes.flatMap((c) => c.previousPath === undefined ? [c.path] : [c.path, c.previousPath])),
    { baseTip: baseId, targetTip: targetCommit, explicitTarget: parsed.flags["--target"] !== undefined, fetch: fetchHeads },
  );
  const targetBase = targetCommit === null || headId === null ? null : await rangeBase(readGit, `${targetCommit}...${headId}`);
  const paths = [...new Set(changes.filter(({ path }) => !ambiguous.has(path))
    .flatMap(({ path, previousPath }) => previousPath === undefined ? [path] : [previousPath, path]))];
  const merged = await mergedTarget(
    mergedHistoryGit(ctx.cwd), gh, targetBase?.ok ? targetBase.ref : null, targetCommit, targetRef, paths,
    async (repo) => {
      const symbolic = targetPin.symbolic;
      if (symbolic === null || symbolic.kind === "other") return null;
      const branch = await rangeBranch(symbolic, await pullSourceFor(repo, git), git);
      return branch.upstreamBranch ?? branch.branch ??
        { code: "gh.target_unconfirmed", reason: "The named target could not be tied to the GitHub repository used for the lookup." };
    },
    ambiguous.size === 0 ? undefined : { code: "git.target_path_unreadable", reason: "Some changed paths do not have unambiguous UTF-8 names." },
  );
  const pullNumbers = overlap.available ? overlap.overlapping.map(({ number }) => number) : [];
  if (overlap.available && overlap.self !== null) pullNumbers.unshift(overlap.self);
  const linked = gh !== null && pullNumbers.length > 0 ? await readLinkedIssues(gh, pullNumbers) : undefined;
  const timeline = gh === null ? undefined : await readPullTimeline((number) => gh.remote.pullIssueLinks(number), overlap, merged, evaluatedAt);
  const contactInputs = intersectingPulls(overlap, merged);
  const contacts = gh === null || contactInputs.length === 0 ? undefined : await readPullContacts({
    async pullRoles(number) {
      const metadata = await gh.remote.pullIssueLinks(number);
      if ("code" in metadata) return metadata;
      return metadata.roles ?? { code: "gh.pull_roles_unavailable", reason: "GitHub did not supply pull request authorship and review requests." };
    },
  }, await readCodeowners(hunkGit, baseId, contactInputs.flatMap(({ sharedPaths }) => sharedPaths)), contactInputs);
  let issueMentions: IssueMentionSearch | undefined;
  if (gh !== null && changes.length > 0) {
    const repo = await gh.repository();
    if ("code" in repo) {
      issueMentions = { status: "unavailable", terms: [], reason: repo };
    } else {
      const names = graftSurface.available ? surfaceSymbols(graftSurface.surface).map(({ symbol }) => symbol) : [];
      const searched = await searchIssueMentions(gh.remote, repo.nameWithOwner, paths, names, ctx.containsCapturedCredential);
      issueMentions = graftSurface.available && ambiguous.size === 0 ? searched : {
        ...searched, status: searched.status === "unavailable" ? "unavailable" : "partial",
        reason: { code: "issue_search.inputs_partial", reason: "Some exported names or changed paths were unavailable to issue search." },
      };
    }
  }
  let registryMarkdown = "";
  if (hasRegistryEvidence) {
    const registry = parsed.flags["--no-registry"] === undefined ? dependencyRegistry(allowance) : null;
    const evidence = await readDependencyRegistry(dependencyInputs, registry);
    registryMarkdown = renderDependencyRegistry(evidence, registryBudget);
    out.result({ kind: "dependency_registry", range, evidence, markdown: registryMarkdown });
  }
  const configurationMarkdown = configuration === undefined ? "" : renderConfigurationEvidence(configuration, configurationBudget);
  const revertMarkdown = revertScenarios === undefined ? "" : renderRevertScenarios(revertScenarios);
  if (configuration !== undefined) out.result({
    kind: "configuration_names", range, evidence: configuration, markdown: configurationMarkdown,
  });
  if (revertScenarios !== undefined) {
    out.result({ kind: "revert_scenarios", range, scenarios: revertScenarios, markdown: revertMarkdown });
  }
  if (persistedFormats !== undefined) {
    out.result({ kind: "persisted_formats", range, evidence: persistedFormats, markdown: persistedMarkdown });
  }
  out.result({ kind: "credential_evidence", range, evidence: credentials, markdown: credentialMarkdown });
  const patches = patchComparisons ?? (overlap.available ? undefined : unavailablePullPatchComparisons(
    baseRef.ok && FULL_COMMIT.test(baseRef.ref) && headId !== null ? { base: baseRef.ref, head: headId } :
      { code: "git.patch_subject_unavailable", reason: "The evaluated comparison could not be pinned." },
    { code: overlap.code, reason: overlap.reason },
  ));
  const patchMarkdown = patches === undefined ? "" : renderPullPatchComparisons(patches);
  if (patches !== undefined) out.result({ kind: "patch_comparisons", range, evidence: patches, markdown: patchMarkdown });
  const testStatus = testEvidence === undefined ? undefined : testStatusEvidence(testEvidence, redactTests);
  const finalComposition = compositionSections(composition, changes, range, review, compositionReserve, gut, containment,
    placements, whitespace, moves, identity, mergeStatus, {
      landing,
      ...(surface.available ? { exportAdditions: surface.surface.added } : {}),
      ...(draft === undefined ? {} : { draft }),
    }, credentials.findings.length, testStatus);
  const used = [finalComposition.opening, finalComposition.evidence, finalComposition.changedFiles,
    landingMarkdown, blastMarkdown, testMarkdown, registryMarkdown, configurationMarkdown, revertMarkdown,
    persistedMarkdown, credentialMarkdown, patchMarkdown, cochangeMarkdown]
    .reduce((size, part) => size + (part === "" ? 0 : part.length + 2), REPORT_SUMMARY_BUDGET + SOURCES_FRAME_BUDGET);
  out.result({ kind: "overlap", range, overlap, merged, finalComposition,
    ...(linked === undefined ? {} : { linked }),
    ...(issueMentions === undefined ? {} : { issueMentions }),
    ...(timeline === undefined ? {} : { timeline }),
    ...(contacts === undefined ? {} : { contacts }),
    ...(newUses === undefined ? {} : { newUses }),
    markdown: renderOverlap(overlap, overlapBudget(maxChars, used),
      merged, linked, issueMentions, contacts, timeline, newUses, mergeStatus?.driftOnly) });
  if (cochanges !== undefined) out.result({ kind: "cochanges", range, evidence: cochanges, markdown: cochangeMarkdown });
}

/**
 * The open pull requests that share a file with this change, and an order they could land in.
 * `gh` absent, unauthenticated or rate-limited is a stated limitation and the run still succeeds:
 * an omitted section would read as "nothing overlaps", which is a different claim.
 */
async function crossPullRequest(
  ctx: CommandContext,
  git: GitIdentityPort,
  gh: GhPort | null,
  changed: readonly string[],
  headRef: PinnedHead,
  baseRef: { ok: true; ref: string } | { ok: false; detail: string },
  graft: GraftPort | null,
  departingNames: readonly string[],
  /** Every path this change modifies, the old name of each rename included (flyingrobots/footprint#291). */
  ownPaths: ReadonlySet<string>,
  mergeOpts: {
    readonly baseTip: string | null;
    readonly targetTip: string | null;
    readonly explicitTarget: boolean;
    readonly fetch: boolean;
  },
): Promise<{ readonly overlap: Overlap; readonly revertScenarios?: RevertScenarios; readonly newUses?: NewUses; readonly patchComparisons?: PullPatchComparisons; readonly mergeStatus?: MergeStatusEvidence; readonly draft?: boolean }> {
  const out = ctx.out;
  const mine: Side | null = headRef.commit === null ? null : { commit: headRef.commit };
  const revertTarget = mergeOpts.targetTip === null ? null : { commit: mergeOpts.targetTip };
  function statusFromExplicitTarget(scenarios: RevertScenarios): MergeStatusEvidence | undefined {
    const merge = scenarios.subjectMerge;
    if (merge === undefined || merge.result === "unavailable" || revertTarget === null || mine === null) return undefined;
    return {
      targetMeasured: true,
      ...(merge.result === "conflicted" ? {
        conflict: { left: revertTarget.commit, right: mine.commit, paths: merge.paths },
      } : {}),
    };
  }

  async function withoutWaves(overlap: Overlap): Promise<{
    overlap: Overlap; revertScenarios?: RevertScenarios; mergeStatus?: MergeStatusEvidence;
  }> {
    if (!mergeOpts.explicitTarget || overlap.available) return { overlap };
    const runner = mergeRunner({ repo: ctx.cwd, fetch: mergeOpts.fetch });
    const revertScenarios = await measureReverts(runner, revertTarget, mine, [], (number) => pullSide({ number }), [], overlap.reason);
    const mergeStatus = statusFromExplicitTarget(revertScenarios);
    return { overlap, revertScenarios, ...(mergeStatus === undefined ? {} : { mergeStatus }) };
  }
  // gh runs, and its answers are decoded, only in its adapter (flyingrobots/footprint#107).
  if (gh === null) {
    out.step("cross-pull-request overlap unavailable", "gh is not on PATH; the result states the limitation rather than omitting the section");
    return withoutWaves(unavailableOverlap("gh.not_found", "gh is not installed or not on PATH"));
  }
  const pulls = await listOpenPullRequests(gh);
  if (isFailure(pulls)) {
    out.step("cross-pull-request overlap unavailable", `gh resolved but could not list the open pull requests (${pulls.code}); the result states the limitation rather than omitting the section`);
    out.warning({ code: pulls.code, problem: `gh could not list the open pull requests: ${pulls.reason}`, remedy: "run gh pr list by hand to see why; the composition result is unaffected", remedyTarget: gh.location });
    return withoutWaves(unavailableOverlap(pulls.code, pulls.reason));
  }
  const source = await pullSource(gh, git);
  const branch = await rangeBranch(headRef.symbolic, source, git);
  const { self, stack, draft } = pullContext(pulls, { commit: headRef.commit, ...branch });
  const fileLevel = computeOverlap(changed, pulls.pullRequests, { self, stack, limit: pulls.limit });
  // git merge-tree on every edge (flyingrobots/footprint#80), in footprint's scratch repository
  // (docs/adr/0001). The heads it needs are fetched there first unless --no-fetch, and the symbol
  // level below borrows its objects, so the clone is never written.
  // Asked whether or not fetching is on: under --no-fetch the source still names the command to run.
  const fetchFrom = source?.fetchFrom;
  if (fetchFrom === undefined) out.step("pull request heads would be fetched from origin", "gh repo view did not name the repository gh lists pull requests from, so origin stands in for it; in a fork, origin may be the wrong repository");
  const runner = mergeRunner({ repo: ctx.cwd, fetch: mergeOpts.fetch, ...(fetchFrom === undefined ? {} : { fetchFrom }) });
  // Refs of pull requests no longer open go; only from a complete list, or an open pull request
  // past the list's limit would lose its ref.
  if (!(pulls.pullRequests.length >= pulls.limit)) {
    const { pruned, reason } = await runner.prune(pulls.pullRequests.map((p) => p.number));
    if (reason !== undefined) out.warning({ code: "git.scratch_prune_failed", problem: reason, remedy: "The scratch refs can be pruned on the next evaluation." });
    if (pruned.length > 0) out.step(`pruned ${pruned.length} fetched head${pruned.length === 1 ? "" : "s"} of pull requests no longer open`, `refs/footprint/pull/<n> deleted from the scratch repository ${runner.scratchDir} for ${pruned.map((n) => `#${n}`).join(", ")}, which gh no longer lists as open`);
  }
  const byNumber = new Map(pulls.pullRequests.map((p) => [p.number, p]));
  // A head that moved between gh's two listings is never merged at its first commit (bot review of #98).
  const sideOf = (n: number) => pullSide(byNumber.get(n) ?? { number: n });
  const isSide = (s: Side | MergeResult): s is Side => "commit" in s;
  const involved = new Set([...fileLevel.conflicts.flatMap((c) => [c.a, c.b]), ...fileLevel.overlapping.map((o) => o.number)]);
  for (const n of [...involved].sort((x, y) => x - y)) {
    const side = sideOf(n);
    if (isSide(side)) await runner.ensure(side);
  }
  // The symbol level of every shared file (flyingrobots/footprint#33), bounded: only the shared
  // files of pairs that share one, an outline budget per run and a timeout per graft call.
  const outliner = graft === null ? null : Object.assign((content: string, path: string) => graft.outline(content, path), { timeoutMs: graft.outlineTimeoutMs });
  let symbols: Symbols | undefined;
  try {
    symbols = await analyseSymbols({
      git: gitReadQueries(ctx.cwd, runner.scratchDir === "" ? {} : { borrowObjects: join(runner.scratchDir, "objects") }),
      prs: pulls.pullRequests,
      conflicts: fileLevel.conflicts,
      overlapping: fileLevel.overlapping,
      range: baseRef.ok ? { base: baseRef.ref, head: headRef.commit ?? headRef.ref } : { code: "git.merge_base", reason: `${baseRef.detail}, so this change has no merge base to compare symbols from` },
      outliner,
      remote: gh.remote,
      // A partial clone is never read for blobs: a git older than 2.45 ignores GIT_NO_LAZY_FETCH
      // and would fetch them into the clone (bot review of #98).
      partialClone: isPartialClone(ctx.cwd, process.env),
    });
  } catch (e) {
    // The symbol level is enrichment: a fault in it leaves every edge undetermined (file-level),
    // stated as a warning, rather than costing the run its overlap section.
    out.warning({ code: "symbols.analysis_failed", problem: `the symbol-level comparison of the shared files failed, so every edge is file-level: ${e instanceof Error ? e.message : String(e)}`, remedy: "report it with the range; the file-level overlap is unaffected" });
  } finally {
    // A directory that will not go away is a warning: the levels are already computed, and a
    // throw here would cost the run its overlap section (flyingrobots/footprint#56).
    const cleanup = graft?.dispose() ?? null;
    if (cleanup !== null) out.warning({ code: cleanup.code, problem: cleanup.reason, remedy: "remove the directory by hand; the overlap result is unaffected" });
  }
  const pairs: MergePair[] = [];
  const queue = (a: Side | MergeResult, b: Side | MergeResult): number | MergeResult => {
    if (!isSide(a)) return a;
    if (!isSide(b)) return b;
    return pairs.push({ a, b }) - 1;
  };
  const edgeWork = fileLevel.conflicts.map((c) => [edgeKey(c.a, c.b), queue(sideOf(c.a), sideOf(c.b))] as const);
  const overlappingWork = fileLevel.overlapping.map((o) => [o.number,
    mine === null ? notRun("this change's head is not a commit") : queue(mine, sideOf(o.number)),
  ] as const);
  const baseWork = mine === null || mergeOpts.baseTip === null ? notRun("this change has no head and base commit to merge") : queue({ commit: mergeOpts.baseTip }, mine);
  const answers = await runner.mergeMany(pairs);
  const answer = (request: number | MergeResult): MergeResult => typeof request === "number"
    ? answers[request] ?? notRun("missing merge result") : request;
  const edges = new Map(edgeWork.map(([key, request]) => [key, answer(request)]));
  const overlapping = new Map(overlappingWork.map(([number, request]) => [number, answer(request)]));
  const base = answer(baseWork);
  // A peer conflict on a path this change does not modify is target drift when the peer conflicts
  // there with this change's base alone, so those peers are merged with the base as well
  // (flyingrobots/footprint#291). They run before the merge count is read, so it includes them.
  const measured = [[undefined, baseWork] as const, ...overlappingWork].flatMap(([peer, request]) => {
    const pair = typeof request === "number" ? pairs[request] : undefined;
    const observation = typeof request === "number" ? answers[request] : undefined;
    return pair === undefined || observation === undefined ? [] : [{ peer, pair, observation }];
  });
  const baseTip = mergeOpts.baseTip;
  const driftChecks = baseTip === null ? [] : measured.filter(({ peer, observation }) => peer !== undefined
    && observation.result === "conflicted" && observation.paths.some((path) => !ownPaths.has(path)));
  const driftAnswers = driftChecks.length === 0 || baseTip === null ? []
    : await runner.mergeMany(driftChecks.map(({ pair }) => ({ a: { commit: baseTip }, b: pair.b })));
  const merges: Merges = { edges, overlapping, base, analysis: runner.analysis() };
  const newUses = await readNewUses(gh, pulls, { commit: headRef.commit, ...branch }, departingNames);
  const overlap = computeOverlap(changed, pulls.pullRequests, { self, stack, limit: pulls.limit, symbols, merges, newUses });
  // Consider only comparisons involving the evaluated head. Edges between other PRs
  // can affect proposed waves, but do not describe this change's own merge result.
  const attempts = measured.map(({ peer, pair, observation }): MergeAttempt => {
    const peerAgainstBase = driftAnswers[driftChecks.findIndex((check) => check.peer === peer)];
    return { left: pair.a, right: pair.b, result: observation,
      ...(peer === undefined ? {} : { peer }), ...(peer === undefined || peerAgainstBase === undefined ? {} : { peerAgainstBase }) };
  });
  const conflict = conflictOfChange(attempts, ownPaths);
  const driftOnly = driftOnlyConflicts(attempts, ownPaths);
  const mergeStatus: MergeStatusEvidence = {
    targetMeasured: mergeOpts.targetTip !== null && mergeOpts.targetTip === mergeOpts.baseTip && base.result !== "unavailable",
    ...(conflict === undefined ? {} : { conflict }),
    ...(driftOnly.size === 0 ? {} : { driftOnly }),
  };
  const borrowObjects = runner.scratchDir === "" ? undefined : join(runner.scratchDir, "objects");
  const patchGit = gitPatchReads(ctx.cwd, PATCH_LIMITS.bytes, borrowObjects);
  const patchQueries = gitReadQueries(ctx.cwd, { borrowObjects, originalHistory: true });
  const collectPatchComparisons = () => readPullPatchComparisons({
    ...patchGit,
    async peerRange({ number, baseTip, head }) {
      const missing = await runner.ensure({ commit: head, pr: number });
      // The merge runner refuses shallow history. Patch reads can still use pinned local
      // commits with available parents and mark the boundary rows unavailable.
      if (missing?.result === "unavailable" && missing.code !== "git.shallow_clone") {
        return { code: missing.code, reason: missing.reason };
      }
      const base = await patchQueries.mergeBase(baseTip, head);
      if (typeof base === "string") return { base, head };
      return base ?? { code: "git.patch_merge_base_unavailable", reason: "Git found no common ancestor for the pinned PR revisions." };
    },
  }, pulls, { commit: headRef.commit, ...branch }, baseRef.ok && FULL_COMMIT.test(baseRef.ref) && headRef.commit !== null
    ? { base: baseRef.ref, head: headRef.commit }
    : { code: "git.patch_subject_unavailable", reason: "The evaluated comparison could not be pinned." });
  const result = { overlap, mergeStatus, ...(draft === undefined ? {} : { draft }), ...(newUses === undefined ? {} : { newUses }) };
  const counted2 = (r: string) => [...edges.values()].filter((m) => m.result === r).length;
  out.step(
    `merge results of ${edges.size} edge${edges.size === 1 ? "" : "s"}: ${counted2("clean")} clean, ${counted2("conflicted")} conflicted, ${counted2("unavailable")} unavailable; this change against its base: ${base.result}`,
    `git merge-tree --write-tree --stdin on pairs of heads, grouped by merge base; ${merges.analysis.mergesRun} of at most ${merges.analysis.mergeBudget} pair attempts, each batch stopped after ${merges.analysis.mergeTimeoutMs} ms; ${mergeOpts.fetch ? `${merges.analysis.fetched} missing head${merges.analysis.fetched === 1 ? "" : "s"} fetched into footprint's scratch repository (at most ${merges.analysis.fetchBudget}), never the clone` : "--no-fetch: a head not in the clone is reported unavailable"}; a conflicted edge separates waves and a clean one does not`,
  );
  const counted = (lv: string) => overlap.conflicts.filter((c) => c.symbolLevel.level === lv).length;
  if (symbols !== undefined) out.step(
    `symbol level of ${overlap.conflicts.length} edge${overlap.conflicts.length === 1 ? "" : "s"}: ${counted("symbol-disjoint")} disjoint, ${counted("symbol-overlapping")} overlapping, ${counted("undetermined")} undetermined`,
    `each side's changed lines from git diff -U0 against its merge base, attributed to the top-level symbols of graft read outline at the merge base and the head; ${symbols.analysis.outlinesRun} of at most ${symbols.analysis.outlineBudget} outline calls, each stopped after ${symbols.analysis.outlineTimeoutMs} ms; a pull request whose commits are in neither the clone nor footprint's scratch repository is read over read-only gh api calls by commit id (${symbols.analysis.remoteCalls} of at most ${symbols.analysis.remoteBudget}, each stopped after ${symbols.analysis.remoteTimeoutMs} ms); a symbol-disjoint edge does not separate waves`,
  );
  if (self !== null) out.step(`#${self} is the pull request under review`, "it matches the range's head commit or same-repository branch, so it is excluded from the overlap rather than listed against itself");
  out.step(`cross-pull-request overlap over ${overlap.openPullRequests} open pull request${overlap.openPullRequests === 1 ? "" : "s"}`, "gh listed the open pull requests and the GitHub pull request files API supplied their paths; waves are greedy first-fit over the conflict graph, a proposal rather than a minimum");
  if (overlap.undetermined.length > 0) {
    out.warning({ code: "gh.diff_failed", problem: `GitHub did not provide a complete changed-file list for ${overlap.undetermined.map((u) => `#${u.number}`).join(", ")}; those pull requests are reported as undetermined rather than assumed disjoint`, remedy: "inspect the pull request’s Files changed tab", remedyTarget: gh.location });
  }
  if (overlap.truncated) {
    out.warning({ code: "gh.list_truncated", problem: `gh returned ${overlap.openPullRequests} open pull requests, the limit asked for; there may be more that were not considered`, measured: overlap.openPullRequests, limit: overlap.limit, remedy: "narrow the question, or raise the limit in src/pulls.ts" });
  }
  if (self === null && !mergeOpts.explicitTarget) return { ...result, patchComparisons: await collectPatchComparisons() };
  const revertSubject = mine === null || self === null ? mine : { ...mine, pr: self };
  const revertScenarios = await measureReverts(
    runner, revertTarget, revertSubject, overlap.waves, sideOf, overlap.undetermined.filter(({ number }) => number !== self),
    overlap.truncated ? "The open pull request list reached its limit. Additional pull requests may be outside these scenarios." : null,
  );
  const explicit = statusFromExplicitTarget(revertScenarios);
  const actualConflict = explicit?.conflict ?? mergeStatus.conflict;
  return {
    ...result, revertScenarios, patchComparisons: await collectPatchComparisons(),
    mergeStatus: {
      targetMeasured: mergeStatus.targetMeasured || explicit?.targetMeasured === true,
      ...(actualConflict === undefined ? {} : { conflict: actualConflict }),
      ...(mergeStatus.driftOnly === undefined ? {} : { driftOnly: mergeStatus.driftOnly }),
    },
  };
}

/**
 * The resolved interpretation (spec §5), which is also the inv preimage: the range after the
 * default base is applied, both ends as commit ids, and the graft setting. The commit ids are the
 * content addresses of the subject matter, so inv moves when the compared trees move; without
 * them a footprint run would declare no inputs and its inv would cover the arguments alone.
 */
async function resolved(args: string[], command: string): Promise<Record<string, unknown>> {
  if (command === "board") {
    const options = boardOptions(args);
    return "code" in options ? { command, args } : { command, pair_budget: options.pairBudget, fetch: options.fetch };
  }
  // Never throws: an argument the handler will refuse is still recorded, so the refusal is an
  // error line with exit 2 rather than a startup failure.
  const parsed = parseArgs(args, command === "comment" ? ["--report", "--change", "--reason", "--remarks"] : FOOTPRINT_OPTIONS, command === "comment" ? [] : FOOTPRINT_SWITCHES);
  const flags = parsed.ok ? parsed.flags : {};
  if (command === "comment") {
    return { command, pull_request: parsed.ok ? parsed.positionals[0] ?? null : null, report: flags["--report"] ?? null, change: flags["--change"] ?? null, reason: flags["--reason"] ?? null, remarks: flags["--remarks"] ?? null,
      ...(retiredPublicationIssuer === undefined ? {} : { retired_publication_issuer: retiredPublicationIssuer }),
    };
  }
  const given = (parsed.ok ? parsed.positionals[0] : args.find((a) => !a.startsWith("-"))) ?? null;
  const spec = given ?? (await defaultBase());
  const range = spec === null ? null : spec.includes("..") ? spec : `${spec}...HEAD`;
  const ends = range === null ? null : rangeEnds(range);
  const git = gitIdentity(".");
  const targetRef = flags["--target"] ?? ends?.base ?? null;
  const targetCommit = targetRef === null || targetRef === "" ? null : (await pinTarget(git, targetRef)).commit;
  const baseCommit = ends === null ? null : targetRef === ends.base ? targetCommit : await pinComparisonRef(git, ends.base);
  const prepared = preparedComparison?.range === range && preparedComparison?.target === targetRef
    ? await preparedComparison.promise : undefined;
  const headCommit = prepared === undefined || "exitCode" in prepared
    ? await git.resolve(ends?.head ?? "HEAD") : prepared.pinnedHead.commit;
  return {
    command: "footprint", base: given, default_base: given === null ? spec : null, range, base_commit: baseCommit, target_ref: targetRef, target_commit: targetCommit, head_commit: headCommit, graft: SYSTEM.environment.get("FOOTPRINT_GRAFT") ?? null,
    // Only when given, so a run without them resolves exactly as it did before they existed.
    ...(flags["--max-chars"] === undefined ? {} : { max_chars: flags["--max-chars"] }),
    ...(flags["--impact"] === undefined ? {} : { impact: flags["--impact"] }),
    ...(flags["--no-fetch"] === undefined ? {} : { no_fetch: true }),
    ...(flags["--no-registry"] === undefined ? {} : { no_registry: true }),
    ...(flags["--ci-checks"] === undefined ? {} : { ci_checks: flags["--ci-checks"] }),
  };
}

/** The files a run reads besides the repository: the report a comment posts, the impact entries a report renders. */
function inputs(args: string[], command: string): { path: string }[] {
  if (command === "board") return [];
  const parsed = parseArgs(args, command === "comment" ? ["--report", "--change", "--reason", "--remarks"] : FOOTPRINT_OPTIONS, command === "comment" ? [] : FOOTPRINT_SWITCHES);
  if (!parsed.ok) return [];
  const path = command === "comment" ? parsed.flags["--report"] : parsed.flags["--impact"];
  return path === undefined ? [] : [{ path }];
}

/** gh where it is installed, run in `cwd`; null when it is not on PATH. */
function ghFor(cwd: string, allowance?: RemoteAllowance): GhPort | null {
  const at = resolveGh();
  return at === null ? null : ghCli(at, cwd, allowance === undefined ? {} : { allowance });
}

const status = await runCli(process.argv.slice(2), {
  footprint, board,
  comment: (ctx, args) => commentCommand(ctx, args, { ...SYSTEM, gh: ghFor(ctx.cwd), retiredPublicationIssuer }),
}, { resolved, inputs, prepareCredentials });
process.exit(status);
