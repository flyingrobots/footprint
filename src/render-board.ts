import type { BoardPair, IntegrationBoard } from "./board.ts";
import { cellText, codeSpan } from "./cell.ts";
import { caption } from "./report-sources.ts";

const PAIRS_SHOWN = 24;
const PATHS_SHOWN = 5;

function repositoryUrl(url: string | undefined): URL | null {
  if (url === undefined) return null;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed : null;
  } catch {
    return null;
  }
}

function patchScope(pair: BoardPair): string {
  if ("code" in pair.paths) return "Unknown (" + cellText(pair.paths.code) + ")";
  if (pair.paths.shared.length === 0) return "No observed path overlap";
  const shown = pair.paths.shared.slice(0, PATHS_SHOWN).map((path) => cellText(codeSpan(path)));
  const omitted = pair.paths.shared.length - shown.length;
  return shown.join(", ") + (omitted === 0 ? "" : ` and ${omitted} more`);
}

export function renderIntegrationBoard(board: IntegrationBoard): string {
  const base = repositoryUrl(board.repository?.url);
  const link = (number: number) => base === null ? "#" + number :
    `[#${number}](<${new URL(base.pathname.replace(/\/$/, "") + "/pull/" + number, base.origin).href}>)`;
  const sections = [
    "# Footprint integration board",
    `Evaluated ${codeSpan(board.evaluatedAt)} · ${codeSpan(board.repository?.nameWithOwner ?? "repository unavailable")}`,
  ];
  if (board.listing.unavailable !== null) {
    sections.push("The open PR listing was unavailable (" + codeSpan(board.listing.unavailable.code) + ").");
    return sections.join("\n\n");
  }

  if (board.pulls.length === 0) {
    sections.push("No open PRs were observed.");
    return sections.join("\n\n");
  }
  sections.push(`Observed ${board.pulls.length} open PRs and used ${board.compared} of ${board.pairBudget} pair comparison slots.`);
  if (board.listing.incomplete) sections.push("Some revisions or stack links could not be confirmed, or the listing reached its limit.");
  sections.push([
    "| PR | Observed base | Observed head | Stack |",
    "| --- | --- | --- | --- |",
    ...board.pulls.map(({ number, title, base: baseId, head, revisions, stack }) => {
      const short = (id: string | null) => id === null ? "Unavailable" : codeSpan(id.slice(0, 12));
      const parent = stack?.below[0];
      const stackText = parent === undefined ? (stack?.status === "observed" ? "No open parent observed" : "Unknown") : "Based on " + link(parent);
      const revisionNote = revisions === "confirmed" ? "" : " (unconfirmed)";
      const characters = [...title];
      const label = characters.length > 96 ? characters.slice(0, 96).join("") + "…" : title;
      return `| ${link(number)} ${cellText(codeSpan(label))} | ${short(baseId)}${revisionNote} | ${short(head)}${revisionNote} | ${stackText} |`;
    }),
    "",
    caption("Table", "Observed open pull request revisions.", "Base and head commit IDs from two GitHub listings and pinned PR branch relationships."),
  ].join("\n"));

  if (board.groups.length > 0 || board.ungrouped.length > 0) {
    sections.push("## Suggested groups\n\nPRs sharing a group had no observed path overlap, a clean Git text-merge check for each pair, and no observed stack dependency on each other. Group numbers give display order. The stack links show observed branch dependencies.");
    sections.push([
      ...board.groups.map((group, index) => `- Group ${index + 1} · ${group.map(link).join(", ")}`),
      ...(board.ungrouped.length === 0 ? [] : ["- Ungrouped · " + board.ungrouped.map(link).join(", ")]),
    ].join("\n"));
  }

  if (board.pairs.length > 0) {
    const unavailable = board.pairs.filter(({ paths, merge }) => "code" in paths || merge.result === "unavailable").length;
    sections.push(`## Pair evidence\n\n${unavailable} of ${board.pairs.length} pairs had at least one unknown observation.`);
    sections.push([
      "| PRs | Paths | Text merge |",
      "| --- | --- | --- |",
      ...board.pairs.slice(0, PAIRS_SHOWN).map((pair) => {
        const merge = pair.merge.result === "unavailable" ? "Unknown (" + cellText(pair.merge.code) + ")" :
          pair.merge.result === "clean" ? "Clean" : "Conflicted";
        return `| ${link(pair.left)} and ${link(pair.right)} | ${patchScope(pair)} | ${merge} |`;
      }),
      "",
      caption("Table", "Observed file overlap and text-merge results.", "Pinned GitHub PR file lists and Git merge-tree checks between the recorded head commits."),
    ].join("\n"));
    if (board.pairs.length > PAIRS_SHOWN) sections.push(`${board.pairs.length - PAIRS_SHOWN} more pairs are in the machine-readable result.`);
  }
  return sections.join("\n\n");
}
