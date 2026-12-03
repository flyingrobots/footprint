// Real Git, Graft and CLI contracts for the symbol-overlap suites.
import { gitReadQueries } from "../src/adapters/git/reads.ts";
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { $ } from "bun";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { computeOverlap, type PullRequest } from "../src/overlap.ts";
import { analyseSymbols, type Outliner, type Span } from "../src/symbols.ts";
import { ghCli } from "../src/adapters/gh.ts";
import { graftOutliner, resolveGraft } from "../src/adapters/graft.ts";
import { importHistory, type FixtureBranch } from "./fixtures/git-history.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
/**
 * graft is an optional dependency, so the cases that need a real `graft read outline` answer run
 * only when graft resolves, or when `FOOTPRINT_REQUIRE_GRAFT=1` asks for them regardless, as CI
 * does: there a missing graft fails them loudly, as test/require-graft.test.ts does, rather than
 * skipping (flyingrobots/footprint#56). A graft-free local run skips them by name and still runs
 * every case below that uses the stand-in outliner.
 */
const GRAFT = await resolveGraft();
const withGraft = GRAFT !== null || process.env.FOOTPRINT_REQUIRE_GRAFT === "1" ? test : test.skip;

/**
 * Every directory this file makes is under one root that the suite removes when it ends, so
 * repeated runs leave no fixture repositories, stand-in executables or CLI state behind
 * (flyingrobots/footprint#56). Outliners are disposed where they are made.
 */
const SCRATCH = mkdtempSync(join(tmpdir(), "footprint-sym-"));
function scratch(prefix: string): string {
  return mkdtempSync(join(SCRATCH, prefix));
}
afterAll(() => {
  // A case may leave a directory read-only on purpose; make it writable again first.
  Bun.spawnSync(["chmod", "-R", "u+rwx", SCRATCH]);
  rmSync(SCRATCH, { recursive: true, force: true });
});

async function git(cwd: string, ...args: string[]): Promise<string> {
  const p = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err}`);
  return out.trim();
}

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

/** `main` holds lib.ts and README.md; each branch applies its edit to lib.ts (and README.md when asked). */
async function fixture(branches: Record<string, { lib?: Edit; readme?: boolean }>) {
  return importHistory(scratch("repo-"), { "lib.ts": LIB, "README.md": "# fixture\n" },
    Object.fromEntries(Object.entries(branches).map(([name, edit]) => [name, { files: {
      ...(edit.lib === undefined ? {} : { "lib.ts": edit.lib(LIB) }),
      ...(edit.readme === true ? { "README.md": `# fixture\n\n${name}\n` } : {}),
    } }])));
}

/** Every fixture's pull requests merge into `main` at its first commit, as `gh` reports in `baseRefOid`. */
function pull(number: number, head: string, files: readonly string[], base: string): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files, headCommit: head, baseBranch: "main", baseCommit: base };
}

/** File-level overlap, then the symbol analysis over its edges, then the overlap again with the levels. */
async function analysed(dir: string, prs: PullRequest[], opts: { graft?: string | null; outliner?: Outliner; budget?: number } = {}) {
  const fileLevel = computeOverlap([], prs);
  const graft = opts.graft === undefined ? GRAFT : opts.graft;
  const owned = opts.outliner === undefined && graft !== null ? graftOutliner(graft) : null;
  try {
    const symbols = await analyseSymbols({
      git: gitReadQueries(dir),
      prs,
      conflicts: fileLevel.conflicts,
      overlapping: [],
      range: null,
      outliner: opts.outliner ?? owned,
      ...(opts.budget === undefined ? {} : { outlineBudget: opts.budget }),
    });
    return computeOverlap([], prs, { symbols });
  } finally {
    owned?.dispose();
  }
}

const alphaBody: Edit = (s) => s.replace("return 1;", "return 10;");
const alphaBodyAgain: Edit = (s) => s.replace("return 1;", "return 11;");
const renameAlpha: Edit = (s) => s.replace("export function alpha()", "export function gamma()");
const betaBody: Edit = (s) => s.replace("return 2;", "return 20;");

