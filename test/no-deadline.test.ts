// No test has a deadline, and no test measures elapsed time. A wall-clock limit fails a test when
// the machine is busy rather than when the code is wrong: a CLI run that takes 10 s idle once took
// 977 s under load, and a five-second default failed twenty tests that had nothing wrong with them.
// How long something takes is a benchmark, not a test.
//
// A hang is still caught: the CI job's timeout-minutes bounds the whole run. A test of footprint's
// own deadlines races a stand-in that never answers, so no load can make it answer in time, and a
// deadline that did not work hangs the test instead of passing it.
//
// Bun applies setDefaultTimeout per file, and a preload's call reaches only the first file loaded
// (bunfig's [test] timeout is ignored), so each test file sets it itself.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

setDefaultTimeout(0);

const files = readdirSync(import.meta.dir).filter((f) => f.endsWith(".test.ts")).sort();
const source = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");


const CLOCKS = new Set(["performance.now", "process.hrtime", "Bun.nanoseconds"]);
const isDateNow = (n: ts.Node) => ts.isCallExpression(n) && n.expression.getText().replace(/^globalThis\./, "") === "Date.now";
const hasName = (n: ts.Node): boolean => ts.isIdentifier(n) || n.getChildren().some(hasName);

/** Each place a source measures elapsed time: a monotonic clock read, or `Date.now() - start`. */
function elapsed(text: string, name = "x.ts"): string[] {
  const file = ts.createSourceFile(name, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const hits: string[] = [];
  const visit = (n: ts.Node): void => {
    const at = () => `${name}:${file.getLineAndCharacterOfPosition(n.getStart()).line + 1}: ${n.getText().slice(0, 80)}`;
    // A monotonic clock read, called or taken as a value (`.bind`, passed along).
    if (ts.isPropertyAccessExpression(n) && CLOCKS.has(n.getText().replace(/\s+/g, "").replace(/^globalThis\./, ""))) hits.push(at());
    // `Date.now() - start` measures; `Date.now() - 2 * 60 * 1000`, a fixed offset, does not.
    if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.MinusToken && isDateNow(n.left) && hasName(n.right)) hits.push(at());
    ts.forEachChild(n, visit);
  };
  visit(file);
  return hits;
}

describe("no test runs against a clock", () => {
  test("every test file sets no default deadline", () => {
    expect(files.filter((f) => !/^setDefaultTimeout\(0\);$/m.test(source(f)))).toEqual([]);
  });

  test("no test passes a deadline of its own", () => {
    const strays = files.flatMap((f) => source(f).split("\n").flatMap((line, i) =>
      /^\s*\}, *[^\s)].*\);\s*$/.test(line) || /setDefaultTimeout\((?!0\))/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : []));
    expect(strays).toEqual([]);
  });

  // Read from the syntax tree, so a test that names these in a string (the architecture scan's
  // own cases) is not mistaken for one that calls them.
  test("no test measures elapsed time", () => {
    expect(files.flatMap((f) => elapsed(source(f), f))).toEqual([]);
  });

  test("the elapsed-time check sees calls, not text", () => {
    expect(elapsed("const t = performance.now();")).toHaveLength(1);
    expect(elapsed("const d = Date.now() - started;")).toHaveLength(1);
    expect(elapsed("process.hrtime.bigint();")).toHaveLength(1);
    expect(elapsed("Bun.nanoseconds();")).toHaveLength(1);
    expect(elapsed("globalThis.performance.now();")).toHaveLength(1);
    expect(elapsed("const clock = performance.now.bind(performance);")).toHaveLength(1);
    expect(elapsed("const read = Bun.nanoseconds;")).toHaveLength(1);
    expect(elapsed("const d = Date.now() - start * 1;")).toHaveLength(1);
    expect(elapsed("const s = \"performance.now(); Date.now() - started\";")).toEqual([]);
    expect(elapsed("const old = new Date(Date.now() - 2 * 60 * 60 * 1000);")).toEqual([]);
  });
});
