import type { BoardPair, IntegrationBoard } from "./board.ts";
import { REPORT_LIMIT } from "./bound.ts";
import { cellText, codeSpan, noMentions } from "./cell.ts";
import { caption, SOURCES_FRAME_BUDGET } from "./report-sources.ts";

const PAIRS_SHOWN = 24;
const PATHS_SHOWN = 5;
const PATH_CELL_BUDGET = 640;

function repositoryUrl(url: string | undefined): URL | null {
  if (url === undefined) return null;
  try {
    const parsed = new URL(url);
    return (parsed.protocol === "https:" || parsed.protocol === "http:") ? parsed : null;
  } catch {
    return null;
  }
}

function patchScope(pair: BoardPair): string {
  if ("code" in pair.paths) return "Unknown (" + cellText(pair.paths.code) + ")";
  if (pair.paths.shared.length === 0) return "No observed path overlap";
  const shown: string[] = [];
  let chars = 0;
  for (const path of pair.paths.shared) {
    if (shown.length >= PATHS_SHOWN) break;
    const text = cellText(codeSpan(path));
    if (chars + text.length + 2 > PATH_CELL_BUDGET) continue;
    shown.push(text);
    chars += text.length + 2;
  }
  const omitted = pair.paths.shared.length - shown.length;
  if (shown.length === 0) return `${omitted} shared paths in the machine result`;
  return shown.join(", ") + (omitted === 0 ? "" : ` and ${omitted} more`);
}

export function renderIntegrationBoard(board: IntegrationBoard): string {
  const base = repositoryUrl(board.repository?.url);
  const link = (number: number) => base === null ? "#" + number :
    `[#${number}](<${new URL(base.pathname.replace(/\/$/, "") + "/pull/" + number, base.origin).href.replaceAll("@", "%40")}>)`;
  const sections = [
    "# Footprint integration board",
    `Evaluated ${codeSpan(board.evaluatedAt)} · ${codeSpan(board.repository?.nameWithOwner.slice(0, 160) ?? "repository unavailable")}`,
  ];
  if (board.listing.unavailable !== null) {
    const label = board.listing.unavailable.code === "board.confirmation_unavailable"
      ? "The confirmation listing was unavailable." : "The open PR listing was unavailable.";
    sections.push(label + " See the machine result for the reason.");
  }
  if (board.pulls.length === 0) {
    if (board.listing.unavailable === null) sections.push("No open PRs were observed.");
    return sections.join("\n\n");
  }
  sections.push(`Observed ${board.pulls.length} open PRs and used ${board.compared} of ${board.pairBudget} pair comparison slots.`);
  if (board.listing.incomplete) sections.push("Some revisions or stack links could not be confirmed, or the listing reached its limit.");
  const groupsIntro = board.groups.length === 0 && board.ungrouped.length === 0 ? "" :
    "## Suggested groups\n\nPRs sharing a group had no observed path overlap, a clean Git text-merge check for each pair, and no observed stack dependency on each other. Group numbers give display order. The stack links show observed branch dependencies.";
  const unavailable = board.pairs.filter(({ paths, merge }) => "code" in paths || merge.result === "unavailable").length;
  const pairIntro = board.pairs.length === 0 ? "" :
    `## Pair evidence\n\n${unavailable} of ${board.pairs.length} pairs had at least one unknown observation.`;

  const omitted = (count: number, label: string) => `${count} ${label} omitted here. See the machine-readable result.`;
  function appendRows(
    rows: readonly string[], total: number, label: string, format: (lines: readonly string[]) => string, reserved: number,
  ): void {
    const shown: string[] = [];
    for (const row of rows) {
      const candidate = [format([...shown, row]), omitted(total, label)].join("\n\n");
      const length = noMentions([...sections, candidate].join("\n\n")).length;
      if (length + reserved <= REPORT_LIMIT - SOURCES_FRAME_BUDGET) shown.push(row);
    }
    if (shown.length > 0) sections.push(format(shown));
    if (total > shown.length) sections.push(omitted(total - shown.length, label));
  }

  const pullRows = board.pulls.map(({ number, title, base: baseId, head, revisions, stack }) => {
    const short = (id: string | null) => id === null ? "Unavailable" : codeSpan(id.slice(0, 12));
    const parent = stack?.below[0];
    const stackText = parent === undefined ? (stack?.status === "observed" ? "No open parent observed" : "Unknown") : "Based on " + link(parent);
    const revisionNote = revisions === "confirmed" ? "" : " (unconfirmed)";
    const characters = [...title];
    const label = characters.length > 96 ? characters.slice(0, 96).join("") + "…" : title;
    const labelCell = cellText(codeSpan(label));
    return `| ${link(number)} ${labelCell.length <= 192 ? labelCell : "Title in the machine result"} | ${short(baseId)}${revisionNote} | ${short(head)}${revisionNote} | ${stackText} |`;
  });
  const groups = [
    ...board.groups.map((group, index) => `- Group ${index + 1} · ${group.map(link).join(", ")}`),
    ...(board.ungrouped.length === 0 ? [] : ["- Ungrouped · " + board.ungrouped.map(link).join(", ")]),
  ];
  const laterPairs = board.pairs.length === 0 ? 0 : pairIntro.length + omitted(board.pairs.length, "pair rows").length + 4;
  const laterGroups = groups.length === 0 ? 0 : groupsIntro.length + omitted(groups.length, "group rows").length + 4;
  appendRows(pullRows, pullRows.length, "open PR rows", (rows) => [
    "| PR | Observed base | Observed head | Stack |",
    "| --- | --- | --- | --- |",
    ...rows,
    "",
    caption("Table", "Observed open pull request revisions.", "Base and head commit IDs from two GitHub listings and pinned PR branch relationships."),
  ].join("\n"), laterGroups + laterPairs);

  if (groups.length > 0) {
    sections.push(groupsIntro);
    appendRows(groups, groups.length, "group rows", (rows) => rows.join("\n"), laterPairs);
  }

  if (board.pairs.length > 0) {
    sections.push(pairIntro);
    const pairRows = board.pairs.slice(0, PAIRS_SHOWN).map((pair) => {
      const merge = pair.merge.result === "unavailable" ? "Unknown (" + cellText(pair.merge.code) + ")" :
        pair.merge.result === "clean" ? "Clean" : "Conflicted";
      return `| ${link(pair.left)} and ${link(pair.right)} | ${patchScope(pair)} | ${merge} |`;
    });
    appendRows(pairRows, board.pairs.length, "pair rows", (rows) => [
      "| PRs | Paths | Text merge |",
      "| --- | --- | --- |",
      ...rows,
      "",
      caption("Table", "Observed file overlap and text-merge results.", "Pinned GitHub PR file lists and Git merge-tree checks between the recorded head commits."),
    ].join("\n"), 0);
  }
  return sections.join("\n\n");
}
