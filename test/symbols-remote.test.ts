// Remote symbol-overlap logic with independently specified Git and GitHub evidence.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { computeOverlap, type PullRequest } from "../src/overlap.ts";
import { analyseSymbols, type Outliner } from "../src/symbols.ts";
import { parseCompare } from "../src/adapters/gh-remote.ts";
import type { Remote } from "../src/remote.ts";
import { memoryGh, type GhWorld } from "./fakes/gh.ts";
import { changedAt, fixtureSpans, symbolHistory } from "./fakes/symbol-history.ts";

setDefaultTimeout(0);
const ROOT = resolve(import.meta.dir, "..");

const LIB = ["// header", "export function alpha(): number {", "  return 1;", "}", "", "export function beta(): number {", "  return 2;", "}", ""].join("\n");
const alphaBody = (s: string) => s.replace("return 1;", "return 10;");
const alphaBodyAgain = (s: string) => s.replace("return 1;", "return 11;");
const betaBody = (s: string) => s.replace("return 2;", "return 20;");


interface Edit {
  readonly content: string;
  readonly line: number;
  readonly added: string;
}
const ALPHA = { content: alphaBody(LIB), line: 3, added: "  return 10;" };
const ALPHA_AGAIN = { content: alphaBodyAgain(LIB), line: 3, added: "  return 11;" };
const BETA = { content: betaBody(LIB), line: 7, added: "  return 20;" };

function world(edits: Record<string, Edit>, { base, local = [] }: { base?: string; local?: string[] } = {}) {
  const history = symbolHistory({ "lib.ts": LIB }, Object.fromEntries(Object.entries(edits).map(([name, edit]) =>
    [name, { files: { "lib.ts": edit.content }, changes: { "lib.ts": changedAt([edit.line]) } }],
  )), Object.keys(edits).filter((name) => !local.includes(name)));
  const compares = Object.fromEntries(Object.entries(edits).map(([name, edit]) => {
    const sha = history.heads[name]!;
    const previous = LIB.split("\n")[edit.line - 1];
    const patch = `@@ -${edit.line} +${edit.line} @@\n-${previous}\n+${edit.added}`;
    return [`${base ?? history.main}...${sha}`, { mergeBase: history.main, patches: new Map([["lib.ts", patch]]) }];
  }));
  const contents = Object.fromEntries([
    [`${history.main}:lib.ts`, LIB],
    ...Object.entries(edits).map(([name, edit]) => [`${history.heads[name]!}:lib.ts`, edit.content]),
  ]);
  return { ...history, answers: { compares, contents } satisfies GhWorld };
}

function pr(number: number, head: string, base: string | undefined, extra: Partial<PullRequest> = {}): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files: ["lib.ts"], headCommit: head, baseBranch: "main", ...(base === undefined ? {} : { baseCommit: base }), ...extra } as PullRequest;
}


async function run(
  w: ReturnType<typeof world>, prs: PullRequest[], remote: Remote | null, outliner: Outliner = w.outliner,
) {
  const fileLevel = computeOverlap([], prs);
  const symbols = await analyseSymbols({ git: w.git, prs, conflicts: fileLevel.conflicts, overlapping: [], range: null, outliner, remote });
  return { overlap: computeOverlap([], prs, { symbols }), symbols };
}

const file0 = (r: Awaited<ReturnType<typeof run>>) => r.overlap.conflicts[0]!.symbolLevel.files[0]!;

