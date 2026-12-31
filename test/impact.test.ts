// The Impact and Data flow columns (flyingrobots/footprint#59, IM-1, IM-2 and MC-1 in
// docs/topics/comment/test-plan.md). The columns are the posting agent's reading of the code,
// supplied with --impact; footprint renders them and measures nothing. The rendering cases build
// their surface in memory, as test/bound.test.ts does; the CLI cases run against the fixed history
// of test/history.ts (flyingrobots/footprint#70).
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { SCHEMAS } from "@flyingrobots/parley-emit";
import { GRAFT_EXPORTS_CONTRACT, surfaceCallSiteRows, withCallSites, type Exports } from "../src/exports.ts";
import { parseExportSurface } from "../src/adapters/graft.ts";
import type { CallSite, CallSiteScan } from "../src/callsites.ts";
import { blastRadius } from "../src/render.ts";
import { cellText } from "../src/cell.ts";
import { BLAST_LIMITS, REPORT_LIMIT } from "../src/bound.ts";
import { IMPACT_COLUMNS, NOT_ASSESSED, impactIndex, unmatchedEntries, type ImpactEntry } from "../src/impact.ts";
import { parseImpact } from "../src/adapters/impact.ts";
import { historyClone } from "./history.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");

function surface(symbols: Record<string, readonly CallSite[]>): Exports {
  const entry = (symbol: string) => ({ filePath: "src/lib.ts", symbol, kind: "function", signature: `${symbol}(): void`, previousSignature: `${symbol}(x: number): void` });
  const parsed = parseExportSurface({ _schema: { ...GRAFT_EXPORTS_CONTRACT }, base: "a", head: "b", semverImpact: "major", added: [], removed: [], changed: Object.keys(symbols).map(entry) });
  const scan: CallSiteScan = { available: true, filesScanned: 9, skipped: { binary: 0, unreadable: 0 }, sites: new Map(Object.entries(symbols)) };
  return withCallSites(parsed, scan);
}

const SMALL = surface({
  alpha: [{ file: "src/lib.ts", line: 1 }, { file: "src/use.ts", line: 4 }, { file: "src/other.ts", line: 9 }, { file: "test/lib.test.ts", line: 2 }],
  beta: [{ file: "src/lib.ts", line: 20 }, { file: "scripts/run.ts", line: 3 }],
});

const index = (entries: ImpactEntry[]) => impactIndex(entries);
/** The table rows of `--human`'s call-site tables: `| \`symbol\` | \`file:line\` | ... |`. */
const siteRows = (md: string) => md.split("\n").filter((l) => /^\| `[^`]+` \| `[^`]+:\d+` \|/.test(l));
const cells = (row: string) => row.slice(2, -2).split(/ (?<!\\)\| /);

