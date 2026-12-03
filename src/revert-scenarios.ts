import { cellText, codeSpan } from "./cell.ts";
import { shrinkToFit } from "./bound.ts";
import type { MergeResult, Side } from "./merge.ts";
import type { Wave } from "./overlap.ts";

export interface RevertRunner {
  integrate(a: Side, b: Side): Promise<Side | Exclude<MergeResult, { readonly result: "clean" }>>;
  revert(current: Side, integrated: Side, target: Side): Promise<MergeResult>;
}

interface RevertCheckpoint {
  readonly wave: number;
  readonly pullRequests: readonly number[];
  readonly result: MergeResult;
}

interface ExcludedPull {
  readonly number: number;
  readonly reason: string;
}

export interface RevertScenarios {
  readonly target: string | null;
  readonly subject: string | null;
  readonly checkpoints: readonly RevertCheckpoint[];
  readonly subjectMerge?: MergeResult;
  readonly excluded: readonly ExcludedPull[];
  readonly wavesLimitation: string | null;
}

function unavailable(reason: string): MergeResult {
  return { result: "unavailable", code: "merge.not_run", reason };
}

function reason(result: Exclude<MergeResult, { readonly result: "clean" }>): string {
  if (result.result === "unavailable") return result.reason;
  return result.paths.length === 0
    ? "The forward integration conflicts."
    : "The forward integration conflicts in " + result.paths.join(", ") + ".";
}

export async function measureReverts(
  runner: RevertRunner,
  target: Side | null,
  subject: Side | null,
  waves: readonly Wave[],
  sideOf: (number: number) => Side | Exclude<MergeResult, { readonly result: "clean" }>,
  unplaced: readonly ExcludedPull[],
  wavesLimitation: string | null,
): Promise<RevertScenarios> {
  const checkpoints: RevertCheckpoint[] = [];
  const excluded = [...unplaced];
  const integrated = target !== null && subject !== null ? await runner.integrate(target, subject) : null;
  const subjectIntegration = integrated !== null && "commit" in integrated ? integrated : null;
  let current = subjectIntegration;
  let forwardProblem = integrated === null
    ? "The target or subject commit could not be pinned."
    : "commit" in integrated ? null : reason(integrated);
  async function checkpoint(current: Side, integration: Side, original: Side): Promise<MergeResult> {
    const reverted = await runner.revert(current, integration, original);
    return reverted.result === "clean" ? { result: "clean" } : reverted;
  }
  checkpoints.push({
    wave: 0, pullRequests: [],
    result: current !== null && target !== null
      ? await checkpoint(current, current, target)
      : unavailable(forwardProblem ?? "Subject integration was unavailable."),
  });
  for (const { wave, pullRequests: planned } of waves) {
    const pullRequests = planned.filter((number) => number !== subject?.pr);
    if (pullRequests.length === 0) continue;
    for (const number of pullRequests) {
      if (current === null) {
        excluded.push({ number, reason: forwardProblem ?? "The preceding integration was unavailable." });
        continue;
      }
      const side = sideOf(number);
      const next = "commit" in side ? await runner.integrate(current, side) : side;
      if ("commit" in next) {
        current = next;
      } else {
        forwardProblem = `#${number}: ${reason(next)}`;
        excluded.push({ number, reason: forwardProblem });
        current = null;
      }
    }
    checkpoints.push({
      wave, pullRequests,
      result: current !== null && subjectIntegration !== null && target !== null
        ? await checkpoint(current, subjectIntegration, target)
        : unavailable(forwardProblem ?? "The complete proposed wave could not be integrated."),
    });
  }
  return {
    target: target?.commit ?? null, subject: subject?.commit ?? null, checkpoints,
    excluded: excluded.sort((a, b) => a.number - b.number), wavesLimitation,
    ...(integrated === null ? {} : { subjectMerge: "commit" in integrated ? { result: "clean" } : integrated }),
  };
}

export const REVERT_MARKDOWN_BUDGET = 2048;

export function renderRevertScenarios(report: RevertScenarios): string {
  return shrinkToFit(
    { waves: report.checkpoints.length - 1, excluded: report.excluded.length },
    (limits) => buildRevertScenarios(report, limits.waves, limits.excluded),
    REVERT_MARKDOWN_BUDGET,
  ).text;
}

function buildRevertScenarios(report: RevertScenarios, waveLimit: number, excludedLimit: number) {
  const lines = [
    "<details>",
    "<summary>See simulated revert results on the target and after proposed waves.</summary>",
    "",
    "Git compares the simulated integration with its inverse at each checkpoint. The result describes text merges.",
    "",
    "| Checkpoint | Pull requests in wave | Revert result |",
    "| --- | --- | --- |",
  ];
  const tableStart = lines.join("\n").length;
  for (const { wave, pullRequests, result } of report.checkpoints.slice(0, 1 + waveLimit)) {
    const checkpoint = wave === 0 ? "Target alone" : `After wave ${wave}`;
    const pulls = pullRequests.slice(0, 8).map((number) => `#${number}`).join(", ") || "—";
    const morePulls = pullRequests.length > 8 ? ` and ${pullRequests.length - 8} more` : "";
    const paths = result.result === "conflicted" ? result.paths.slice(0, 4).map(codeSpan).join(", ") : "";
    const morePaths = result.result === "conflicted" && result.paths.length > 4 ? ` and ${result.paths.length - 4} more` : "";
    const outcome = result.result === "clean" ? "Clean text merge" : result.result === "conflicted"
      ? `Conflicted${paths === "" ? "" : ": " + paths + morePaths}`
      : `Unavailable: ${result.reason}`;
    const detail = outcome.length > 480 ? `${result.result === "conflicted" ? "Conflicted" : "Unavailable"}. See the result record for details.` : outcome;
    lines.push(`| ${checkpoint} | ${pulls}${morePulls} | ${cellText(detail)} |`);
  }
  const omittedWaves = report.checkpoints.length - 1 - waveLimit;
  if (omittedWaves > 0) lines.push("", `${omittedWaves} checkpoint rows omitted. The result record carries every proposed wave.`);
  const excludedStart = lines.join("\n").length;
  if (excludedLimit > 0) {
    lines.push("", "**Pull requests not included**", "");
    for (const { number, reason: why } of report.excluded.slice(0, excludedLimit)) {
      lines.push(`- #${number} · ${why.length > 240 ? "See the result record for details." : cellText(why)}`);
    }
  }
  const omittedPulls = report.excluded.length - excludedLimit;
  if (omittedPulls > 0) lines.push("", `${omittedPulls} excluded pull requests omitted here. The result record names them.`);
  const suffixStart = lines.join("\n").length;
  if (report.wavesLimitation !== null) {
    const limitation = cellText(report.wavesLimitation);
    lines.push("", limitation.length > 400
      ? "Proposed waves were unavailable. The result record carries the full reason."
      : limitation);
  }
  lines.push("", "Source: `git merge-tree --write-tree` in Footprint’s scratch repository.", "", "</details>");
  return { text: lines.join("\n"), sizes: { waves: excludedStart - tableStart, excluded: suffixStart - excludedStart } };
}