describe("remote symbol overlap with port fakes", () => {
  test("the same function changed by both remote sides is symbol-overlapping", async () => {
    const w = world({ a: ALPHA, b: ALPHA_AGAIN });
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], memoryGh(w.answers).remote);
    expect(file0(r)).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"], github: ["a", "b"] });
  });

  test("the merge base is the compare's, not baseRefOid: the base content is read at it", async () => {
    const moved = "1111111111111111111111111111111111111111";
    const w = world({ a: ALPHA, b: BETA }, { base: moved });
    const remote = memoryGh(w.answers).remote;
    const contentReads: { sha: string; uncached: boolean }[] = [];
    const tracking = {
      ...remote,
      async content(sha: string, path: string) {
        const before = remote.stats().calls;
        const result = await remote.content(sha, path);
        contentReads.push({ sha, uncached: remote.stats().calls > before });
        return result;
      },
    };
    const r = await run(w, [pr(1, w.heads.a!, moved), pr(2, w.heads.b!, moved)], tracking);
    expect(file0(r)).toMatchObject({ level: "symbol-disjoint" });
    expect(contentReads.filter((c) => c.sha === w.main && c.uncached)).toHaveLength(1);
    expect(contentReads.some((c) => c.sha === moved)).toBe(false);
  });

  test("a base commit missing locally is read over the API too, while the head is local", async () => {
    const absent = "2222222222222222222222222222222222222222";
    const w = world({ a: ALPHA, local: BETA }, { local: ["local"] });
    const head = w.heads.local!;
    const compares = { ...w.answers.compares, [`${absent}...${head}`]: w.answers.compares[`${w.main}...${head}`]! };
    const remote = memoryGh({ ...w.answers, compares }).remote;
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, head, absent)], remote);
    expect(file0(r)).toMatchObject({ level: "symbol-disjoint", a: { symbols: ["alpha"] }, b: { symbols: ["beta"] }, github: ["a", "b"] });
  });

  test("without a remote, or when the API cannot read it, the file stays undetermined with the reason", async () => {
    const w = world({ a: ALPHA, b: BETA });
    const prs = [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)];
    const none = await run(w, prs, null);
    expect(file0(none)).toMatchObject({ level: "undetermined", code: "git.head_missing" });
    const failed = await run(w, prs, memoryGh().remote);
    expect(file0(failed)).toMatchObject({ level: "undetermined", code: "gh.remote_failed" });
    expect(file0(failed).reason).toContain("404");
    expect(file0(failed).reason).toContain("git fetch <the repository gh lists> pull/1/head");
  });

  test("past the remote call budget a file is undetermined, gh.budget_spent", async () => {
    const w = world({ a: ALPHA, b: BETA });
    const remote = memoryGh({ ...w.answers, remoteBudget: 1 }).remote;
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], remote);
    expect(file0(r)).toMatchObject({ level: "undetermined", code: "gh.budget_spent" });
    expect(remote.stats().calls).toBe(1);
    expect(r.symbols.analysis).toMatchObject({ remoteCalls: 1, remoteBudget: 1 });
  });

  test("a head that moved, or whose base is unknown, spends no API call", async () => {
    const w = world({ a: ALPHA, b: BETA });
    const remote = memoryGh(w.answers).remote;
    const moved = await run(w, [pr(1, w.heads.a!, w.main, { headMoved: true }), pr(2, w.heads.b!, w.main)], remote);
    expect(file0(moved)).toMatchObject({ level: "undetermined", code: "gh.head_moved" });
    const unknownBase = await run(w, [pr(1, w.heads.a!, undefined), pr(2, w.heads.b!, w.main)], remote);
    expect(file0(unknownBase)).toMatchObject({ level: "undetermined", code: "git.head_missing" });
    expect(remote.stats().calls).toBe(0);
  });

  test("a merge base the compare does not state exactly leaves the file undetermined", async () => {
    const w = world({ a: ALPHA, b: BETA });
    const key = `${w.main}...${w.heads.a!}`;
    const prs = [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)];
    for (const bad of [{ files: [] }, { merge_base_commit: { sha: "main" }, files: [] }, { merge_base_commit: { sha: w.main.toUpperCase() }, files: [] }]) {
      const remote = memoryGh({ ...w.answers, compares: { ...w.answers.compares, [key]: parseCompare(JSON.stringify(bad)) } }).remote;
      expect(file0(await run(w, prs, remote))).toMatchObject({ level: "undetermined", code: "gh.compare_unpinned" });
    }
    const garbled = memoryGh({ ...w.answers, compares: { ...w.answers.compares, [key]: parseCompare("not json") } }).remote;
    expect(file0(await run(w, prs, garbled))).toMatchObject({ code: "gh.compare_unpinned" });
  });

  test("a file the compare lists without a patch, renamed, or not at all is undetermined, never an empty side", () => {
    const sha = "a".repeat(40);
    const body = (files: unknown[]) => JSON.stringify({ merge_base_commit: { sha }, files });
    const noPatch = parseCompare(body([{ filename: "x.ts", status: "modified" }]));
    const renamed = parseCompare(body([{ filename: "y.ts", previous_filename: "x.ts", status: "renamed", patch: "@@ -1 +1 @@\n-a\n+b" }]));
    const ok = parseCompare(body([{ filename: "z.ts", status: "modified", patch: "@@ -1 +1 @@\n-a\n+b" }]));
    if ("code" in noPatch || "code" in renamed || "code" in ok) throw new Error("compare should parse");
    expect(ok.mergeBase).toBe(sha);
    expect(noPatch.patches.get("x.ts")).toMatchObject({ code: "gh.patch_unavailable" });
    expect(renamed.patches.get("y.ts")).toMatchObject({ code: "gh.patch_unavailable" });
    expect(ok.patches.get("z.ts")).toBe("@@ -1 +1 @@\n-a\n+b");
    expect(ok.patches.has("x.ts")).toBe(false);
  });


  test("a shared file the compare did not list is gh.compare_incomplete", async () => {
    const w = world({ a: ALPHA, b: BETA });
    const key = `${w.main}...${w.heads.a!}`;
    const compare = { mergeBase: w.main, patches: new Map([["other.ts", "@@ -1 +1 @@\n-a\n+b"]]) };
    const remote = memoryGh({ ...w.answers, compares: { ...w.answers.compares, [key]: compare } }).remote;
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], remote);
    expect(file0(r)).toMatchObject({ level: "undetermined", code: "gh.compare_incomplete" });
  });

  test("contents over 1 MiB are gh.content_too_large and are never outlined", async () => {
    const w = world({ a: ALPHA, b: BETA });
    let outlinedBig = 0;
    const counting: Outliner = async (c) => { if (c.length > 1024 * 1024) outlinedBig += 1; return fixtureSpans(c); };
    const contents = { ...w.answers.contents, [`${w.heads.a!}:lib.ts`]: `${ALPHA.content}// ${"x".repeat(1024 * 1024)}\n` };
    const remote = memoryGh({ ...w.answers, contents }).remote;
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], remote, counting);
    expect(file0(r)).toMatchObject({ level: "undetermined", code: "gh.content_too_large" });
    expect(outlinedBig).toBe(0);
  });
});

