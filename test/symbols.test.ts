// Symbol-overlap logic and Markdown exercised with in-memory tool ports.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { computeOverlap, type PullRequest } from "../src/overlap.ts";
import { analyseSymbols, attribute, changedLines, classifyFile, edgeKey, type Outliner, type SideResult, type Span } from "../src/symbols.ts";
import { isFailure, listOpenPullRequests } from "../src/pulls.ts";
import { parseOutline } from "../src/adapters/graft.ts";
import { renderOverlap } from "../src/render.ts";
import { OVERLAP_BUDGET } from "../src/bound.ts";
import { memoryGh } from "./fakes/gh.ts";
import { symbolHistory, changedAt } from "./fakes/symbol-history.ts";

setDefaultTimeout(0);
const ROOT = resolve(import.meta.dir, "..");

const LIB = [
  "// header comment",
  "export function alpha(): number {",
  "  return 1;",
  "}",
  "",
  "export function beta(): number {",
  "  return 2;",
  "}",
  "",
  "// a comment between",
  "export function delta(): number {",
  "  return 4;",
  "}",
  "",
].join("\n");

type Edit = (lib: string) => string;

const alphaBody: Edit = (s) => s.replace("return 1;", "return 10;");
const alphaBodyAgain: Edit = (s) => s.replace("return 1;", "return 11;");
const betaBody: Edit = (s) => s.replace("return 2;", "return 20;");
const renameAlpha: Edit = (s) => s.replace("export function alpha()", "export function gamma()");

async function fixture(branches: Record<string, { lib?: Edit; lines?: number[]; readme?: boolean }>) {
  const base = { "lib.ts": LIB, "README.md": "# fixture\n" };
  return symbolHistory(base, Object.fromEntries(Object.entries(branches).map(([name, edit]) => [name, {
    files: {
      ...(edit.lib === undefined ? {} : { "lib.ts": edit.lib(LIB) }),
      ...(edit.readme ? { "README.md": `# fixture\n\n${name}\n` } : {}),
    },
    ...(edit.lines === undefined ? {} : { changes: { "lib.ts": changedAt(edit.lines) } }),
  }])));
}

/** Every fixture's pull requests merge into `main` at its first commit, as `gh` reports in `baseRefOid`. */
function pull(number: number, head: string, files: readonly string[], base: string): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files, headCommit: head, baseBranch: "main", baseCommit: base };
}

async function analysed(repo: ReturnType<typeof symbolHistory>, prs: PullRequest[], opts: { graft?: null; outliner?: Outliner; budget?: number } = {}) {
  return (await levels(repo, prs, { ...opts, ...(opts.graft === null ? { outliner: null } : {}) })).overlap;
}

function pr(number: number, head: string, files: readonly string[], baseCommit: string | undefined, extra: Partial<PullRequest> = {}): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files, headCommit: head, baseBranch: "main", ...(baseCommit === undefined ? {} : { baseCommit }), ...extra } as PullRequest;
}

async function levels(repo: ReturnType<typeof symbolHistory>, prs: PullRequest[], opts: { outliner?: Outliner | null; budget?: number } = {}) {
  const fileLevel = computeOverlap([], prs);
  const symbols = await analyseSymbols({
    git: repo.git, prs, conflicts: fileLevel.conflicts, overlapping: [], range: null,
    outliner: opts.outliner === undefined ? repo.outliner : opts.outliner,
    ...(opts.budget === undefined ? {} : { outlineBudget: opts.budget }),
  });
  return { overlap: computeOverlap([], prs, { symbols }), symbols };
}