describe("Git and graft symbol overlap contract", () => {
  withGraft("golden: two pull requests changing different functions of one file are symbol-disjoint, with the symbols named", async () => {
    const { dir, heads, main } = await fixture({ a: { lib: alphaBody }, b: { lib: betaBody } });
    const o = await analysed(dir, [pull(1, heads.a!, ["lib.ts"], main), pull(2, heads.b!, ["lib.ts"], main)]);
    expect(o.conflicts).toHaveLength(1);
    const level = o.conflicts[0]!.symbolLevel;
    expect(level.level).toBe("symbol-disjoint");
    expect(level.files).toEqual([{ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 } }]);
    expect(o.conflicts[0]!.reason).toContain("different symbols");
  });

  test("a graft call that timed out leaves the file undetermined", async () => {
    const { dir, heads, main } = await fixture({ a: { lib: alphaBody }, b: { lib: betaBody } });
    // A graft that never answers: the call is killed at the timeout and the file degrades.
    const bin = scratch("slow-");
    const slow = join(bin, "graft");
    writeFileSync(slow, "#!/bin/sh\n/bin/sleep 100000\n");
    chmodSync(slow, 0o755);
    const slowOutliner = graftOutliner(slow, { timeoutMs: 300 });
    const t = await analysed(dir, [pull(1, heads.a!, ["lib.ts"], main), pull(2, heads.b!, ["lib.ts"], main)], { outliner: slowOutliner }).finally(() => slowOutliner.dispose());
    expect(t.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "graft.outline_timeout" });
  });

});

