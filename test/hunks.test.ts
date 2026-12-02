import { expect, setDefaultTimeout, test } from "bun:test";
import type { FileChange } from "../src/footprint.ts";
import { sourceHunkPlacements, type DiffHunk } from "../src/hunks.ts";
import type { HunkGitPort } from "../src/ports/git.ts";
import { memoryGraft } from "./fakes/graft.ts";
import { memoryHunkGit } from "./fakes/git-hunks.ts";

setDefaultTimeout(0);

const range = { base: "base", head: "head" };
const path = "src/example.ts";
const change = { path, added: 4, removed: 2, binary: false };

function hunk(baseStart: number, baseCount: number, headStart: number, headCount: number): DiffHunk {
  return { base: { start: baseStart, count: baseCount }, head: { start: headStart, count: headCount } };
}

function memoryGit(hunks: readonly DiffHunk[], paths: readonly string[] = [path]): HunkGitPort {
  return memoryHunkGit({
    ...range,
    hunks: new Map(paths.map((file) => [file, hunks])),
    files: new Map(paths.flatMap((file) => Object.values(range).map((commit) => [`${commit}\0${file}`, `${commit}:${file}`]))),
  });
}

test("places each source hunk against the correct outline and includes the end of a symbol", async () => {
  const addition = hunk(7, 0, 8, 1);
  const separator = hunk(10, 0, 11, 1);
  const replacement = hunk(14, 2, 15, 2);
  const docs = { path: "README.md", added: 1, removed: 0, binary: false };
  const outline = memoryGraft({ outlines: { [path]: {
    ["head:" + path]: [{ symbol: "show", kind: "function", start: 3, end: 8 }],
    ["base:" + path]: [{ symbol: "Presenter", kind: "class", start: 12, end: 18 }],
  } } });

  const result = await sourceHunkPlacements([docs, change], range, memoryGit([addition, separator, replacement]), outline);
  expect(result.outlinesRun).toBe(2);
  expect(result.files).toEqual([{
    path,
    hunks: [
      { ...addition, side: "head", placement: { kind: "symbol", name: "show", symbolKind: "function" } },
      { ...separator, side: "head", placement: { kind: "outside" } },
      { ...replacement, side: "base", placement: { kind: "symbol", name: "Presenter", symbolKind: "class" } },
    ],
  }]);
});

test("keeps spanning hunks and missing outline evidence visibly unplaced", async () => {
  const spanning = hunk(2, 0, 3, 4);
  const unsupported = { path: "src/example.unknown", added: 4, removed: 0, binary: false };
  const outline = memoryGraft({ outlines: { [path]: {
    ["head:" + path]: [
      { symbol: "first", kind: "function", start: 1, end: 4 },
      { symbol: "second", kind: "class", start: 5, end: 9 },
    ],
  } } });

  const result = await sourceHunkPlacements([change, unsupported], range, memoryGit([spanning], [path, unsupported.path]), outline);
  expect(result.files).toMatchObject([
    { path, hunks: [{ ...spanning, side: "head", placement: { kind: "unplaced", code: "hunk.crosses_symbol_boundary" } }] },
    { path: unsupported.path, hunks: [{ ...spanning, side: "head", placement: { kind: "unplaced", code: "graft.outline_failed" } }] },
  ]);
});

test("reads a rename's base outline under the former path and states the outline limit", async () => {
  const before = "src/original.ts";
  const renamed: FileChange = { ...change, previousPath: before };
  const removal = hunk(6, 1, 5, 0);
  const addition = hunk(12, 0, 12, 1);
  const outline = memoryGraft({ outlines: { [before]: {
    ["base:" + before]: [{ symbol: "original", kind: "function", start: 2, end: 6 }],
  } } });

  const result = await sourceHunkPlacements([renamed], range, memoryGit([removal, addition], [path, before]), outline, 1);
  expect(result).toMatchObject({
    outlinesRun: 1,
    outlineBudget: 1,
    files: [{
      path,
      previousPath: before,
      hunks: [
        { ...removal, side: "base", placement: { kind: "symbol", name: "original", symbolKind: "function" } },
        { ...addition, side: "head", placement: { kind: "unplaced", code: "hunk.outline_budget_spent" } },
      ],
    }],
  });
});

test("seeded random hunk ranges only name symbols enclosing their full range", async () => {
  const a = { symbol: "alpha", kind: "function", start: 2, end: 13 };
  const b = { symbol: "beta", kind: "class", start: 15, end: 28 };
  const spans = [a, b];
  const outline = memoryGraft({ outlines: { [path]: { ["head:" + path]: spans } } });
  let seed = 128;
  const roll = (cap: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % cap;
  };
  const hunks = Array.from({ length: 150 }, () => {
    const start = 1 + roll(39);
    return hunk(start - 1, 0, start, 1 + roll(12));
  });

  const result = await sourceHunkPlacements([change], range, memoryGit(hunks), outline);
  const placed = result.files[0]?.hunks ?? [];
  expect(placed).toHaveLength(hunks.length);
  for (const { head, placement } of placed) {
    const last = head.start + head.count - 1;
    const enclosing = spans.find((span) => span.start <= head.start && last <= span.end);
    if (enclosing === undefined) expect(placement.kind).not.toBe("symbol");
    else expect(placement).toEqual({ kind: "symbol", name: enclosing.symbol, symbolKind: enclosing.kind });
  }
});

test("keeps unavailable Git ranges distinct from a file without changed lines", async () => {
  const binary = { path: "src/binary.ts", added: 0, removed: 0, binary: true };
  const mode = { path: "src/mode.ts", added: 0, removed: 0, binary: false };
  const result = await sourceHunkPlacements([binary, mode, change], range, memoryGit([], []), null);
  expect(result.outlinesRun).toBe(0);
  expect(result.files).toMatchObject([
    { path: binary.path, hunks: null, reason: { code: "git.hunks_binary" } },
    { path: mode.path, hunks: [] },
    { path, hunks: null, reason: { code: "git.hunks_failed" } },
  ]);
});