describe("the impact columns (flyingrobots/footprint#59)", () => {
  test("accepts attributed behaviour readings and uses not assessed for omitted fields", () => {
    const parsed = parseImpact(JSON.stringify({
      symbol: "alpha", system: "src", file: "src/use.ts", impact: "legacy impact", dataFlow: "legacy flow",
      changesBehaviourWhen: "config is empty", forGood: "clearer | diagnostics\nfor reviewers", forBad: "an extra read",
    }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) throw Error(parsed.problem);
    const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([...parsed.entries]));
    expect(md).toContain("| Changes behaviour when | For good | For bad |");
    const rows = siteRows(md);
    const assessed = rows.find((row) => row.includes("src/use.ts:4"));
    expect(assessed).toContain("| config is empty | clearer \\| diagnostics<br>for reviewers | an extra read |");
    const unassessed = rows.find((row) => row.includes("src/other.ts:9"));
    expect(unassessed?.endsWith("| not assessed | not assessed | not assessed |")).toBe(true);
  });

  test("a lone optional behaviour column retains its source attribution", () => {
    const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([{
      symbol: "alpha", system: "src", impact: "i", dataFlow: "d", forGood: "clearer diagnostics",
    }]));
    expect(md).toContain("| For good |");
    expect(md).not.toContain("| Changes behaviour when |");
    expect(md).toContain("Readings supplied by the posting agent through `--impact`.");
  });

  test("behaviour readings keep table separators escaped across punctuation combinations", () => {
    const parts = ["|", "\\|", "\\\\|", "|\\", "\n|\r", "|\r\n|", "@reviewer | *marker*"];
    const suffixes = parts.flatMap((first) => parts.map((second) => first + second));
    for (const suffix of suffixes) {
      const parsed = parseImpact(JSON.stringify({
        symbol: "alpha", system: "src", impact: "i", dataFlow: "d",
        changesBehaviourWhen: "prefix" + suffix, forGood: "benefit" + suffix, forBad: "cost" + suffix,
      }));
      expect(parsed.ok).toBe(true);
      if (!parsed.ok) throw Error(parsed.problem);
      const rows = siteRows(blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([...parsed.entries])));
      for (const row of rows) {
        const separators = [...row.matchAll(/(\\*)\|/g)].filter((match) => (match[1]?.length ?? 0) % 2 === 0);
        expect(separators).toHaveLength(row.includes("`src/") ? 9 : 4);
        expect(row).not.toContain("@reviewer");
      }
    }
  });

  test("runs of literal backslashes survive with and without a following pipe", () => {
    const run = "\\".repeat(40_000);
    expect(cellText("prefix " + run + " suffix")).toBe("prefix " + run + " suffix");
    expect(cellText(run + "|")).toBe(run + run + "\\|");
  });

  // IM-1a
  test("rows carry their readings and tables without any say not assessed once", () => {
    const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([{ symbol: "alpha", system: "src", impact: "alpha now throws on empty input", dataFlow: "reads the parsed config; its result is written to the cache" }]));
    const rows = siteRows(md);
    expect(rows).toHaveLength(6);
    expect(md.match(/1 shown call site\. Impact, Data flow — not assessed\./g)).toHaveLength(2);
    for (const r of rows) {
      const c = cells(r);
      for (const x of c) expect(x.trim()).not.toBe("");
      if (!c[1]?.startsWith("`src/")) {
        expect(c).toHaveLength(3);
        continue;
      }
      expect(c).toHaveLength(5);
      const covered = c[0] === "`alpha`";
      expect(c[3]).toBe(covered ? "alpha now throws on empty input" : NOT_ASSESSED);
      expect(c[4]).toBe(covered ? "reads the parsed config; its result is written to the cache" : NOT_ASSESSED);
    }
  });

  // IM-1b
  test("an entry with a file covers only that file's rows, and wins over the system-wide entry", () => {
    const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([
      { symbol: "alpha", system: "src", impact: "system-wide", dataFlow: "sw" },
      { symbol: "alpha", system: "src", file: "src/use.ts", impact: "in use.ts", dataFlow: "u" },
    ]));
    const byFile = new Map(siteRows(md).filter((r) => r.startsWith("| `alpha`")).map((r) => [cells(r)[1]!, cells(r)[3]]));
    expect(byFile.get("`src/use.ts:4`")).toBe("in use.ts");
    expect(byFile.get("`src/other.ts:9`")).toBe("system-wide");
    expect(byFile.get("`src/lib.ts:1`")).toBe("system-wide");
    expect(byFile.has("`test/lib.test.ts:2`")).toBe(true);
    expect(byFile.get("`test/lib.test.ts:2`")).toBeUndefined();
    expect(md).toMatch(/\*\*`test`\*\*[^]*?1 shown call site\. Impact, Data flow — not assessed\./);
  });

  // IM-1c
  test("a summarised symbol carries the per-system entries in its row", () => {
    const many: CallSite[] = Array.from({ length: 60 }, (_, i) => ({ file: `${i % 2 === 0 ? "src" : "docs"}/f${i}.ts`, line: i + 1 }));
    const md = blastRadius(surface({ wide: many }), [], REPORT_LIMIT, BLAST_LIMITS, index([{ symbol: "wide", system: "src", impact: "src reads it", dataFlow: "from argv" }]));
    const row = md.split("\n").find((l) => l.startsWith("| `wide` | 60 |"))!;
    expect(row).toBeDefined();
    const c = cells(row);
    expect(c).toHaveLength(6);
    expect(c[4]).toBe(`\`docs\`: ${NOT_ASSESSED}<br>\`src\`: src reads it`);
    expect(c[5]).toBe(`\`docs\`: ${NOT_ASSESSED}<br>\`src\`: from argv`);
    expect(md).toContain(`| Symbol | Call sites | By system | Not \`None needed\` | ${IMPACT_COLUMNS.impact} | ${IMPACT_COLUMNS.dataFlow} |`);
  });

  // IM-1d
  test("the columns are labelled as the agent's reading, and absent without an index", () => {
    const withIt = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([{ symbol: "alpha", system: "src", impact: "changed", dataFlow: "flow" }]));
    expect(withIt).toContain(`| Symbol | Call site | Mitigation | ${IMPACT_COLUMNS.impact} | ${IMPACT_COLUMNS.dataFlow} |`);
    expect(withIt).toMatch(new RegExp(`\\*\\*${IMPACT_COLUMNS.impact}\\*\\* and \\*\\*${IMPACT_COLUMNS.dataFlow}\\*\\* are the reading of the agent that posted this report`));
    expect(withIt).toContain("Footprint measures identifier matches.");
    const without = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS);
    expect(without).not.toContain(IMPACT_COLUMNS.dataFlow);
    expect(without).not.toContain(NOT_ASSESSED);
    expect(blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, undefined)).toBe(without);
    expect(siteRows(without).every((r) => cells(r).length === 3)).toBe(true);
  });

  // IM-1e
  test("cells escape pipes and newlines", () => {
    const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([{ symbol: "beta", system: "scripts", impact: "a | b\nc", dataFlow: "x\r\ny" }]));
    const row = siteRows(md).find((r) => r.includes("`scripts/run.ts:3`"))!;
    expect(row).toContain("| a \\| b<br>c | x<br>y |");
  });

  // IM-1f
  test("the columns stay within the budget, and the omission counts still add up", () => {
    const syms: Record<string, CallSite[]> = {};
    for (let s = 0; s < 40; s++) syms[`sym_${s}`] = Array.from({ length: 30 }, (_, i) => ({ file: `${["src", "docs", "scripts"][i % 3]}/d/f${i}.ts`, line: i + 1 }));
    const e = surface(syms);
    const entries: ImpactEntry[] = Object.keys(syms).flatMap((symbol) => ["src", "docs", "scripts"].map((system) => ({ symbol, system, impact: "i".repeat(200), dataFlow: "d".repeat(200) })));
    const budget = 30_000;
    const md = blastRadius(e, [], budget, BLAST_LIMITS, index(entries));
    expect(md.length).toBeLessThanOrEqual(budget);
    const groups = md.split(/\n\n(?=\*\*`)/).filter((g) => /^\*\*`[^`]+`\*\* — \d+ call sites?/.test(g));
    expect(groups.length).toBeGreaterThan(0);
    for (const g of groups) {
      const total = Number(/— (\d+) call site/.exec(g)![1]);
      const shown = siteRows(g).length;
      const omitted = Number(/(\d+) more call sites? in this system omitted/.exec(g)?.[1] ?? 0);
      const capped = [...g.matchAll(/…and (\d+) more (?:for|call sites? for)/g)].reduce((n, m) => n + Number(m[1]), 0);
      expect(shown + omitted + capped).toBe(total);
    }
    expect(unmatchedEntries(index(entries), surfaceCallSiteRows(e.available ? e.surface : (null as never)))).toEqual([]);
  });

  // IM-2a
  test("an invalid line is rejected with its line number", () => {
    const good = JSON.stringify({ symbol: "a", system: "src", impact: "i", dataFlow: "d" });
    expect(parseImpact(`${good}\n\n${JSON.stringify({ symbol: "b", system: "src", file: "src/x.ts", impact: "i", dataFlow: "d" })}\n`)).toMatchObject({ ok: true });
    const bad: [string, number][] = [
      [`${good}\nnot json`, 2],
      [JSON.stringify({ symbol: "a", system: "src", impact: "i" }), 1],
      [`${good}\n${JSON.stringify({ symbol: "a", system: "src", impact: "i", dataFlow: "d", extra: 1 })}`, 2],
      [JSON.stringify({ symbol: "a", system: "src", impact: " ", dataFlow: "d" }), 1],
      [`${good}\n${good}`, 2],
      ["[1, 2]", 1],
    ];
    for (const [text, line] of bad) {
      const r = parseImpact(text);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.line).toBe(line);
    }
  });
});

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const byPair = new Map<string, ReturnType<typeof ajv.compile>>();
for (const s of SCHEMAS) byPair.set(`${s.id}@${s.version}`, ajv.compile(s.schema));
for (const [id, version] of [
  ["composition", "1.7.0"],
  ["landing", "1.1.0"],
  ["blast_radius", "1.7.0"],
  ["credential_evidence", "1.0.0"],
  ["patch_comparisons", "1.0.0"],
  ["overlap", "2.10.0"],
  ["cochanges", "1.0.0"],
] as const) {
  byPair.set(`footprint.${id}@${version}`, ajv.compile(JSON.parse(readFileSync(join(ROOT, `schemas/footprint.${id}.schema.json`), "utf8"))));
}
type Line = Record<string, unknown> & { _schema: { id: string; version: string } };
function validateAll(text: string): Line[] {
  return text.split("\n").filter((l) => l !== "").map((raw) => {
    const obj = JSON.parse(raw) as Line;
    const v = byPair.get(`${obj._schema.id}@${obj._schema.version}`);
    if (!v) throw new Error(`no schema for ${obj._schema.id}@${obj._schema.version}`);
    if (!v(obj)) throw new Error(ajv.errorsText(v.errors));
    return obj;
  });
}

