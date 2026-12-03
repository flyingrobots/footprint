export const REPORT_SUMMARY_BUDGET = 768;

export interface ReportSummary {
  readonly subject: string | null;
  readonly base: string | null;
  readonly target: string | null;
  readonly files: number;
  readonly added: number;
  readonly removed: number;
  readonly open: number | null;
  readonly intersecting: number | null;
  readonly exportsAdded: number | null;
  readonly exportsRemoved: number | null;
  readonly exportsChanged: number | null;
  readonly receipt: string | null;
}

const FIGURES = [
  ["files", "Changed files"],
  ["added", "Added lines"],
  ["removed", "Removed lines"],
  ["open", "Open pull request count"],
  ["intersecting", "Intersecting pull request count"],
  ["exportsAdded", "Added exports"],
  ["exportsRemoved", "Removed exports"],
  ["exportsChanged", "Signature-changed exports"],
] as const;

export function compareReports(hadComment: boolean, before: ReportSummary | undefined, after: ReportSummary | undefined): string {
  if (!hadComment) return "First report";
  if (before?.subject == null || before.base === null || after?.subject == null || after.base === null) {
    return "Previous report baseline unavailable";
  }
  const changes: string[] = [];
  if (before.subject !== after.subject) changes.push("Evaluated head changed");
  if (before.base !== after.base) changes.push("Comparison base changed");
  if (before.target !== after.target) {
    changes.push(after.target === null ? "Comparison target unavailable"
      : before.target === null ? "Comparison target available"
      : "Comparison target changed");
  }
  const figures = FIGURES.flatMap(([key, label]) => {
    const old = before[key];
    const next = after[key];
    if (old === next) return [];
    if (next === null) return [label + " unavailable"];
    if (old === null) return [label + " now available (" + next + ")"];
    return [label + " " + old + " → " + next];
  });
  return [...changes, ...(figures.length === 0 ? ["No change in the computed figures"] : figures)].join(". ");
}