describe("symbol-level overlap with port fakes", () => {
  test("golden: two pull requests changing different functions of one file are symbol-disjoint, with the symbols named", async () => {
    const repo = await fixture({ a: { lib: alphaBody, lines: [3] }, b: { lib: betaBody, lines: [7] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, repo.heads.b!, ["lib.ts"], repo.main)]);
    expect(o.conflicts).toHaveLength(1);
    const level = o.conflicts[0]!.symbolLevel;
    expect(level.level).toBe("symbol-disjoint");
    expect(level.files).toEqual([{ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 } }]);
    expect(o.conflicts[0]!.reason).toContain("different symbols");
  });

  test("two pull requests changing the same function are symbol-overlapping, naming it", async () => {
    const repo = await fixture({ a: { lib: alphaBody, lines: [3] }, b: { lib: alphaBodyAgain, lines: [3] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, repo.heads.b!, ["lib.ts"], repo.main)]);
    const file = o.conflicts[0]!.symbolLevel.files[0]!;
    expect(file.level).toBe("symbol-overlapping");
    expect(file.shared).toEqual(["alpha"]);
    expect(o.conflicts[0]!.symbolLevel.level).toBe("symbol-overlapping");
  });

  test("a rename read as a removal plus an addition is never reported disjoint from an edit to the old name", async () => {
    const repo = await fixture({ a: { lib: renameAlpha, lines: [2] }, b: { lib: alphaBody, lines: [3] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, repo.heads.b!, ["lib.ts"], repo.main)]);
    const file = o.conflicts[0]!.symbolLevel.files[0]!;
    expect(file.level).not.toBe("symbol-disjoint");
    expect(file.level).toBe("symbol-overlapping");
    expect(file.a!.symbols).toEqual(["alpha", "gamma"]);
    expect(file.shared).toEqual(["alpha"]);
  });

  test("graft absent leaves every shared file undetermined, and the edge separates waves as file-level does", async () => {
    const repo = await fixture({ a: { lib: alphaBody, lines: [3] }, b: { lib: betaBody, lines: [7] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, repo.heads.b!, ["lib.ts"], repo.main)], { graft: null });
    const file = o.conflicts[0]!.symbolLevel.files[0]!;
    expect(file).toMatchObject({ path: "lib.ts", level: "undetermined", code: "graft.not_resolved" });
    expect(file.reason).toContain("graft");
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [1] }, { wave: 2, pullRequests: [2] }]);
  });

  test("a non-code shared file is undetermined without spending a graft call", async () => {
    const repo = await fixture({ a: { readme: true }, b: { readme: true } });
    let calls = 0;
    const counting: Outliner = async () => { calls += 1; return { code: "graft.outline_failed", reason: "never" }; };
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["README.md"], repo.main), pull(2, repo.heads.b!, ["README.md"], repo.main)], { outliner: counting });
    expect(o.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ path: "README.md", level: "undetermined", code: "language.unsupported" });
    expect(calls).toBe(0);
  });

  test("both sides changing lines outside every symbol is undetermined; one side alone still decides by the symbols", async () => {
    const header: Edit = (s) => s.replace("// header comment", "// header comment, edited");
    const between: Edit = (s) => s.replace("// a comment between", "// a comment between, edited");
    const both = await fixture({ a: { lib: header, lines: [1] }, b: { lib: between, lines: [10] } });
    const o = await analysed(both, [pull(1, both.heads.a!, ["lib.ts"], both.main), pull(2, both.heads.b!, ["lib.ts"], both.main)]);
    expect(o.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "symbols.outside" });

    const one = await fixture({ a: { lib: (s) => alphaBody(header(s)), lines: [1, 3] }, b: { lib: betaBody, lines: [7] } });
    const p = await analysed(one, [pull(1, one.heads.a!, ["lib.ts"], one.main), pull(2, one.heads.b!, ["lib.ts"], one.main)]);
    expect(p.conflicts[0]!.symbolLevel.files[0]).toEqual({ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 2 }, b: { symbols: ["beta"], outside: 0 } });
  });

  test("past the outline budget a file is undetermined", async () => {
    const repo = await fixture({ a: { lib: alphaBody, lines: [3] }, b: { lib: betaBody, lines: [7] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, repo.heads.b!, ["lib.ts"], repo.main)], { budget: 1 });
    expect(o.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "budget.spent" });
    expect(o.symbolAnalysis.outlinesRun).toBe(1);

  });

  test("a pull request whose head commit is not in the local repository is undetermined, naming git fetch", async () => {
    const repo = await fixture({ a: { lib: alphaBody, lines: [3] } });
    const o = await analysed(repo, [pull(1, repo.heads.a!, ["lib.ts"], repo.main), pull(2, "0123456789abcdef0123456789abcdef01234567", ["lib.ts"], repo.main)]);
    const file = o.conflicts[0]!.symbolLevel.files[0]!;
    expect(file).toMatchObject({ level: "undetermined", code: "git.head_missing" });
    expect(file.reason).toContain("git fetch");
  });
});