const BIN = mkdtempSync(join(tmpdir(), "footprint-bin-"));
for (const exe of ["git", "node"]) {
  const found = Bun.which(exe);
  if (found !== null) symlinkSync(found, join(BIN, exe));
}
async function cli(args: string[], cwd = historyClone()) {
  const env = { ...process.env, PATH: BIN, XDG_STATE_HOME: mkdtempSync(join(tmpdir(), "footprint-state-")) };
  const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), ...args], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, status };
}
const scratchFile = (name: string, text: string) => {
  const p = join(mkdtempSync(join(tmpdir(), "footprint-impact-")), name);
  writeFileSync(p, text);
  return p;
};

describe("the impact columns through the CLI", () => {
  // The fixture's signature change (test/history.ts), so the blast radius has rows to annotate.
  const RANGE = "signature~1..signature";

  test("behaviour readings cite the posting agent once and stay out of machine results", async () => {
    const file = scratchFile("readings.jsonl", JSON.stringify({
      symbol: "render", system: "src", impact: "i", dataFlow: "d",
      changesBehaviourWhen: "MEASURED_WINDOW_MARKER", forGood: "BENEFIT_MARKER", forBad: "DOWNSIDE_MARKER",
    }));
    const machine = await cli([RANGE, "--impact", file]);
    expect(machine.status).toBe(0);
    for (const result of validateAll(machine.stdout).filter((record) => record.event === "result")) {
      expect(JSON.stringify(result)).not.toMatch(/changesBehaviourWhen|forGood|forBad|MEASURED_WINDOW_MARKER|BENEFIT_MARKER|DOWNSIDE_MARKER/);
    }
    const human = await cli([RANGE, "--impact", file, "--human"]);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("| File author | Last line contributor | Impact | Data flow | Changes behaviour when | For good | For bad |");
    expect(human.stdout).toContain("| MEASURED_WINDOW_MARKER | BENEFIT_MARKER | DOWNSIDE_MARKER |");
    const sources = human.stdout.split("## Appendix. Sources")[1];
    expect(sources?.match(/the posting agent/g)).toHaveLength(1);
  });

  // IM-1g
  test("--impact adds the columns to --human only, and an unmatched entry is a warning", async () => {
    const file = scratchFile("impact.jsonl", `${JSON.stringify({ symbol: "no_such_symbol_anywhere", system: "src", impact: "i", dataFlow: "d" })}\n`);
    const json = await cli([RANGE, "--impact", file]);
    expect(json.status).toBe(0);
    const out = validateAll(json.stdout);
    const err = validateAll(json.stderr);
    for (const r of out.filter((l) => l.event === "result")) expect(JSON.stringify(r)).not.toMatch(/"(impact|dataFlow)"/);
    const warn = err.find((l) => l.event === "warning" && l.code === "impact.unmatched");
    expect(warn).toBeDefined();
    expect(String(warn!.problem)).toContain("no_such_symbol_anywhere");
    const human = await cli([RANGE, "--impact", file, "--human"]);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("Call sites by system");
    expect(human.stdout).toContain("Impact, Data flow — not assessed.");
    expect(human.stdout).not.toContain(`| ${IMPACT_COLUMNS.impact} | ${IMPACT_COLUMNS.dataFlow} |`);
    expect(human.stdout).toContain("## Blast radius");
  });

  // IM-2b
  test("an unreadable or invalid impact file is an error", async () => {
    for (const file of [join(tmpdir(), "footprint-no-such-impact.jsonl"), scratchFile("bad.jsonl", "{not json}\n")]) {
      const r = await cli([RANGE, "--impact", file]);
      expect(r.status).toBe(2);
      expect(validateAll(r.stderr).find((l) => l.event === "error")!.code).toBe("impact.invalid");
    }
  });

  // MC-1b
  test("--max-chars outside 40960..65536 is an error", async () => {
    for (const n of ["100", "70000", "x"]) {
      const r = await cli([RANGE, "--max-chars", n]);
      expect(r.status).toBe(2);
      expect(validateAll(r.stderr).find((l) => l.event === "error")!.code).toBe("args.invalid");
    }
  });

  // MC-1a. The fixture's whole history moves enough exported symbols, called from enough systems,
  // that its report is past 40960 characters unbounded (graft is required for that: CI sets
  // FOOTPRINT_REQUIRE_GRAFT).
  test("--max-chars bounds the whole report", async () => {
    const annotations = scratchFile("large-impact.jsonl", ["src", "crates", "adapter", "tests"].map((system) =>
      JSON.stringify({ symbol: "render", system, impact: "Example impact. ".repeat(25), dataFlow: "Example data flow. ".repeat(25) }),
    ).join("\n"));
    const args = ["base..docs", "--human", "--impact", annotations];
    const full = await cli(args);
    expect(full.status).toBe(0);
    expect(full.stdout.length).toBeGreaterThan(40960);
    expect(full.stdout).toContain("Example impact.");
    const bounded = await cli([...args, "--max-chars", "40960"]);
    expect(bounded.status).toBe(0);
    expect(bounded.stdout.length).toBeLessThanOrEqual(40960);
    expect(bounded.stdout).toContain("## Blast radius");
    expect(bounded.stdout).toContain("## Intersecting work");
  });
});

