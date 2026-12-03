import { classify } from "./classify.ts";
import { cellText, codeSpan } from "./cell.ts";
import { caption } from "./report-sources.ts";
import type { CoChangeGit } from "./ports/git.ts";
import type { Failure } from "./symbols.ts";

export const COCHANGE_LIMITS = {
  history: 256, bytes: 1024 * 1024, pathsPerCommit: 32, timeoutMs: 5000,
  subjects: 32, partnersPerSubject: 8, minimumShared: 2, minimumShareNumerator: 1, minimumShareDenominator: 2,
} as const;

export const COCHANGE_MARKDOWN_BUDGET = 2048;

interface SampleWindow {
  readonly firstCommit: string;
  readonly lastCommit: string;
  readonly examinedCommits: number;
  readonly eligibleCommits: number;
  readonly historyCapped: boolean;
  readonly skipped: { readonly merges: number; readonly broad: number; readonly noEligiblePaths: number; readonly unreadablePaths: number };
}

interface Partner {
  readonly path: string;
  readonly commits: number;
}

interface Subject {
  readonly path: string;
  readonly commits: number;
  readonly partners: readonly Partner[];
  readonly partnersOmitted: number;
}

export interface CoChanges {
  readonly status: "available" | "partial" | "unavailable";
  readonly targetCommit: string | null;
  readonly window: SampleWindow | null;
  readonly subjects: readonly Subject[];
  readonly subjectsOmitted: number;
  readonly reason: Failure | null;
}

const pathOrder = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

export async function readCoChanges(git: CoChangeGit, targetCommit: string | null, touched: readonly string[], ambiguous = false): Promise<CoChanges> {
  const unavailable = (reason: Failure): CoChanges => ({
    status: "unavailable", targetCommit, window: null, subjects: [], subjectsOmitted: 0, reason,
  });
  if (targetCommit === null) return unavailable({
    code: "git.cochange_target_unavailable", reason: "The target revision could not be pinned.",
  });
  if (ambiguous) return unavailable({
    code: "git.cochange_subjects_unreadable", reason: "Some touched paths do not have unambiguous UTF-8 names.",
  });
  const sample = await git.sample(targetCommit, COCHANGE_LIMITS.history + 1, COCHANGE_LIMITS.bytes, COCHANGE_LIMITS.timeoutMs);
  if ("code" in sample) return unavailable(sample);
  const first = sample[0];
  const window = sample.slice(0, COCHANGE_LIMITS.history);
  const last = window.at(-1);
  if (first === undefined || last === undefined) return unavailable({
    code: "git.cochange_history_empty", reason: "The pinned target returned no history records.",
  });
  const excluded = new Set(touched);
  const paths = [...excluded].filter((path) => classify(path) !== "generated").sort(pathOrder);
  const counts = new Map(paths.slice(0, COCHANGE_LIMITS.subjects).map((path) => [path, {
    commits: 0, partners: new Map<string, number>(),
  }]));
  const skipped = { merges: 0, broad: 0, noEligiblePaths: 0, unreadablePaths: 0 };
  let eligibleCommits = 0;
  for (const { merge, paths: entry } of window) {
    if (merge) { skipped.merges++; continue; }
    if (entry === null) { skipped.unreadablePaths++; continue; }
    const changed = new Set(entry);
    if (changed.size > COCHANGE_LIMITS.pathsPerCommit) { skipped.broad++; continue; }
    const eligible = [...changed].filter((path) => classify(path) !== "generated");
    if (eligible.length === 0) { skipped.noEligiblePaths++; continue; }
    eligibleCommits++;
    const partners = eligible.filter((path) => !excluded.has(path));
    for (const subject of eligible) {
      const count = counts.get(subject);
      if (count === undefined) continue;
      count.commits++;
      for (const partner of partners) count.partners.set(partner, (count.partners.get(partner) ?? 0) + 1);
    }
  }
  const subjects = [...counts].map(([path, { commits, partners }]) => {
    const qualifying = [...partners].filter(([, shared]) => shared >= COCHANGE_LIMITS.minimumShared &&
      shared * COCHANGE_LIMITS.minimumShareDenominator >= commits * COCHANGE_LIMITS.minimumShareNumerator)
      .sort(([a, countA], [b, countB]) => countB - countA || pathOrder(a, b));
    return {
      path, commits, partners: qualifying.slice(0, COCHANGE_LIMITS.partnersPerSubject).map(([partner, count]) => ({ path: partner, commits: count })),
      partnersOmitted: Math.max(0, qualifying.length - COCHANGE_LIMITS.partnersPerSubject),
    };
  });
  return {
    status: skipped.unreadablePaths === 0 ? "available" : "partial", targetCommit, subjects,
    subjectsOmitted: paths.length - counts.size,
    reason: skipped.unreadablePaths === 0 ? null : {
      code: "git.cochange_paths_unreadable", reason: "Some sampled commits have paths that do not decode as UTF-8.",
    },
    window: {
      firstCommit: first.commit, lastCommit: last.commit, examinedCommits: window.length, eligibleCommits,
      historyCapped: sample.length > window.length, skipped,
    },
  };
}