describe("the remote symbol schema", () => {
  test("the schema accepts github and every code the remote reader can produce, and the current version, 2.10.0, is declared", () => {
    const schema = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8")) as { $defs: { fileLevel: { properties: { code: { enum: string[] }; github: unknown } } }; properties: { _schema: { properties: { version: { const: string } } } } };
    expect(schema.properties._schema.properties.version.const).toBe("2.10.0");
    expect(schema.$defs.fileLevel.properties.github).toBeDefined();
    // The remote reader is its rules (src/remote.ts) and its gh calls (src/adapters/gh-remote.ts, flyingrobots/footprint#107).
    const source = ["src/remote.ts", "src/adapters/gh-remote.ts"].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");
    const produced = [...new Set([...source.matchAll(/"(gh\.[a-z_]+)"/g)].map((m) => m[1]!))].sort();
    expect(produced.length).toBeGreaterThanOrEqual(7);
    // Commit associations report limitations on merged_since_base, never on symbol evidence.
    const commitOnly = new Set(["gh.commit_pulls_truncated", "gh.commit_unpinned", "gh.response_invalid"]);
    for (const code of produced.filter((value) => !commitOnly.has(value))) {
      expect(schema.$defs.fileLevel.properties.code.enum).toContain(code);
    }
    for (const code of commitOnly) expect(produced).toContain(code);
  });
});