describe("symbol-level overlap, computed", () => {
  test("changed lines keep whitespace-only lines, listed apart, and read both sides of a hunk", () => {
    const diff = [
      "diff --git a/x.ts b/x.ts",
      "--- a/x.ts",
      "+++ b/x.ts",
      "@@ -3 +3,2 @@",
      "-  return 1;",
      "+  return 10;",
      "+",
      "@@ -9,0 +11,1 @@",
      "+export const z = 1;",
    ].join("\n");
    expect(changedLines(diff)).toEqual({ binary: false, hunks: 2, old: [3], new: [3, 4, 11], blank: { old: [], new: [4] } });
  });

  test("attribution names every symbol whose span holds a line, and counts the rest", () => {
    const spans = [{ symbol: "alpha", start: 2, end: 4 }, { symbol: "beta", start: 6, end: 8 }];
    expect(attribute([3, 7, 10], spans)).toEqual({ symbols: ["alpha", "beta"], outside: 1 });
    // A whitespace-only line counts for a span that holds it, and toward nothing outside every span.
    expect(attribute([3, 10], spans, [3, 10])).toEqual({ symbols: ["alpha"], outside: 0 });
  });

  test("an outline that is partial, refused, or of another contract is a failure, not an empty jump table", () => {
    expect(parseOutline('{"_schema":{"id":"graft.cli.read_outline","version":"3.0.0"},"jumpTable":[{"symbol":"a","kind":"function","start":1,"end":2}],"outline":[],"path":"x.ts"}')).toEqual([{ symbol: "a", kind: "function", start: 1, end: 2 }]);
    expect(parseOutline('{"_schema":{"id":"graft.cli.read_outline","version":"3.0.0"},"jumpTable":[],"outline":[],"path":"x.ts","partial":true}')).toMatchObject({ code: "graft.outline_partial" });
    expect(parseOutline('{"_schema":{"id":"graft.cli.read_outline","version":"3.0.0"},"path":"x.ts","projection":"refused","reason":"too big"}')).toMatchObject({ code: "graft.outline_refused" });
    expect(parseOutline('{"_schema":{"id":"graft.cli.read_outline","version":"4.0.0"},"jumpTable":[]}')).toMatchObject({ code: "graft.outline_unreadable" });
    expect(parseOutline("not json")).toMatchObject({ code: "graft.outline_unreadable" });
  });

  test("classification: disjoint, overlapping, and undetermined carrying the first side's reason", () => {
    const side = (symbols: string[], outside = 0): SideResult => ({ ok: true, touched: { symbols, outside } });
    expect(classifyFile("x.ts", side(["a"]), side(["b"]))).toEqual({ path: "x.ts", level: "symbol-disjoint", a: { symbols: ["a"], outside: 0 }, b: { symbols: ["b"], outside: 0 } });
    expect(classifyFile("x.ts", side(["a", "c"]), side(["c", "b"]))).toMatchObject({ level: "symbol-overlapping", shared: ["c"] });
    expect(classifyFile("x.ts", side(["a"], 1), side(["b"], 2))).toMatchObject({ level: "undetermined", code: "symbols.outside" });
    expect(classifyFile("x.ts", { ok: false, code: "git.head_missing", reason: "gone" }, side(["b"]))).toEqual({ path: "x.ts", level: "undetermined", code: "git.head_missing", reason: "gone" });
  });

  test("waves: a symbol-disjoint edge shares a wave; overlapping and undetermined edges separate", () => {
    const prs = [1, 2, 3, 4].map((n) => ({ number: n, title: `${n}`, isDraft: false, files: n <= 2 ? ["x.ts"] : ["y.ts"] }));
    const levels = new Map([
      ["1-2", { level: "symbol-disjoint" as const, files: [{ path: "x.ts", level: "symbol-disjoint" as const, a: { symbols: ["a"], outside: 0 }, b: { symbols: ["b"], outside: 0 } }] }],
      ["3-4", { level: "undetermined" as const, files: [{ path: "y.ts", level: "undetermined" as const, code: "graft.not_resolved" as const, reason: "no graft" }] }],
    ]);
    const o = computeOverlap([], prs, { symbols: { edges: levels, overlapping: new Map(), analysis: { outlinesRun: 0, outlineBudget: 0, outlineTimeoutMs: 0, remoteCalls: 0, remoteBudget: 0, remoteTimeoutMs: 0 } } });
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [1, 2, 3] }, { wave: 2, pullRequests: [4] }]);
    expect(o.conflicts).toHaveLength(2);
  });

  test("without a symbol analysis every edge is undetermined, so the waves are file-level", () => {
    const o = computeOverlap([], [{ number: 1, title: "1", isDraft: false, files: ["x.ts"] }, { number: 2, title: "2", isDraft: false, files: ["x.ts"] }]);
    expect(o.conflicts[0]!.symbolLevel).toEqual({ level: "undetermined", files: [{ path: "x.ts", level: "undetermined", code: "symbols.not_analysed", reason: "symbol-level analysis was not run" }] });
    expect(o.waves).toHaveLength(2);
  });
});

