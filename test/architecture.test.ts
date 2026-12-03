// All IO and every external tool sits behind a port, and adapters own encoding and decoding
// (flyingrobots/footprint#103, AGENTS.md "Architecture"). This scans the source, so the rule holds
// for the next feature as well as this one. Modules that still break it are listed, with how often,
// in test/architecture-allowlist.ts. The counts must match exactly: a new offence fails, and so does
// a fixed one that is not cut from the list, so the list only shrinks as each adapter task
// (flyingrobots/footprint#104 to #109) lands.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ALLOWED } from "./architecture-allowlist.ts";
import { SAYS, notTypes, offences, type Rule } from "./architecture-scan.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const SRC = join(ROOT, "src");

/** Every TypeScript file under src/, outside the adapters, as a path from the repository root. */
function logicFiles(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return relative(ROOT, p) === "src/adapters" ? [] : logicFiles(p);
    return e.name.endsWith(".ts") ? [relative(ROOT, p)] : [];
  }).sort();
}

const files = logicFiles();
const found = new Map(files.map((f) => [f, offences(readFileSync(join(ROOT, f), "utf8"), f)]));

describe("all IO and every tool sits behind a port (flyingrobots/footprint#103)", () => {
  test("every module's offences match its allowlist entry exactly: none added, none fixed and left listed", () => {
    const wrong: string[] = [];
    for (const f of new Set([...files, ...Object.keys(ALLOWED)])) {
      const have = found.get(f) ?? {};
      const allowed = ALLOWED[f] ?? {};
      for (const r of new Set([...Object.keys(have), ...Object.keys(allowed)]) as Set<Rule>) {
        const h = have[r] ?? 0, a = allowed[r] ?? 0;
        if (h > a) wrong.push(`${f}: ${SAYS[r]} (${r}) ${h} time(s), allowed ${a}: put it behind a port`);
        if (h < a) wrong.push(`${f}: ${r} is down to ${h} from ${a}: lower its entry in test/architecture-allowlist.ts`);
      }
    }
    expect(wrong).toEqual([]);
  });

  test("the ports are types only, and none of them is on the allowlist", () => {
    const ports = files.filter((f) => f.startsWith("src/ports/"));
    expect(ports.length).toBeGreaterThan(0);
    for (const f of ports) {
      expect(ALLOWED[f]).toBeUndefined();
      expect(notTypes(readFileSync(join(ROOT, f), "utf8"), f)).toEqual([]);
    }
  });

  test("every port the plan names exists", () => {
    const names = new Set(files.filter((f) => f.startsWith("src/ports/")).map((f) => f.slice("src/ports/".length)));
    for (const port of ["git.ts", "merges.ts", "fetch.ts", "graft.ts", "gh.ts", "files.ts", "clock.ts", "environment.ts", "random.ts", "output.ts", "index.ts"]) {
      expect(names.has(port)).toBe(true);
    }
  });
});

