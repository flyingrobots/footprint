import type { BoardPair, IntegrationBoard } from "./board.ts";
import { REPORT_LIMIT } from "./bound.ts";
import { cellText, codeSpan, noMentions } from "./cell.ts";
import { caption, numberCaptions } from "./report-sources.ts";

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
  const link = (number: number) => {
    if (base === null) return "#" + number;
    const path = base.pathname.replace(/\/$/, "") + "/pull/" + number;
    const escaped = path.replace(/[&@|]/g, (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase());
    return `[#${number}](<${base.origin + escaped}>)`;
  };
  const sections = [
    "# Footprint integration board",
    `Evaluated ${codeSpan(board.evaluatedAt)} · ${codeSpan(board.repository?.nameWithOwner.slice(0, 160) ?? "repository unavailable")}`,
  ];
  if (board.listing.unavailable !== null) {
    const label = board.listing.unavailable.code === "board.confirmation_unavailable"
      ? "The confirmation listing was unavailable." : "The open PR listing was unavailable.";
    sections.push(label + " See the machine result for the reason.");
  }
  const initial = new Set(board.openListings.initial ?? []);
  const confirmation = board.openListings.confirmation === null ? null : new Set(board.openListings.confirmation);
  const latest = confirmation ?? (board.openListings.initial === null ? null : initial);
  if (latest !== null) {
    const label = confirmation === null ? "The initial listing" : "The confirmation listing";
    sections.push(`${label} returned ${latest.size} open ${latest.size === 1 ? "PR" : "PRs"}.`);
  }
  if (board.pulls.length === 0) return sections.join("\n\n");
  if (latest !== null && board.pulls.length > latest.size) {
    const count = board.pulls.length;
    sections.push(`The board retains ${count} ${count === 1 ? "PR" : "PRs"} from the combined listings.`);
  }
  sections.push(`Pair checks used ${board.compared}/${board.pairBudget} slots.`);
  if (board.listing.incomplete) sections.push("Some revisions or stack links could not be confirmed, or the listing reached its limit.");
  const groupsIntro = board.groups.length === 0 && board.ungrouped.length === 0 ? "" :
    "## Suggested groups\n\nPRs sharing a group had no observed path overlap, a clean Git text-merge check for each pair, and no observed stack dependency on each other. Group numbers give display order. The stack links show observed branch dependencies.";
  const unavailable = board.pairs.filter(({ paths, merge }) => "code" in paths || merge.result === "unavailable").length;
  const pairIntro = board.pairs.length === 0 ? "" :
    `## Pair evidence\n\n${unavailable} of ${board.pairs.length} pairs had at least one unknown observation.`;

  const showListing = confirmation === null || board.pulls.some(({ number }) => !initial.has(number) || !confirmation.has(number));
  const pullRows = board.pulls.map(({ number, title, base: baseId, head, revisions, stack }) => {
    const short = (id: string | null) => id === null ? "Unavailable" : codeSpan(id.slice(0, 12));
    const parent = stack?.below[0];
    const stackText = parent === undefined ? (stack?.status === "observed" ? "No open parent observed" : "Unknown") : "Based on " + link(parent);
    const revisionNote = revisions === "confirmed" ? "" : " (unconfirmed)";
    const listing = confirmation?.has(number) !== true ? "Initial listing only"
      : initial.has(number) ? "Both listings" : "Confirmation listing only";
    const listingCell = showListing ? `${listing} | ` : "";
    const characters = [...title];
    const label = characters.length > 96 ? characters.slice(0, 96).join("") + "…" : title;
    const labelCell = cellText(codeSpan(label));
    return `| ${link(number)} ${labelCell.length <= 192 ? labelCell : "Title in the machine result"} | ${listingCell}${short(baseId)}${revisionNote} | ${short(head)}${revisionNote} | ${stackText} |`;
  });
  const groups = [
    ...board.groups.map((group, index) => `- Group ${index + 1} · ${group.map(link).join(", ")}`),
    ...(board.ungrouped.length === 0 ? [] : ["- Ungrouped · " + board.ungrouped.map(link).join(", ")]),
  ];
  const pairRows = board.pairs.slice(0, PAIRS_SHOWN).map((pair) => {
    const merge = pair.merge.result === "unavailable" ? "Unknown (" + cellText(pair.merge.code) + ")" :
      pair.merge.result === "clean" ? "Clean" : "Conflicted";
    return `| ${link(pair.left)} and ${link(pair.right)} | ${patchScope(pair)} | ${merge} |`;
  });

  function table(headers: string, rules: string, rows: readonly string[], description: string, method: string): string {
    return [headers, rules, ...rows, "", caption("Table", description, method)].join("\n");
  }

  function rowSection(
    intro: string, rows: readonly string[], total: number, label: string, format: (rows: readonly string[]) => string,
  ) {
    const shown: string[] = [];
    return {
      rows,
      shown,
      render: () => {
        const missing = total - shown.length;
        return [
          intro,
          shown.length === 0 ? "" : format(shown),
          missing === 0 ? "" : `${missing} ${label} omitted here. See the machine-readable result.`,
        ];
      },
    };
  }

  const rowSections = [
    rowSection("", pullRows, pullRows.length, "PR rows", (rows) => table(
      `| PR | ${showListing ? "Listing | " : ""}Observed base | Observed head | Stack |`,
      `| --- | ${showListing ? "--- | " : ""}--- | --- | --- |`, rows,
      "Observed PR listings and revisions.",
      "GitHub PR listings and pinned branch relationships.",
    )),
    rowSection(groupsIntro, groups, groups.length, "group rows", (rows) => rows.join("\n")),
    rowSection(pairIntro, pairRows, board.pairs.length, "pair rows", (rows) => table(
      "| PRs | Paths | Text merge |", "| --- | --- | --- |", rows,
      "Observed file overlap and text-merge results.",
      "Pinned GitHub PR file lists and Git merge-tree checks between the recorded head commits.",
    )),
  ];

  const render = () => [...sections, ...rowSections.flatMap((section) => section.render())].filter(Boolean).join("\n\n");
  for (const { rows, shown } of rowSections) {
    for (const row of rows) {
      shown.push(row);
      if (noMentions(numberCaptions(render(), true)).length > REPORT_LIMIT) shown.pop();
    }
  }
  return render();
}