describe("symbol-level overlap through the CLI", () => {
  // A stand-in `gh` that answers the two read-only calls footprint makes, so the end-to-end run
  // needs no network; `git` and `node` are the real ones, and graft is the installed one.
  async function fakeGh(
    dir: string,
    base: string,
    prs: Array<{ number: number; head: string; branch: string; files: string[]; patch?: string }>,
  ): Promise<string> {
    const bin = scratch("bin-");
    for (const exe of ["git", "node"]) {
      const found = Bun.which(exe);
      // A symlink, not a shell wrapper: a wrapper would split a path holding a space (flyingrobots/footprint#56).
      if (found !== null) symlinkSync(found, join(bin, exe));
    }
    const list = JSON.stringify(prs.map((p) => ({ number: p.number, title: `pull request ${p.number}`, isDraft: false, headRefOid: p.head, headRefName: p.branch, isCrossRepository: false, baseRefName: "main", baseRefOid: base })));
    writeFileSync(join(dir, ".git", "fake-gh-list.json"), list);
    for (const p of prs) {
      writeFileSync(join(dir, ".git", `fake-gh-diff-${p.number}.txt`), `${p.files.join("\n")}\n`);
      if (p.patch !== undefined) writeFileSync(join(dir, ".git", `fake-gh-patch-${p.number}.txt`), p.patch);
    }
    const gh = [
      "#!/bin/sh",
      `D=${JSON.stringify(join(dir, ".git"))}`,
      'if [ "$1 $2" = "pr list" ]; then /bin/cat "$D/fake-gh-list.json"; exit 0; fi',
      'if [ "$1 $2 $4" = "pr diff --color" ]; then /bin/cat "$D/fake-gh-patch-$3.txt"; exit $?; fi',
      'if [ "$1 $2" = "pr diff" ]; then /bin/cat "$D/fake-gh-diff-$3.txt"; exit 0; fi',
      'echo "unexpected gh $*" >&2; exit 1',
    ].join("\n");
    writeFileSync(join(bin, "gh"), `${gh}\n`);
    chmodSync(join(bin, "gh"), 0o755);
    return bin;
  }

  withGraft("golden end to end: the overlap result names the other pull request's symbols and validates as 2.10.0", async () => {
    const { dir, heads, main } = await fixture({ a: { lib: alphaBody }, b: { lib: betaBody } });
    const bin = await fakeGh(dir, main, [{ number: 1, head: heads.a!, branch: "a", files: ["lib.ts"] }, { number: 2, head: heads.b!, branch: "b", files: ["lib.ts"] }]);
    const env = { ...process.env, PATH: bin, XDG_STATE_HOME: scratch("state-") };
    const run = async (args: string[]) => {
      const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), ...args], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
      const [stdout, , status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
      expect(status).toBe(0);
      return stdout;
    };
    const lines = (await run(["main...a"])).split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown> & { _schema: { id: string; version: string } });
    const result = lines.find((l) => l.event === "result" && l._schema.id === "footprint.overlap") as unknown as Record<string, unknown> & { _schema: { id: string; version: string }; overlap: ReturnType<typeof computeOverlap> };
    expect(result._schema.version).toBe("2.10.0");
    const schema = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8")) as Record<string, unknown>;
    const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
    expect(validate(result)).toBe(true);
    expect(result.overlap).toMatchObject({ available: true });
    expect(result.overlap.self).toBe(1);
    expect(result.overlap.overlapping[0]!.symbolLevel.files[0]).toEqual({ path: "lib.ts", level: "symbol-disjoint", a: { symbols: ["alpha"], outside: 0 }, b: { symbols: ["beta"], outside: 0 } });
    expect(result.overlap.conflicts[0]!.symbolLevel.level).toBe("symbol-disjoint");
    expect(result.overlap.waves).toEqual([{ wave: 1, pullRequests: [1, 2] }]);

    const human = await run(["main...a", "--human"]);
    expect(human).toContain("`alpha`");
    expect(human).toContain("`beta`");
  });

  withGraft("a renamed export matches only added peer lines and separates file-disjoint waves", async () => {
    const { dir, heads, main } = await fixture({ a: { lib: renameAlpha }, b: { readme: true } });
    const patch = [
      "diff --git a/README.md b/README.md", "--- a/README.md", "+++ b/README.md",
      "@@ -1,3 +1,5 @@ alpha()",
      " alpha() in context", "-alpha() removed", "+prefix_alpha()", "+gamma()", "+alpha() added", " remaining", "",
    ].join("\n");
    const bin = await fakeGh(dir, main, [
      { number: 1, head: heads.a!, branch: "a", files: ["lib.ts"] },
      { number: 2, head: heads.b!, branch: "b", files: ["README.md"], patch },
    ]);
    const env = { ...process.env, PATH: bin, XDG_STATE_HOME: scratch("state-") };
    const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), "main...a", "--no-fetch"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    expect(status).toBe(0);
    const result = stdout.trim().split("\n").map((line) => JSON.parse(line)).find((line) =>
      line.event === "result" && line._schema.id === "footprint.overlap");
    const schema = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8"));
    const validate = new Ajv2020({ strict: false, allErrors: true }).compile(schema);
    expect(validate(result)).toBe(true);
    expect(result, stderr).toMatchObject({
      _schema: { id: "footprint.overlap", version: "2.10.0" },
      new_uses: { scanned: [2], hits: [{ number: 2, file: "README.md", line: 4, symbol: "alpha" }], unavailable: [] },
      overlap: { self: 1, overlapping: [], conflicts: [], waves: [{ wave: 1, pullRequests: [1] }, { wave: 2, pullRequests: [2] }] },
    });
  });

  withGraft("an ambiguous exact head keeps the candidate hit without assigning a wave subject", async () => {
    const { dir, heads, main } = await fixture({ a: { lib: renameAlpha }, b: { readme: true } });
    const patch = [
      "diff --git a/README.md b/README.md", "--- a/README.md", "+++ b/README.md",
      "@@ -1,0 +2 @@",
      "+alpha()",
    ].join("\n");
    const bin = await fakeGh(dir, main, [
      { number: 1, head: heads.a!, branch: "a", files: ["lib.ts"] },
      { number: 2, head: heads.b!, branch: "b", files: ["README.md"], patch },
      { number: 3, head: heads.a!, branch: "duplicate", files: ["lib.ts"] },
    ]);
    const env = { ...process.env, PATH: bin, XDG_STATE_HOME: scratch("state-") };
    const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), `${main}..${heads.a!}`, "--no-fetch"], { cwd: dir, env, stdout: "pipe", stderr: "pipe" });
    const [stdout, , status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    expect(status).toBe(0);
    const result = stdout.trim().split("\n").map((line) => JSON.parse(line)).find((line) =>
      line.event === "result" && line._schema.id === "footprint.overlap");
    expect(result?.new_uses).toMatchObject({
      wave_subject: null, scanned: [2], hits: [{ number: 2, file: "README.md", line: 2, symbol: "alpha" }],
      unavailable: [],
    });
  });

});

