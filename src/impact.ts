import type { SystemRow } from "./systems.ts";

/** Human labels for the attributed readings supplied through --impact. */
export const IMPACT_COLUMNS = {
  impact: "Impact", dataFlow: "Data flow", changesBehaviourWhen: "Changes behaviour when", forGood: "For good", forBad: "For bad",
} as const;
export const IMPACT_FIELDS = ["impact", "dataFlow", "changesBehaviourWhen", "forGood", "forBad"] as const satisfies readonly (keyof Assessment)[];

/** What a row no entry covers says: never blank, never invented. */
export const NOT_ASSESSED = "not assessed";

export const IMPACT_NOTE =
  `<sub>**${IMPACT_COLUMNS.impact}** and **${IMPACT_COLUMNS.dataFlow}** are the reading of the agent that posted this report, from the code at this head. ` +
  `Any behaviour columns shown come from the same reading. Footprint measures identifier matches. \`${NOT_ASSESSED}\` marks a reading the agent did not supply.</sub>`;

export interface ImpactEntry extends Assessment {
  readonly symbol: string;
  readonly system: string;
  readonly file?: string;
}

export interface Assessment {
  readonly impact: string;
  readonly dataFlow: string;
  readonly changesBehaviourWhen?: string;
  readonly forGood?: string;
  readonly forBad?: string;
}

export type ParsedImpact = { readonly ok: true; readonly entries: readonly ImpactEntry[] } | { readonly ok: false; readonly line: number; readonly problem: string };

export function impactKey(symbol: string, system: string, file: string | undefined): string {
  return String(symbol.length) + ":" + symbol + String(system.length) + ":" + system + (file === undefined ? "0" : "1" + file);
}

/** The entries, looked up by call-site row. */
export interface ImpactIndex {
  readonly entries: readonly ImpactEntry[];
  /** The row's assessment: the entry for its file, else the one for its system, else none. */
  forRow(symbol: string, system: string, file: string): Assessment | null;
  /** The system-wide entry for a symbol, which is what a summarised symbol's row shows. */
  forSystem(symbol: string, system: string): Assessment | null;
}

export function impactIndex(entries: readonly ImpactEntry[]): ImpactIndex {
  const by = new Map(entries.map((e) => [impactKey(e.symbol, e.system, e.file), e] as const));
  const get = (k: string) => {
    const e = by.get(k);
    return e ?? null;
  };
  return {
    entries,
    forRow: (symbol, system, file) => get(impactKey(symbol, system, file)) ?? get(impactKey(symbol, system, undefined)),
    forSystem: (symbol, system) => get(impactKey(symbol, system, undefined)),
  };
}

/** The entries that cover no call-site row at all: a typo, or a symbol this head no longer has. */
export function unmatchedEntries(index: ImpactIndex, rows: readonly SystemRow[]): ImpactEntry[] {
  const present = new Set<string>();
  for (const r of rows) {
    present.add(impactKey(r.symbol, r.site.system, r.site.file));
    present.add(impactKey(r.symbol, r.site.system, undefined));
  }
  return index.entries.filter((e) => !present.has(impactKey(e.symbol, e.system, e.file)));
}
