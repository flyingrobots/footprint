// Real Git and gh transport contracts for the remote symbol-overlap logic.
import { gitReadQueries } from "../src/adapters/git/reads.ts";
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { computeOverlap, type PullRequest } from "../src/overlap.ts";
import { analyseSymbols, type Outliner, type Span } from "../src/symbols.ts";
import { ghRemote } from "../src/adapters/gh-remote.ts";
import { importHistory } from "./fixtures/git-history.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const SCRATCH = mkdtempSync(join(tmpdir(), "footprint-remote-"));
function scratch(prefix: string): string {
  return mkdtempSync(join(SCRATCH, prefix));
}
afterAll(() => rmSync(SCRATCH, { recursive: true, force: true }));

async function git(cwd: string, ...args: string[]): Promise<string> {
  const p = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err}`);
  return out.trim();
}

const LIB = ["// header", "export function alpha(): number {", "  return 1;", "}", "", "export function beta(): number {", "  return 2;", "}", ""].join("\n");
const alphaBody = (s: string) => s.replace("return 1;", "return 10;");
const betaBody = (s: string) => s.replace("return 2;", "return 20;");

function spansOf(content: string): Span[] {
  const lines = content.split("\n");
  const spans: Span[] = [];
  lines.forEach((l, i) => {
    const m = /^export function (\w+)/.exec(l);
    if (m === null) return;
    let end = i;
    while (end < lines.length - 1 && !lines[end]!.startsWith("}")) end += 1;
    spans.push({ symbol: m[1]!, start: i + 1, end: end + 1 });
  });
  return spans;
}
const standIn: Outliner = async (content) => spansOf(content);

type Answers = Record<string, { out?: string; err?: string; code?: number; sleep?: number }>;

/** A real subprocess serving canned GitHub answers and logging its exact argument bytes. */
function fakeGh(answers: Answers, lists?: { rows: object[]; files: Record<number, string[]> }): { gh: string; calls: () => string[][] } {
  const dir = scratch("gh-");
  const gh = join(dir, "gh");
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const script = ["#!/bin/sh", "set -e", `printf '%s\\0' "$@" > ${quote(join(dir, "call-"))}"$$"`];
  if (lists !== undefined) {
    const rows = join(dir, "rows.json");
    writeFileSync(rows, JSON.stringify(lists.rows));
    script.push('case "$1 $2" in', `  "pr list") exec /bin/cat ${quote(rows)} ;;`, '  "pr diff") case "$3" in');
    for (const [number, files] of Object.entries(lists.files)) {
      const output = join(dir, `pr-${number}.txt`);
      writeFileSync(output, files.join("\n") + "\n");
      script.push(`    ${quote(number)}) exec /bin/cat ${quote(output)} ;;`);
    }
    script.push("    *) exit 0 ;;", "  esac ;;", "esac");
  }
  script.push('if [ "$1" != api ]; then exit 1; fi', "for endpoint; do :; done", 'case "$endpoint" in');
  for (const [i, [endpoint, response]] of Object.entries(answers).entries()) {
    script.push(`  ${quote(endpoint)})`);
    if (response.sleep !== undefined) script.push(`    /bin/sleep ${response.sleep / 1000}`);
    if (response.err !== undefined) script.push(`    printf '%s\\n' ${quote(response.err)} >&2`);
    if (response.out !== undefined) {
      const output = join(dir, `response-${i}`);
      writeFileSync(output, response.out);
      script.push(`    /bin/cat ${quote(output)}`);
    }
    script.push(`    exit ${response.code ?? 0} ;;`);
  }
  script.push("  *) printf '%s\\n' 'gh: Not Found (HTTP 404)' >&2; exit 1 ;;", "esac");
  writeFileSync(gh, script.join("\n") + "\n", { mode: 0o755 });
  return {
    gh,
    calls: () => readdirSync(dir).filter((file) => file.startsWith("call-")).map((file) =>
      readFileSync(join(dir, file), "utf8").split("\0").slice(0, -1)),
  };
}

const RAW = ["-H", "Accept: application/vnd.github.raw"];
const comparePath = (base: string, head: string) => `repos/{owner}/{repo}/compare/${base}...${head}`;
const contentsPath = (sha: string, path: string) => `repos/{owner}/{repo}/contents/${path}?ref=${sha}`;


interface World { dir: string; main: string; heads: Readonly<Record<string, string>>; answers: Answers }

/**
 * Build the GitHub objects in one import, then fetch only the refs the runner should know.
 * A file:// fetch transfers reachable objects, so undisclosed PR heads are genuinely absent.
 */
async function world(edits: Record<string, (s: string) => string>, local: readonly string[] = []): Promise<World> {
  const full = await importHistory(scratch("objects-"), { "lib.ts": LIB },
    Object.fromEntries(Object.entries(edits).map(([name, edit]) => [name, { files: { "lib.ts": edit(LIB) } }])));
  const dir = scratch("clone-");
  await git(dir, "init", "-q", "-b", "fixture-setup");
  await git(dir, "fetch", "-q", "--no-tags", `file://${full.dir}`, ...["main", ...local].map((name) => `refs/heads/${name}:refs/heads/${name}`));
  await git(dir, "checkout", "-q", "main");
  const answers: Answers = { [contentsPath(full.main, "lib.ts")]: { out: LIB } };
  for (const [name, edit] of Object.entries(edits)) {
    const head = full.heads[name]!;
    const diff = await git(full.dir, "diff", "--no-color", "--no-renames", full.main, head, "--", "lib.ts");
    const patch = diff.slice(diff.indexOf("@@"));
    answers[comparePath(full.main, head)] = { out: JSON.stringify({
      status: "ahead", merge_base_commit: { sha: full.main }, files: [{ filename: "lib.ts", status: "modified", patch }],
    }) };
    answers[contentsPath(head, "lib.ts")] = { out: edit(LIB) };
  }
  return { dir, main: full.main, heads: full.heads, answers };
}