describe("the overlap schema 2.10.0", () => {
  const schema = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8")) as Record<string, unknown>;
  const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
  const record = (overlap: unknown) => ({ event: "result", t: 1, seq: 2, run: "r", range: "a...b", overlap, merged_since_base: { status: "unavailable", merge_base: null, target_commit: null, target_ref: "base", target_branch: null, repository: null, pull_requests: [], reason: { code: "git.target_merge_base", reason: "unresolved" } }, digest: "0".repeat(64), _schema: { id: "footprint.overlap", version: "2.10.0" } });
  const prs = [{ number: 1, title: "1", isDraft: false, files: ["x.ts"] }, { number: 2, title: "2", isDraft: false, files: ["x.ts"] }];

  // Bot review of #98: git can exit 1 naming no file (a directory-rename split).
  test("a conflicted merge with no named file validates, keeps the edge apart, and says no file was named", () => {
    const conflicted = { result: "conflicted" as const, paths: [] as string[] };
    const merges = { edges: new Map([[edgeKey(1, 2), conflicted]]), overlapping: new Map(), base: { result: "clean" as const }, analysis: { fetch: true, mergesRun: 1, mergeBudget: 300, mergeTimeoutMs: 10_000, fetched: 0, fetchBudget: 100, fetchTimeoutMs: 30_000 } };
    const overlap = computeOverlap([], prs, { merges });
    expect(validate(record(overlap))).toBe(true);
    expect(overlap.waves.length).toBe(2);
    expect(overlap.conflicts[0]!.reason).toContain("names no single file");
    expect(renderOverlap(overlap, 10)).not.toMatch(/conflicts in ,|conflicts in \s*$/m);
  });

  test("every undetermined code src/symbols.ts and the graft adapter can produce is one the schema accepts", () => {
    // src/symbols.ts's codes, and the outline codes of the graft adapter, whose outlines symbols.ts
    // reports per file. The adapter's struct review and struct exports codes belong to other results.
    const codesIn = (f: string) => [...readFileSync(join(ROOT, f), "utf8").matchAll(/code: "([a-z]+\.[a-z_]+)"/g)].map((m) => m[1]!);
    const all = [...codesIn("src/symbols.ts"), ...codesIn("src/adapters/graft.ts").filter((c) => c.startsWith("graft.outline_"))];
    const produced = [...new Set(all)].filter((c) => c !== "symbols.cleanup_failed").sort();
    expect(produced.filter((c) => c.startsWith("graft.outline_")).length).toBeGreaterThan(0);
    const defs = (schema as { $defs: { fileLevel: { properties: { code: { enum: string[] } } } } }).$defs;
    expect(produced.length).toBeGreaterThan(10);
    for (const code of produced) expect(defs.fileLevel.properties.code.enum).toContain(code);
  });

  test("a result whose edges, overlaps and base carry a merge result validates; one without does not (flyingrobots/footprint#80)", () => {
    const o = computeOverlap(["x.ts"], prs);
    expect(validate(record(o))).toBe(true);
    expect(validate(record({ ...o, conflicts: o.conflicts.map(({ merge: _, ...rest }) => rest) }))).toBe(false);
    expect(validate(record({ ...o, overlapping: o.overlapping.map(({ merge: _, ...rest }) => rest) }))).toBe(false);
    const { baseMerge: _b, ...noBase } = o;
    expect(validate(record(noBase))).toBe(false);
    expect(validate(record({ ...o, baseMerge: { result: "conflicted", paths: ["x.ts"] } }))).toBe(true);
    expect(validate(record({ ...o, baseMerge: { result: "unavailable", code: "git.merge_tree_unsupported", reason: "old git" } }))).toBe(true);
  });

  test("every unavailable code a merge can produce (src/merge.ts) is one the schema accepts", () => {
    const source = readFileSync(join(ROOT, "src/merge.ts"), "utf8");
    const declared = [...source.matchAll(/\| "((?:merge|git)\.[a-z_]+)"/g)].map((m) => m[1]!);
    const defs = (schema as { $defs: { merge: { oneOf: Array<{ properties: { code?: { enum: string[] } } }> } } }).$defs;
    const codes = defs.merge.oneOf.flatMap((o) => o.properties.code?.enum ?? []);
    expect(declared.length).toBeGreaterThanOrEqual(8);
    expect([...declared].sort()).toEqual([...codes].sort());
  });

  test("a result whose edges carry symbolLevel validates; an edge without it does not", () => {
    const o = computeOverlap(["x.ts"], prs);
    expect(validate(record(o))).toBe(true);
    const stripped = { ...o, conflicts: o.conflicts.map(({ symbolLevel: _, ...rest }) => rest) };
    expect(validate(record(stripped))).toBe(false);
    const noOverlapLevel = { ...o, overlapping: o.overlapping.map(({ symbolLevel: _, ...rest }) => rest) };
    expect(validate(record(noOverlapLevel))).toBe(false);
  });
});

