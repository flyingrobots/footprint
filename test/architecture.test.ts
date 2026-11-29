// All IO and every external tool sits behind a port, and adapters own encoding and decoding
// (flyingrobots/footprint#103, AGENTS.md "Architecture"). This scans the source, so the rule holds
// for the next feature as well as this one. Modules that still break it are listed in
// test/architecture-allowlist.ts, which may only shrink: an entry that no longer offends fails here
// too, so the list is cut as each adapter task (flyingrobots/footprint#104 to #109) lands.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { ALLOWED } from "./architecture-allowlist.ts";
import { RULES, offences, type Rule } from "./architecture-scan.ts";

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

const found = new Map(logicFiles().map((f) => [f, offences(readFileSync(join(ROOT, f), "utf8"))]));

describe("all IO and every tool sits behind a port (flyingrobots/footprint#103)", () => {
  test("no module outside src/adapters/ breaks a rule its allowlist entry does not name", () => {
    const strays = [...found].flatMap(([f, rules]) => rules.filter((r) => !(ALLOWED[f] ?? []).includes(r)).map((r) => `${f}: ${RULES[r].says} (${r})`));
    expect(strays).toEqual([]);
  });

  test("the allowlist only shrinks: every entry still offends", () => {
    const stale = Object.entries(ALLOWED).flatMap(([f, rules]) =>
      rules.filter((r) => !(found.get(f) ?? []).includes(r)).map((r) => `${f}: ${r} no longer offends; remove it from test/architecture-allowlist.ts`));
    expect(stale).toEqual([]);
  });

  test("the ports are types only, and none of them is on the allowlist", () => {
    const ports = [...found.keys()].filter((f) => f.startsWith("src/ports/"));
    expect(ports.length).toBeGreaterThan(0);
    for (const f of ports) {
      expect(ALLOWED[f]).toBeUndefined();
      expect(found.get(f)).toEqual([]);
    }
  });

  test("every port the plan names exists", () => {
    const names = new Set([...found.keys()].filter((f) => f.startsWith("src/ports/")).map((f) => f.slice("src/ports/".length)));
    for (const port of ["git.ts", "merges.ts", "fetch.ts", "graft.ts", "gh.ts", "files.ts", "clock.ts", "environment.ts", "random.ts", "output.ts", "index.ts"]) {
      expect(names.has(port)).toBe(true);
    }
  });
});

describe("the scan itself", () => {
  test("comments, strings and renaming imports are not offences; code is", () => {
    expect(offences("// Bun.spawn here is a comment\nconst s = \"process.env\";\nimport { a as b } from \"./x.ts\";\n")).toEqual([]);
    expect(offences("try { f(); } catch (e: unknown) { g(); }")).toEqual([]);
    expect(offences("const x = y as Foo;")).toEqual(["cast"]);
    expect(offences("const x = [1] as const;")).toEqual([]);
    expect(offences("const t = `${Date.now()}`;")).toEqual(["clock"]);
    expect(offences("const t = `Date.now() is text`;")).toEqual([]);
    expect(offences("const r: Record<string, unknown> = {};")).toEqual(["unknown", "record"]);
    expect(offences("Bun.spawn([\"git\"]);")).toEqual(["process"]);
    expect(offences("const r = await $`git rev-parse HEAD`.quiet();")).toEqual(["process"]);
    expect(offences("const t = `cost: ${'$'}`;")).toEqual([]);
    expect(offences("const v = process.env.HOME;")).toEqual(["env"]);
    expect(offences("import { spawn } from \"node:child_process\";")).toEqual(["process"]);
    expect(offences("import { readFileSync } from \"node:fs\";")).toEqual(["fs"]);
    expect(offences("import { main } from \"@flyingrobots/parley-emit\";")).toEqual(["emit"]);
    expect(offences("const m = await import(\"node:fs/promises\");")).toEqual(["fs"]);
  });
});