function pr(number: number, head: string, base: string | undefined, extra: Partial<PullRequest> = {}): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files: ["lib.ts"], headCommit: head, baseBranch: "main", ...(base === undefined ? {} : { baseCommit: base }), ...extra } as PullRequest;
}

async function run(w: World, prs: PullRequest[], ghPath: string, opts: { budget?: number; timeoutMs?: number; remote?: boolean } = {}) {
  const fileLevel = computeOverlap([], prs);
  const remote = opts.remote === false ? null : ghRemote(ghPath, w.dir, { ...(opts.budget === undefined ? {} : { budget: opts.budget }), ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }) });
  const symbols = await analyseSymbols({ git: gitReadQueries(w.dir), prs, conflicts: fileLevel.conflicts, overlapping: [], range: null, outliner: standIn, remote });
  return { overlap: computeOverlap([], prs, { symbols }), symbols };
}

const file0 = (r: Awaited<ReturnType<typeof run>>) => r.overlap.conflicts[0]!.symbolLevel.files[0]!;


describe("GitHub transport for symbol overlap", () => {
  test("golden: two heads absent from the clone are classified disjoint, reading compare and contents by exact commit id", async () => {
    const w = await world({ a: alphaBody, b: betaBody });
    const g = fakeGh(w.answers);
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], g.gh);
    expect(file0(r)).toEqual({ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 }, github: ["a", "b"] });
    expect(r.overlap.conflicts[0]!.symbolLevel.level).toBe("symbol-disjoint");
    expect(r.symbols.analysis).toMatchObject({ remoteCalls: 5, remoteBudget: 32 });
    // Read-only, and nothing but the repository's own identifiers: every call is a GET of a
    // compare or contents path made of full commit ids and the file's own path.
    const calls = g.calls();
    expect(calls.length).toBe(5);
    for (const c of calls) {
      expect(c[0]).toBe("api");
      const path = c[c.length - 1]!;
      expect(path).toMatch(/^repos\/\{owner\}\/\{repo\}\/(compare\/[0-9a-f]{40}\.\.\.[0-9a-f]{40}|contents\/lib\.ts\?ref=[0-9a-f]{40})$/);
      expect(c.slice(1, -1)).toEqual(path.includes("/contents/") ? RAW : []);
    }
  });

  test("the real API reader caches the pinned merge-base content across both pull requests", async () => {
    const moved = "1".repeat(40);
    const w = await world({ a: alphaBody, b: betaBody });
    const answers = { ...w.answers };
    for (const head of Object.values(w.heads)) {
      answers[comparePath(moved, head)] = answers[comparePath(w.main, head)]!;
      delete answers[comparePath(w.main, head)];
    }
    const g = fakeGh(answers);
    const result = await run(w, [pr(1, w.heads.a!, moved), pr(2, w.heads.b!, moved)], g.gh);
    expect(file0(result)).toMatchObject({ level: "symbol-disjoint" });
    const endpoints = g.calls().map((args) => args.at(-1)!);
    expect(endpoints.filter((endpoint) => endpoint === contentsPath(w.main, "lib.ts"))).toHaveLength(1);
    expect(endpoints.some((endpoint) => endpoint.includes(`ref=${moved}`))).toBe(false);
  });

  test("the real API reader stops after its configured call budget", async () => {
    const w = await world({ a: alphaBody, b: betaBody });
    const g = fakeGh(w.answers);
    const result = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], g.gh, { budget: 1 });
    expect(file0(result)).toMatchObject({ level: "undetermined", code: "gh.budget_spent" });
    expect(g.calls()).toHaveLength(1);
    expect(result.symbols.analysis).toMatchObject({ remoteCalls: 1, remoteBudget: 1 });
  });

  test("a rate limit is gh.rate_limited, and once hit no further call is made", async () => {
    const w = await world({ a: alphaBody, b: betaBody });
    const limited: Answers = {};
    for (const k of Object.keys(w.answers)) limited[k] = { err: "gh: API rate limit exceeded for user ID 1. (HTTP 403)", code: 1 };
    const g = fakeGh(limited);
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], g.gh);
    expect(file0(r)).toMatchObject({ level: "undetermined", code: "gh.rate_limited" });
    expect(g.calls().length).toBe(1);
  });

  test("a call that does not answer in time is gh.timeout, and is stopped", async () => {
    const w = await world({ a: alphaBody, b: betaBody });
    const slow: Answers = {};
    // Never answers in any run's lifetime: a call the deadline did not stop hangs, not passes.
    for (const [k, v] of Object.entries(w.answers)) slow[k] = { ...v, sleep: 2_000_000_000 };
    const g = fakeGh(slow);
    const r = await run(w, [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)], g.gh, { timeoutMs: 400 });
    expect(file0(r)).toMatchObject({ level: "undetermined", code: "gh.timeout" });
  });

  test("contents over 1 MiB are gh.content_too_large and are never outlined", async () => {
    const w = await world({ a: alphaBody, b: betaBody });
    let outlinedBig = 0;
    const counting: Outliner = async (c) => { if (c.length > 1024 * 1024) outlinedBig += 1; return spansOf(c); };
    const big = fakeGh({ ...w.answers, [contentsPath(w.heads.a!, "lib.ts")]: { out: `${alphaBody(LIB)}// ${"x".repeat(1024 * 1024)}\n` } });
    const prs = [pr(1, w.heads.a!, w.main), pr(2, w.heads.b!, w.main)];
    const fileLevel = computeOverlap([], prs);
    const symbols = await analyseSymbols({ git: gitReadQueries(w.dir), prs, conflicts: fileLevel.conflicts, overlapping: [], range: null, outliner: counting, remote: ghRemote(big.gh, w.dir) });
    expect(computeOverlap([], prs, { symbols }).conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "gh.content_too_large" });
    expect(outlinedBig).toBe(0);
  });

  test("a path with URL-significant characters is encoded segment by segment", async () => {
    const w = await world({ a: alphaBody });
    const g = fakeGh({ [contentsPath("c".repeat(40), "src/a%20b/c#d?.ts")]: { out: "x" } });
    const remote = ghRemote(g.gh, w.dir);
    expect(await remote.content("c".repeat(40), "src/a b/c#d?.ts")).toMatchObject({ code: "gh.remote_failed" });
    expect(g.calls()[0]![g.calls()[0]!.length - 1]).toBe(`repos/{owner}/{repo}/contents/src/a%20b/c%23d%3F.ts?ref=${"c".repeat(40)}`);
  });
});