describe("the overlap section with symbol levels", () => {
  const disjoint = { level: "symbol-disjoint" as const, files: [{ path: "x.ts", level: "symbol-disjoint" as const, a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 } }] };
  const undetermined = { level: "undetermined" as const, files: [{ path: "README.md", level: "undetermined" as const, code: "language.unsupported" as const, reason: "graft has no grammar for .md files" }] };

  test("names the symbols of a disjoint file and the reason of an undetermined one", () => {
    const prs = [{ number: 1, title: "one", isDraft: false, files: ["x.ts"] }, { number: 2, title: "two", isDraft: false, files: ["x.ts", "README.md"] }];
    const o = computeOverlap(["x.ts", "README.md"], prs, { self: 1, symbols: { edges: new Map([["1-2", { level: "undetermined" as const, files: [...disjoint.files, ...undetermined.files] }]]), overlapping: new Map([[2, { level: "undetermined" as const, files: [...disjoint.files, ...undetermined.files] }]]), analysis: { outlinesRun: 4, outlineBudget: 24, outlineTimeoutMs: 20000, remoteCalls: 0, remoteBudget: 0, remoteTimeoutMs: 0 } } });
    const md = renderOverlap(o, OVERLAP_BUDGET);
    expect(md).toContain("`alpha`");
    expect(md).toContain("`beta`");
    expect(md).toContain("graft has no grammar for .md files");
  });

  test("100 edges with symbol levels fit the overlap budget and count what was omitted", () => {
    const prs = Array.from({ length: 101 }, (_, i) => ({ number: i + 1, title: `pull request ${i + 1} ${"x".repeat(60)}`, isDraft: false, files: ["x.ts"] }));
    const edges = new Map<string, typeof disjoint>();
    for (let b = 2; b <= 101; b += 1) edges.set(`1-${b}`, disjoint);
    const overlapping = new Map<number, typeof disjoint>();
    for (let b = 2; b <= 101; b += 1) overlapping.set(b, disjoint);
    const o = computeOverlap(["x.ts"], prs, { self: 1, symbols: { edges, overlapping, analysis: { outlinesRun: 24, outlineBudget: 24, outlineTimeoutMs: 20000, remoteCalls: 0, remoteBudget: 0, remoteTimeoutMs: 0 } } });
    const md = renderOverlap(o, OVERLAP_BUDGET);
    expect(md.length).toBeLessThanOrEqual(OVERLAP_BUDGET);
    expect(md).toMatch(/\d+ more pull requests? omitted/);
  });
});