export function renderCoChanges(
  evidence: CoChanges, withhold: (revision: string) => boolean = () => false,
): string {
  const { window, subjects, subjectsOmitted, targetCommit } = evidence;
  if (window === null) return `## Often changed together\n\nHistory unavailable (${codeSpan(evidence.reason?.reason ?? "")}).`;
  const rows = subjects.flatMap(({ path, commits, partners }) => {
    const label = cellText(codeSpan(path));
    return partners.length === 0 ? [{ text: `| ${label} | — | ${commits} eligible commits |`, paired: false, path }] :
      partners.map(({ path: partner, commits: shared }) => ({
        text: `| ${label} | ${cellText(codeSpan(partner))} | ${shared} of ${commits} |`, paired: true, path,
      }));
  });
  const revisionLabel = (revision: string, abbreviated = false): string =>
    withhold(revision) ? "withheld" : codeSpan(abbreviated ? revision.slice(0, 12) : revision);
  const skipped = window.skipped;
  const opening = [
    "## Often changed together",
    "The target history sample shows how often touched paths changed with paths outside this diff.",
    "<details>\n<summary>See the sampled co-changes.</summary>",
    `Target ${targetCommit === null ? "unavailable" : revisionLabel(targetCommit)}. Examined ${window.examinedCommits} commits, ${window.eligibleCommits} eligible. ${window.historyCapped ? "The history window reached its commit limit." : "The window reached the end of reachable history."}`,
    `Topological window from ${revisionLabel(window.firstCommit, true)} through ${revisionLabel(window.lastCommit, true)}.`,
    `Skipped history · ${skipped.merges} merge, ${skipped.broad} broad, ${skipped.noEligiblePaths} with no eligible paths, ${skipped.unreadablePaths} with unreadable paths.`,
    `Denominators count eligible commits that changed the subject path. Partners changed with it at least ${COCHANGE_LIMITS.minimumShared} times and in at least half of those commits.`,
  ].join("\n\n");
  const bounded = [
    rows.length > 0 ? "| Touched path | Unchanged partner | Sampled together |\n| --- | --- | ---: |" :
      "The diff has no eligible touched paths to compare.",
  ];
  const tableCaption = caption("Table", "Co-change evidence by touched path.",
    "`git log --topo-order --name-only --no-renames`, with an eligible-commit denominator for each touched path.");
  let chars = opening.length + bounded[0]!.length + tableCaption.length + 256;
  const shownSubjects = new Set<string>();
  let displayedPairs = 0;
  for (const { text, paired, path } of rows) {
    if (chars + 1 + text.length > COCHANGE_MARKDOWN_BUDGET) break;
    shownSubjects.add(path);
    if (paired) displayedPairs++;
    chars += 1 + text.length;
    bounded.push(text);
  }
  if (shownSubjects.size === 0 && rows.length > 0) bounded[0] = "Detail rows are available in the result.";
  const measured = subjects.reduce((sum, subject) => sum + subject.partners.length + subject.partnersOmitted, 0);
  const hiddenSubjects = subjects.length - shownSubjects.size;
  const scope = `Measured ${subjects.length} touched ${subjects.length === 1 ? "path" : "paths"}. ${subjectsOmitted} beyond the subject limit. ${hiddenSubjects} measured path ${hiddenSubjects === 1 ? "row" : "rows"} omitted here. ${measured - displayedPairs} qualifying pairs omitted here.`;
  return [opening, bounded.join("\n"), shownSubjects.size === 0 ? "" : tableCaption, "</details>", scope].filter(Boolean).join("\n\n");
}