describe("symbol level through the GitHub API, end to end", () => {
  function fakeGraft(bin: string): string {
    const path = join(bin, "fake-graft");
    writeFileSync(path, [
      `#!${process.execPath}`,
      'import { readFileSync } from "node:fs";',
      'import { join } from "node:path";',
      "const a = process.argv.slice(2);",
      'const cwd = a[a.indexOf("--cwd") + 1];',
      'const name = a[a.indexOf("outline") + 1];',
      'const lines = readFileSync(join(cwd, name), "utf8").split("\\n");',
      "const jumpTable = [];",
      "lines.forEach((l, i) => { const m = /^export function (\\w+)/.exec(l); if (!m) return; let e = i; while (e < lines.length - 1 && !lines[e].startsWith(\"}\")) e += 1; jumpTable.push({ symbol: m[1], kind: \"function\", start: i + 1, end: e + 1 }); });",
      'console.log(JSON.stringify({ _schema: { id: "graft.cli.read_outline", version: "3.0.0" }, path: name, outline: [], jumpTable }));',
    ].join("\n"));
    chmodSync(path, 0o755);
    return path;
  }

  test("a pull request whose head is not local gets a decided symbol level through the CLI, and the record validates", async () => {
    const w = await world({ a: alphaBody, b: betaBody }, ["a"]);
    const headA = w.heads.a!;
    const row = (n: number, head: string, branch: string) => ({ number: n, title: `${n}`, isDraft: false, headRefOid: head, headRefName: branch, isCrossRepository: n === 2, baseRefName: "main", baseRefOid: w.main });
    const g = fakeGh(w.answers, { rows: [row(1, headA, "a"), row(2, w.heads.b!, "b")], files: { 1: ["lib.ts"], 2: ["lib.ts"] } });
    const bin = scratch("bin-");
    for (const exe of ["git", "node"]) { const found = Bun.which(exe); if (found !== null) symlinkSync(found, join(bin, exe)); }
    symlinkSync(g.gh, join(bin, "gh"));
    const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), "main...a"], { cwd: w.dir, env: { ...process.env, PATH: bin, FOOTPRINT_GRAFT: fakeGraft(bin), XDG_STATE_HOME: scratch("state-") }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    expect(status).toBe(0);
    const lines = `${stdout}${stderr}`.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown> & { _schema: { id: string; version: string } });
    const result = lines.find((l) => l.event === "result" && l._schema.id === "footprint.overlap") as unknown as Record<string, unknown> & { _schema: { version: string }; overlap: ReturnType<typeof computeOverlap> };
    expect(result._schema.version).toBe("2.10.0");
    const schema = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8")) as Record<string, unknown>;
    const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
    expect(validate(result)).toBe(true);
    expect(result.overlap.overlapping[0]!.symbolLevel.files[0]).toEqual({ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 }, github: ["b"] });
    expect(result.overlap.symbolAnalysis.remoteCalls).toBe(3);
  });

});