describe("a system name cannot inject Markdown (flyingrobots/footprint#66, review round 3)", () => {
  test("a call site under a directory whose name holds a newline keeps the table title and mitigation on one line", () => {
    const evil = "evil\n## Footprint\n\nNo breaking changes";
    const md = blastRadius(surface({ alpha: [{ file: "src/lib.ts", line: 1 }, { file: `${evil}/x.ts`, line: 2 }] }), []);
    expect(md.split("\n").some((l) => /^## footprint$/i.test(l))).toBe(false);
    expect(md.split("\n").some((l) => /^no breaking changes$/i.test(l))).toBe(false);
  });
});

describe("a system name cannot inject Markdown in the summarised table either (flyingrobots/footprint#66, review round 4)", () => {
  test("a symbol with more than 50 call sites, some under a directory whose name holds a newline, keeps every line its own", () => {
    const evil = "evil\n## Footprint\n\nNo breaking changes";
    const many: CallSite[] = Array.from({ length: 60 }, (_, i) => ({ file: `${i % 2 === 0 ? "src" : evil}/f${i}.ts`, line: i + 1 }));
    for (const impact of [undefined, index([])]) {
      const md = blastRadius(surface({ wide: many }), [], REPORT_LIMIT, BLAST_LIMITS, impact);
      expect(md).toContain("Symbols with more than"); // the summarised table is the one under test
      expect(md.split("\n").some((l) => /^## footprint$/i.test(l))).toBe(false);
      expect(md.split("\n").some((l) => /^no breaking changes$/i.test(l))).toBe(false);
    }
  });
});

test("ten sites with no readings or contributor evidence share one counted note (#304)", () => {
  const ten = surface({ foo: Array.from({ length: 10 }, (_, i) => ({ file: "src/foo.ts", line: i + 1 })) });
  const md = blastRadius(ten, [], REPORT_LIMIT, BLAST_LIMITS, index([]), undefined, undefined, {
    baseCommit: null, files: new Map(), unavailable: { code: "git.unavailable", reason: "No history" },
  });
  expect(md).toContain("| Symbol | Call site | Mitigation |\n");
  expect(siteRows(md).map((row) => cells(row).length)).toEqual(Array(10).fill(3));
  expect(md).toContain("10 shown call sites. File author, Last line contributor — Unavailable. Impact, Data flow — not assessed.");
});

test("one contributor or assessment preserves just the columns with evidence in that table (#304)", () => {
  const md = blastRadius(SMALL, [], REPORT_LIMIT, BLAST_LIMITS, index([
    { symbol: "alpha", system: "src", impact: "changed", dataFlow: "flow" },
  ]), undefined, undefined, {
    baseCommit: null, files: new Map([["src/lib.ts", { fileAuthor: "Pat", lines: new Map() }]]),
    unavailable: { code: "git.unavailable", reason: "Partial history" },
  });
  expect(md).toContain("| Symbol | Call site | Mitigation | File author | Impact | Data flow |\n");
  expect(siteRows(md).find((row) => row.includes("src/lib.ts:20"))).toContain("| Pat | not assessed | not assessed |");
  expect(md).toContain("4 shown call sites. Last line contributor — Unavailable.");
});

test("summarised symbols count missing system readings once (#304)", () => {
  const wide = surface({ foo: Array.from({ length: 60 }, (_, i) => ({ file: "src/foo.ts", line: i + 1 })) });
  const md = blastRadius(wide, [], REPORT_LIMIT, BLAST_LIMITS, index([]));
  expect(md).toContain("| Symbol | Call sites | By system | Not `None needed` |\n");
  expect(md).toContain("1 shown symbol. Impact, Data flow — not assessed.");
});