describe("symbol-level overlap, review follow-ups (flyingrobots/footprint#56)", () => {
  test("a whitespace-only line inside a symbol is attributed to it; one outside every symbol counts toward nothing", async () => {
    const r = symbolHistory({ "lib.ts": LIB }, {
      a: { files: { "lib.ts": LIB.replace("  return 1;\n", "  return 1;\n    \n") }, changes: { "lib.ts": changedAt([], [4], [4]) } },
      b: { files: { "lib.ts": alphaBody(LIB) }, changes: { "lib.ts": changedAt([3]) } },
      c: { files: { "lib.ts": LIB.replace("}\n\nexport function beta", "}\n\n\nexport function beta") }, changes: { "lib.ts": changedAt([], [5], [5]) } },
      d: { files: { "lib.ts": LIB.replace("// header comment", "// header comment, edited") }, changes: { "lib.ts": changedAt([1]) } },
    });
    const inside = await levels(r, [pr(1, r.heads.a!, ["lib.ts"], r.main), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(inside.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"] });
    const outside = await levels(r, [pr(3, r.heads.c!, ["lib.ts"], r.main), pr(4, r.heads.d!, ["lib.ts"], r.main)]);
    expect(outside.overlap.conflicts[0]!.symbolLevel.files[0]).toEqual({ path: "lib.ts", level: "symbol-disjoint", a: { symbols: [], outside: 0 }, b: { symbols: [], outside: 2 } });
  });

  test("an outline that is valid JSON of the wrong shape is unreadable, not a throw", () => {
    expect(parseOutline("null")).toMatchObject({ code: "graft.outline_unreadable" });
    expect(parseOutline("42")).toMatchObject({ code: "graft.outline_unreadable" });
    expect(parseOutline('{"_schema":{"id":"graft.cli.read_outline","version":"3.0.0"},"jumpTable":[null],"outline":[],"path":"x.ts"}')).toMatchObject({ code: "graft.outline_unreadable" });
  });

  test("one blob at two paths is outlined once per path, never answered with the other path's outline", async () => {
    const r = symbolHistory({ "a.ts": LIB, "a.tsx": LIB }, {
      a: { files: { "a.ts": alphaBody(LIB), "a.tsx": alphaBody(LIB) }, changes: { "a.ts": changedAt([3]), "a.tsx": changedAt([3]) } },
      b: { files: { "a.ts": betaBody(LIB), "a.tsx": betaBody(LIB) }, changes: { "a.ts": changedAt([7]), "a.tsx": changedAt([7]) } },
    });
    const refusesTsx: Outliner = async (content, path) => (path.endsWith(".tsx") ? { code: "graft.outline_refused", reason: "stand-in refuses .tsx" } : r.outliner(content, path));
    const { overlap } = await levels(r, [pr(1, r.heads.a!, ["a.ts", "a.tsx"], r.main), pr(2, r.heads.b!, ["a.ts", "a.tsx"], r.main)], { outliner: refusesTsx });
    const files = overlap.conflicts[0]!.symbolLevel.files;
    expect(files.find((f) => f.path === "a.ts")).toMatchObject({ level: "symbol-disjoint" });
    expect(files.find((f) => f.path === "a.tsx")).toMatchObject({ level: "undetermined", code: "graft.outline_refused" });
  });

  test("no outline call is spent on a pair already known to be undetermined", async () => {
    const other = `${LIB}// other\n`;
    const r = symbolHistory({ "lib.ts": LIB, "other.ts": other }, {
      a: { files: { "lib.ts": alphaBody(LIB) }, changes: { "lib.ts": changedAt([3]) } },
      c: { files: { "other.ts": alphaBody(other) }, changes: { "other.ts": changedAt([3]) } },
      d: { files: { "other.ts": betaBody(other) }, changes: { "other.ts": changedAt([7]) } },
    });
    const missing = "0123456789abcdef0123456789abcdef01234567";
    const { overlap, symbols } = await levels(r, [pr(1, r.heads.a!, ["lib.ts"], r.main), pr(2, missing, ["lib.ts"], r.main), pr(3, r.heads.c!, ["other.ts"], r.main), pr(4, r.heads.d!, ["other.ts"], r.main)], { budget: 3 });
    expect(overlap.conflicts.find((c) => c.a === 1)!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "git.head_missing" });
    expect(overlap.conflicts.find((c) => c.a === 3)!.symbolLevel.level).toBe("symbol-disjoint");
    expect(symbols.analysis.outlinesRun).toBe(3);
  });

  test("a side listed as changing a file its own diff does not change is undetermined, not an empty side", async () => {
    const r = symbolHistory({ "lib.ts": LIB, "README.md": "# r\n" }, { a: { files: { "README.md": "# r\n\na\n" }, changes: { "README.md": changedAt([], [2, 3], [2]) } }, b: { files: { "lib.ts": alphaBody(LIB) }, changes: { "lib.ts": changedAt([3]) } } });
    const { overlap } = await levels(r, [pr(1, r.heads.a!, ["lib.ts", "README.md"], r.main), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ path: "lib.ts", level: "undetermined", code: "symbols.file_unchanged" });
  });

  test("a head that moved while the files were listed leaves that pull request's files undetermined", async () => {
    const repo = symbolHistory({ "lib.ts": LIB }, {
      a: { files: { "lib.ts": alphaBody(LIB) }, changes: { "lib.ts": changedAt([3]) } },
      b: { files: { "lib.ts": betaBody(LIB) }, changes: { "lib.ts": changedAt([7]) } },
      b2: { from: "b", files: { "lib.ts": alphaBodyAgain(betaBody(LIB)) }, changes: { "lib.ts": changedAt([3, 7]) } },
    });
    const { a, b, b2 } = repo.heads;
    const row = (number: number, headCommit: string) => ({
      number, title: `${number}`, isDraft: false, headCommit, headBranch: `h${number}`, crossRepository: false,
      baseBranch: "main", baseCommit: repo.main,
    });
    const gh = memoryGh({
      listings: [[row(1, a!), row(2, b!)], [row(1, a!), row(2, b2!)]],
      files: { 1: ["lib.ts"], 2: ["lib.ts"] },
    });
    const pulls = await listOpenPullRequests(gh);
    if (isFailure(pulls)) throw new Error(pulls.reason);
    const { overlap } = await levels(repo, [...pulls.pullRequests]);
    expect(overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "gh.head_moved" });
  });
});
