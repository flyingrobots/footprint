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

setDefaultTimeout(0);

const files = readdirSync(import.meta.dir).filter((f) => f.endsWith(".test.ts")).sort();
const source = (f: string) => readFileSync(join(import.meta.dir, f), "utf8");

describe("no test runs against a clock", () => {
  test("every test file sets no default deadline", () => {
    expect(files.filter((f) => !/^setDefaultTimeout\(0\);$/m.test(source(f)))).toEqual([]);
  });

  test("no test passes a deadline of its own", () => {
    const strays = files.flatMap((f) => source(f).split("\n").flatMap((line, i) =>
      /^\s*\}, *[^\s)].*\);\s*$/.test(line) || /setDefaultTimeout\((?!0\))/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : []));
    expect(strays).toEqual([]);
  });

  test("no test measures elapsed time", () => {
    const strays = files.flatMap((f) => source(f).split("\n").flatMap((line, i) =>
      /Date\.now\(\) *- *[A-Za-z_]|performance\.now|process\.hrtime|Bun\.nanoseconds/.test(line) ? [`${f}:${i + 1}: ${line.trim()}`] : []));
    expect(strays).toEqual([]);
  });
});
