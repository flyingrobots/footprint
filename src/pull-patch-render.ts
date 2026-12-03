import type { PullPatchComparisons } from "./pull-patches.ts";

const SHORT_ID = 12;
const PAIRS_SHOWN = 6;
const COMPLETE_SHOWN = 4;
const SKIPPED_SHOWN = 8;

export function renderPullPatchComparisons(result: PullPatchComparisons): string {
  const method = "Git stable patch IDs give whitespace-insensitive patch matches. Commit patches use each commit’s first parent. Complete patches use the recorded comparison revisions.";
  const lines: string[] = [];
  if (result.listing !== null) lines.push("The open PR listing was unavailable (" + result.listing.code + ").");
  if (result.listingTruncated) lines.push("The open PR listing reached its limit. Additional PRs may be outside this comparison.");
  if ("code" in result.subject) lines.push("This change’s comparison range was unavailable (" + result.subject.code + ").");
  if (result.comparisons.length > 0) {
    const count = result.comparisons.length;
    lines.push(`Compared pinned ranges for ${count} open PR${count === 1 ? "" : "s"}. Each side inspected at most ${result.limits.commits} commit patches within a ${result.limits.bytes}-byte limit per patch.`);
  }
  const commitMatches: string[] = [];
  const completeMatches: string[] = [];
  let matchingPairs = 0;
  let historicalPartial = 0;
  let shallowHistory = false;
  let completeUnavailable = 0;
  let hasMeasuredComparison = false;
  for (const { number, patch } of result.comparisons) {
    if (patch.commits.status !== "complete") historicalPartial++;
    shallowHistory ||= [patch.commits.subject, patch.commits.peer].some((history) =>
      "entries" in history && history.entries.some(({ patch }) =>
        typeof patch === "object" && patch?.code === "git.patch_history_shallow"));
    if (patch.complete.status === "unavailable") completeUnavailable++;
    if (patch.commits.status === "complete" || patch.complete.status !== "unavailable") hasMeasuredComparison = true;
    matchingPairs += patch.commits.matches.length;
    for (const pair of patch.commits.matches.slice(0, PAIRS_SHOWN - commitMatches.length)) {
      commitMatches.push(`- #${number} matching commit patches · \`${pair.subject.slice(0, SHORT_ID)}\` and \`${pair.peer.slice(0, SHORT_ID)}\``);
    }
    if (patch.complete.status === "matched") {
      const subject = patch.subject.base.slice(0, SHORT_ID) + ".." + patch.subject.head.slice(0, SHORT_ID);
      const peer = patch.peer.base.slice(0, SHORT_ID) + ".." + patch.peer.head.slice(0, SHORT_ID);
      completeMatches.push(`- #${number} matching complete PR patches · \`${subject}\` and \`${peer}\``);
    }
  }
  const limitations = [];
  if (historicalPartial > 0) limitations.push(`Commit evidence was incomplete or unavailable for ${historicalPartial} compared PR${historicalPartial === 1 ? "" : "s"}.`);
  if (shallowHistory) limitations.push("Some commits have no visible parent in the shallow clone.");
  if (completeUnavailable > 0) limitations.push(`Complete patches were unavailable for ${completeUnavailable} compared PR${completeUnavailable === 1 ? "" : "s"}.`);
  if (limitations.length > 0) lines.push(limitations.join(" ") + " See the result for the affected PRs and reasons.");
  if (result.skipped.length > 0) {
    const shown = result.skipped.slice(0, SKIPPED_SHOWN).map(({ number }) => "#" + number);
    const remainder = result.skipped.length - shown.length;
    lines.push("Comparisons skipped for " + shown.join(", ") + (remainder === 0 ? "." : ` and ${remainder} more.`) + " See the result for each reason.");
  }
  const matches = [...commitMatches, ...completeMatches.slice(0, COMPLETE_SHOWN)];
  if (matches.length > 0) {
    lines.push(matches.join("\n"));
    const omittedPairs = matchingPairs - commitMatches.length;
    const omittedComplete = Math.max(0, completeMatches.length - COMPLETE_SHOWN);
    if (omittedPairs > 0 || omittedComplete > 0) {
      lines.push(`The result also lists ${omittedPairs} more matching commit pairs and ${omittedComplete} more matching complete patches.`);
    }
  }
  else if (hasMeasuredComparison) lines.push("No patch matches were found in the evidence measured.");
  else if (result.listing === null && result.skipped.length === 0 && result.comparisons.length === 0) lines.push("There were no confirmed peer PR ranges to compare in the observed listing.");

  return ["<details>", "<summary>See open PR patch comparisons.</summary>", "", lines.join("\n\n"), "", "</details>", "", method].join("\n");
}