// Review follow-ups on the symbol level (flyingrobots/footprint#56). Each case is a way the
// analysis could call two pull requests that change the same symbol `symbol-disjoint`, or lose
// what it found. They run on a stand-in outliner, not graft, so they hold with graft absent: the
// stand-in's spans are each `export function NAME` line through the next line that starts with `}`.
describe("symbol-level overlap, review follow-ups (flyingrobots/footprint#56)", () => {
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

  const repo = (base: Record<string, string>, branches: Record<string, FixtureBranch>) =>
    importHistory(scratch("repo-"), base, branches);

  function pr(number: number, head: string, files: readonly string[], baseCommit: string | undefined, extra: Partial<PullRequest> = {}): PullRequest {
    return { number, title: `pull request ${number}`, isDraft: false, files, headCommit: head, baseBranch: "main", ...(baseCommit === undefined ? {} : { baseCommit }), ...extra } as PullRequest;
  }

  async function levels(repoDir: string, prs: PullRequest[], opts: { outliner?: Outliner; budget?: number; borrowObjects?: string } = {}) {
    const fileLevel = computeOverlap([], prs);
    const symbols = await analyseSymbols({ git: gitReadQueries(repoDir, opts.borrowObjects === undefined ? {} : { borrowObjects: opts.borrowObjects }), prs, conflicts: fileLevel.conflicts, overlapping: [], range: null, outliner: opts.outliner ?? standIn, ...(opts.budget === undefined ? {} : { outlineBudget: opts.budget }) });
    return { overlap: computeOverlap([], prs, { symbols }), symbols };
  }

  // ADR 0001: heads are fetched into footprint's scratch repository, not the clone; the symbol
  // level reads them through borrowed objects, and the clone is left as it was.
  test("a head only in the scratch repository is read through borrowed objects, and the clone is not written", async () => {
    const r = await repo({ "lib.ts": LIB }, { a: { files: { "lib.ts": alphaBody(LIB) } }, c: { files: { "lib.ts": LIB.replace("// header comment", "// header comment, edited") } } });
    const clone = scratch("thin-clone-");
    await git(clone, "init", "-q", "-b", "main");
    await git(clone, "fetch", "-q", `file://${r.dir}`, "main:refs/remotes/origin/main");
    const prs = [pr(1, r.heads.a!, ["lib.ts"], r.main), pr(2, r.heads.c!, ["lib.ts"], r.main)];
    const without = await levels(clone, prs);
    expect(without.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "git.head_missing" });
    const objectsBefore = await git(clone, "count-objects", "-v");
    const lent = await levels(clone, prs, { borrowObjects: join(r.dir, ".git", "objects") });
    expect(lent.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "symbol-disjoint" });
    expect(await git(clone, "count-objects", "-v")).toBe(objectsBefore);
    expect(Bun.spawnSync(["git", "cat-file", "-e", `${r.heads.a!}^{commit}`], { cwd: clone }).exitCode).not.toBe(0);
  });

  test("the outline deadline covers reading the pipes, not only the process exit", async () => {
    const bin = scratch("pipe-");
    const held = join(bin, "graft");
    // Exits at once, but a background child keeps stdout and stderr open and never exits: a
    // deadline that waited only for the exit would hang here, not pass.
    writeFileSync(held, "#!/bin/sh\n(/bin/sleep 100000) &\necho '{}'\nexit 0\n");
    chmodSync(held, 0o755);
    const outliner = graftOutliner(held, { timeoutMs: 500 });
    try {
      const r = await outliner(LIB, "lib.ts");
      expect(r).toMatchObject({ code: "graft.outline_timeout" });
    } finally {
      outliner.dispose();
    }
  });

  test("a configured textconv driver does not shape the attribution diff", async () => {
    const r = await repo({ "lib.ts": LIB }, { a: { files: { "lib.ts": alphaBody(LIB) } }, b: { files: { "lib.ts": alphaBodyAgain(LIB) } } });
    // A driver that shows only signatures: body edits vanish from a textconv'd diff.
    writeFileSync(join(r.dir, ".git", "info", "attributes"), "*.ts diff=sig\n");
    await git(r.dir, "config", "diff.sig.textconv", "grep '^export function'");
    const { overlap } = await levels(r.dir, [pr(1, r.heads.a!, ["lib.ts"], r.main), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"] });
  });

  test("paths are read root-relative and literally: from a subdirectory, and with glob characters in the name", async () => {
    const r = await repo({ "src/lib.ts": LIB, "src/page[1].ts": LIB, "src/page1.ts": `${LIB}// another file\n` }, {
      a: { files: { "src/lib.ts": alphaBody(LIB), "src/page[1].ts": betaBody(LIB), "src/page1.ts": alphaBody(`${LIB}// another file\n`) } },
      b: { files: { "src/lib.ts": alphaBodyAgain(LIB), "src/page[1].ts": alphaBody(LIB) } },
    });
    const prs = [pr(1, r.heads.a!, ["src/lib.ts", "src/page[1].ts", "src/page1.ts"], r.main), pr(2, r.heads.b!, ["src/lib.ts", "src/page[1].ts"], r.main)];
    for (const from of [r.dir, join(r.dir, "src")]) {
      const { overlap } = await levels(from, prs);
      const files = overlap.conflicts[0]!.symbolLevel.files;
      expect(files.find((f) => f.path === "src/lib.ts")).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"] });
      expect(files.find((f) => f.path === "src/page[1].ts")).toEqual({ path: "src/page[1].ts", level: "symbol-disjoint", a: { symbols: ["beta"], outside: 0 }, b: { symbols: ["alpha"], outside: 0 } });
    }
  });

  test("the merge base is taken against the pull request's own base commit, never a local branch tip", async () => {
    const r = await repo({ "lib.ts": LIB }, { a: { files: { "lib.ts": alphaBody(LIB) } }, b: { files: { "lib.ts": alphaBodyAgain(LIB) } } });
    // The local main has already taken a's head, as a fork's main can; GitHub's base has not.
    await git(r.dir, "merge", "-q", "--ff-only", "a");
    const taken = await levels(r.dir, [pr(1, r.heads.a!, ["lib.ts"], r.main), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(taken.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"] });
    const unknown = await levels(r.dir, [pr(1, r.heads.a!, ["lib.ts"], undefined), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(unknown.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "gh.base_unknown" });
    const absent = await levels(r.dir, [pr(1, r.heads.a!, ["lib.ts"], "fedcba9876543210fedcba9876543210fedcba98"), pr(2, r.heads.b!, ["lib.ts"], r.main)]);
    expect(absent.overlap.conflicts[0]!.symbolLevel.files[0]).toMatchObject({ level: "undetermined", code: "git.base_missing" });
  });

  /** A stand-in graft for the CLI: answers `read outline` with the stand-in spans, fails everything else. */
  function fakeGraft(bin: string): string {
    const path = join(bin, "fake-graft");
    writeFileSync(path, [
      `#!${process.execPath}`,
      'import { chmodSync, readFileSync } from "node:fs";',
      'import { join } from "node:path";',
      "const a = process.argv.slice(2);",
      'const cwd = a[a.indexOf("--cwd") + 1];',
      'if (a.includes("read") && a.includes("outline")) {',
      '  const name = a[a.indexOf("outline") + 1];',
      '  const lines = readFileSync(join(cwd, name), "utf8").split("\\n");',
      "  const jumpTable = [];",
      "  lines.forEach((l, i) => { const m = /^export function (\\w+)/.exec(l); if (!m) return; let e = i; while (e < lines.length - 1 && !lines[e].startsWith(\"}\")) e += 1; jumpTable.push({ symbol: m[1], kind: \"function\", start: i + 1, end: e + 1 }); });",
      '  if (process.env.FAKE_GRAFT_LOCK === "1") chmodSync(cwd, 0o500);',
      '  console.log(JSON.stringify({ _schema: { id: "graft.cli.read_outline", version: "3.0.0" }, path: name, outline: [], jumpTable }));',
      "  process.exit(0);",
      "}",
      'process.stderr.write("fake graft answers read outline only\\n");',
      "process.exit(1);",
    ].join("\n"));
    chmodSync(path, 0o755);
    return path;
  }

  async function cliIn(dir: string, gh: string[], args: string[], env: Record<string, string> = {}) {
    const bin = scratch("bin-");
    for (const exe of ["git", "node"]) { const found = Bun.which(exe); if (found !== null) symlinkSync(found, join(bin, exe)); }
    writeFileSync(join(bin, "gh"), `${gh.join("\n")}\n`);
    chmodSync(join(bin, "gh"), 0o755);
    const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), ...args], { cwd: dir, env: { ...process.env, PATH: bin, FOOTPRINT_GRAFT: fakeGraft(bin), XDG_STATE_HOME: scratch("state-"), ...env }, stdout: "pipe", stderr: "pipe" });
    const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
    const lines = `${stdout}${stderr}`.split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as Record<string, unknown> & { _schema: { id: string } });
    return { status, lines, overlap: (lines.find((l) => l.event === "result" && l._schema.id === "footprint.overlap") as { overlap: ReturnType<typeof computeOverlap> } | undefined)?.overlap };
  }

  function listingGh(dir: string, rows: object[], files: Record<number, string[]>, onFirstList = ""): string[] {
    writeFileSync(join(dir, ".git", "fake-gh-list.json"), JSON.stringify(rows));
    for (const [n, f] of Object.entries(files)) writeFileSync(join(dir, ".git", `fake-gh-diff-${n}.txt`), `${f.join("\n")}\n`);
    return [
      "#!/bin/sh",
      `D=${JSON.stringify(join(dir, ".git"))}`,
      `if [ "$1 $2" = "pr list" ]; then if [ ! -f "$D/fake-gh-listed" ]; then : > "$D/fake-gh-listed"; ${onFirstList || ":"}; fi; /bin/cat "$D/fake-gh-list.json"; exit 0; fi`,
      'if [ "$1 $2" = "pr diff" ]; then /bin/cat "$D/fake-gh-diff-$3.txt"; exit 0; fi',
      'echo "unexpected gh $*" >&2; exit 1',
    ];
  }

  test("the range's head is pinned before the pull requests are listed, so a branch that advances mid-run is not read twice", async () => {
    const r = await repo({ "lib.ts": LIB }, { a: { files: { "lib.ts": alphaBody(LIB) } }, a2: { files: { "lib.ts": betaBody(LIB) } }, b: { files: { "lib.ts": alphaBodyAgain(LIB) } } });
    const row = (n: number, head: string, branch: string) => ({ number: n, title: `${n}`, isDraft: false, headRefOid: head, headRefName: branch, isCrossRepository: false, baseRefName: "main", baseRefOid: r.main });
    const gh = listingGh(r.dir, [row(1, r.heads.a!, "a"), row(2, r.heads.b!, "b")], { 1: ["lib.ts"], 2: ["lib.ts"] }, `git -C ${JSON.stringify(r.dir)} update-ref refs/heads/a ${r.heads.a2}`);
    const run = await cliIn(r.dir, gh, ["main...a"]);
    expect(run.status).toBe(0);
    expect(run.overlap!.self).toBe(1);
    expect(run.overlap!.overlapping[0]!.symbolLevel.files[0]).toMatchObject({ level: "symbol-overlapping", shared: ["alpha"] });
  });

  test("a failure to remove the outline directory is a warning; the symbol levels survive it", async () => {
    const r = await repo({ "lib.ts": LIB }, { a: { files: { "lib.ts": alphaBody(LIB) } }, b: { files: { "lib.ts": betaBody(LIB) } } });
    const row = (n: number, head: string, branch: string) => ({ number: n, title: `${n}`, isDraft: false, headRefOid: head, headRefName: branch, isCrossRepository: false, baseRefName: "main", baseRefOid: r.main });
    const gh = listingGh(r.dir, [row(1, r.heads.a!, "a"), row(2, r.heads.b!, "b")], { 1: ["lib.ts"], 2: ["lib.ts"] });
    const tmp = scratch("tmp-");
    try {
      const run = await cliIn(r.dir, gh, ["main...a"], { TMPDIR: tmp, FAKE_GRAFT_LOCK: "1" });
      expect(run.status).toBe(0);
      expect(run.overlap!.overlapping[0]!.symbolLevel.level).toBe("symbol-disjoint");
      expect(run.lines.some((l) => l.code === "symbols.cleanup_failed")).toBe(true);
    } finally {
      await $`chmod -R u+rwx ${tmp}`.quiet().nothrow();
    }
  });
});