describe("the scan itself", () => {
  const rules = (src: string) => Object.keys(offences(src)).sort();
  const count = (src: string, rule: Rule) => offences(src)[rule] ?? 0;

  test("comments, strings, templates and regular expressions are not code", () => {
    expect(rules("// Bun.spawn here is a comment\nconst s = \"process.env\";\nconst t = `Date.now() is text`;")).toEqual([]);
    expect(rules("try { f(); } catch (e: unknown) { g(); }")).toEqual([]);
    expect(rules("import { a as b } from \"./x.ts\";\nconst x = [1] as const;")).toEqual([]);
  });

  test("the scan does not lose its place after a regex or a nested template (review of #113)", () => {
    expect(rules("function f() {\n const t = `a ${`${r}`}`;\n}\nconst x = y as Foo;")).toEqual(["cast"]);
    expect(rules("const r = /\\/\\//; const x = y as Foo;")).toEqual(["cast"]);
    expect(rules("const r = /`/;\nexport function f() { Bun.spawn([\"git\"]); }\nconst t = `x`;")).toEqual(["process"]);
    expect(rules("const r = /`/; const t = `Date.now() is text`;")).toEqual([]);
    expect(rules("const r = /'/; const t = 'process.env';")).toEqual([]);
    expect(rules("const r = /\"/; Bun.spawn([\"git\"]);")).toEqual(["process"]);
    expect(rules("export function f(xs: Set<string>): Foo[] {\n  return Array.from(xs) as Foo[];\n}")).toEqual(["cast"]);
    expect(rules("import { a } from \"./x.ts\"\nBun.spawn([\"git\"])\nconst d = 1;")).toEqual(["process"]);
  });

  test("processes, files and the network, however they are reached", () => {
    for (const src of [
      "import { spawn } from \"node:child_process\";", "const m = await import(\"node:child_process\");",
      "const m = require(\"child_process\");", "Bun.spawn([\"git\"]);", "Bun.spawnSync([\"git\"]);",
      "import { $ } from \"bun\";", "import { spawn } from \"bun\";", "import { $ as sh } from \"bun\";",
      "const { spawn } = Bun;", "Bun.which(\"gh\");",
    ]) expect(rules(src)).toContain("process");
    for (const src of ["import * as fs from \"fs\";", "import { readFileSync } from \"node:fs\";", "import { file } from \"bun\";", "Bun.file (\"x\");", "Bun[\"file\"](\"x\");", "await import(\"node:fs/promises\");"]) expect(rules(src)).toContain("fs");
    for (const src of ["fetch(\"https://x\");", "import net from \"node:net\";", "import { Worker } from \"node:worker_threads\";"]) expect(rules(src)).toContain("network");
    expect(rules("const m = await import(name);")).toEqual(["dynamic-import"]);
    expect(rules("import { createRequire } from \"node:module\"; createRequire(u)(\"child_process\");")).toContain("dynamic-import");
  });

  test("the environment, the clock, randomness, the host and output", () => {
    for (const src of ["process.env.HOME;", "Bun.env.HOME;", "import.meta.env.X;", "process[\"env\"].HOME;", "const { env } = process;", "process.argv;", "globalThis.process.env.X;", "import { tmpdir } from \"node:os\";"]) expect(rules(src)).toContain("env");
    for (const src of ["Date.now();", "new Date();", "new Date;", "Date();", "performance.now();", "process.hrtime();", "Bun.nanoseconds();", "Temporal.Now.instant();", "setTimeout(f, 1);"]) expect(rules(src)).toContain("clock");
    expect(rules("new Date(ms).toISOString();")).toEqual([]);
    for (const src of ["Math.random();", "crypto.randomUUID();", "crypto.getRandomValues(b);"]) expect(rules(src)).toContain("random");
    for (const src of ["process.exit(1);", "process.cwd();", "process.binding(\"x\");"]) expect(rules(src)).toContain("host");
    for (const src of ["process.stdout.write(\"x\");", "console.log(1);", "const { log } = console;"]) expect(rules(src)).toContain("output");
    expect(rules("import { main } from \"@flyingrobots/parley-emit\";")).toEqual(["emit"]);
  });

  test("types: unknown, records, casts, any and JSON decoding", () => {
    expect(rules("const r: Record< string , unknown > = {};")).toEqual(["record", "unknown"]);
    expect(rules("try { f(); } catch ($e: unknown) { g(); }")).toEqual([]);
    for (const src of ["const x = y as Foo;", "const x = y as `a${string}`;", "const x = y as \"a\";", "const x = y as 1;", "const x = y as $Foo;", "const x = <Foo>y;", "const x = y as\n unknown as\n Y;"]) expect(rules(src)).toContain("cast");
    expect(rules("let x: any;")).toEqual(["any"]);
    expect(rules("const j = JSON.parse(t);")).toEqual(["decode"]);
  });

  test("each use is counted, so a second offence through the same import is a second offence", () => {
    expect(count("import { $ } from \"bun\";\n$`git a`;\n$`git b`;", "process")).toBe(3);
    expect(count("import * as fs from \"node:fs\";\nfs.readFileSync(a);\nfs.readFileSync(b);", "fs")).toBe(3);
    expect(count("Bun.spawn(a);\nBun.spawn(b);", "process")).toBe(2);
    expect(count("import type { X } from \"node:fs\";", "fs")).toBe(0);
  });

  test("an alias, a bind or an argument is a use (second review of #113)", () => {
    expect(count("import { readFileSync } from \"node:fs\";\nconst r2 = readFileSync;\nr2(\"x\");", "fs")).toBe(2);
    expect(count("import { readFileSync } from \"node:fs\";\nxs.map(readFileSync.bind(null));", "fs")).toBe(2);
    expect(count("import fs from \"node:fs\";\nfs.readFileSync(\"a\");\nfs.readFileSync(\"b\");", "fs")).toBe(3);
    expect(count("import * as fs from \"node:fs\";\nuse(fs);", "fs")).toBe(2);
    expect(rules("const p = process;")).toEqual(["host"]);
    expect(rules("({ env } = process);")).toEqual(["env"]);
    expect(rules("process[k];")).toEqual(["host"]);
    expect(rules("eval(\"1\");")).toEqual(["dynamic-import"]);
    expect(rules("new Function(\"return 1\");")).toEqual(["dynamic-import"]);
  });

  test("modules and members the first scan did not list (second review of #113)", () => {
    expect(rules("import { randomBytes } from \"node:crypto\";\nrandomBytes(8);")).toEqual(["random"]);
    expect(rules("import { randomInt } from \"node:crypto\";")).toEqual(["random"]);
    expect(rules("import * as c from \"node:crypto\";\nc.randomUUID();")).toEqual(["random"]);
    expect(rules("import { createHash } from \"node:crypto\";\ncreateHash(\"sha256\");")).toEqual([]);
    expect(rules("import { env } from \"node:process\";\nenv.HOME;")).toEqual(["env"]);
    expect(rules("import B from \"bun\";\nB.spawn([\"git\"]);")).toContain("process");
    expect(rules("export * from \"bun\";")).toEqual(["host"]);
    expect(rules("import { Database } from \"bun:sqlite\";")).toEqual(["fs"]);
    expect(rules("import { dlopen } from \"bun:ffi\";")).toEqual(["host"]);
    expect(rules("import * as rl from \"node:readline\";")).toEqual(["output"]);
    expect(rules("globalThis.setTimeout(f, 1);")).toEqual(["clock"]);
    expect(rules("globalThis.fetch(\"https://x\");")).toEqual(["network"]);
    for (const [src, rule] of [["Bun.stdout;", "output"], ["Bun.argv;", "env"], ["Bun.randomUUIDv7();", "random"], ["new Bun.Glob(\"*\");", "fs"], ["process.abort();", "host"], ["process.emitWarning(\"x\");", "output"], ["process.memoryUsage();", "host"], ["process.arch;", "host"]] as const) expect(rules(src)).toEqual([rule]);
  });

  test("what does not run does not count (second review of #113)", () => {
    expect(rules("import { type Stats } from \"node:fs\";")).toEqual([]);
    expect(rules("export { type Stats } from \"node:fs\";")).toEqual([]);
    expect(rules("const x = <const>[1];")).toEqual([]);
    expect(rules("Bun.fileURLToPath(u);\nBun.inspect(x);")).toEqual([]);
    expect(rules("type E = typeof process.env;\ntype R = ReturnType<typeof Bun.spawn>;")).toEqual([]);
    expect(count("process.env.HOME;", "env")).toBe(1);
    expect(count("Bun.env.HOME;", "env")).toBe(1);
    expect(count("process.stdout.write(\"x\");", "output")).toBe(1);
    expect(count("globalThis.process.env.X;", "env")).toBe(1);
  });

  test("a port holds types and nothing that runs", () => {
    expect(notTypes("import type { A } from \"../a.ts\";\nexport type { A };\nexport interface P { f(): A }\nexport type Q = P;")).toEqual([]);
    for (const src of [
      "import { runMergeTree } from \"../mergetree.ts\";", "import \"../cli.ts\";", "export const X = 1;",
      "export function helper() {}", "export class GitAdapter {}", "export * from \"../mergetree.ts\";",
      "import { z } from \"zod\"; export const Shape = z.object({});",
      "import {} from \"../cli.ts\";", "export {} from \"../cli.ts\";",
    ]) expect(notTypes(src).length).toBeGreaterThan(0);
  });
});

test("orchestration suites do not start child processes (#111)", () => {
  const suites = ["comment", "landing", "overlap", "symbols", "symbols-remote"];
  const offenders = suites.filter((suite) => {
    const file = `test/${suite}.test.ts`;
    return (offences(readFileSync(join(ROOT, file), "utf8"), file).process ?? 0) > 0;
  });
  expect(offenders).toEqual([]);
});
