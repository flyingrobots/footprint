import { expect, setDefaultTimeout, test } from "bun:test";
import { compose, type FileChange } from "../src/footprint.ts";
import { sourceHunkPlacements, type DiffHunk } from "../src/hunks.ts";
import type { HunkGitPort } from "../src/ports/git.ts";
import { compositionSections } from "../src/render.ts";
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

function where(changes: readonly FileChange[], source: Awaited<ReturnType<typeof sourceHunkPlacements>>, budget?: number) {
  const empty = { baseCommit: range.base, headCommit: range.head, files: [] };
  return compositionSections(compose(changes), changes, "base..head", undefined, budget, undefined, undefined,
    { source, markdown: empty, config: empty }).changedFiles;
}

// Different Git byte paths can decode to the same display name. The result still has one record per file.
const collision = "src/\uFFFD.ts";
const textFile = { path: collision, added: 1, removed: 0, binary: false };
const binaryFile = { path: collision, added: 0, removed: 0, binary: true };
const binaryRow = "| `src/\uFFFD.ts` | Unplaced · `Git reports a binary file without text hunks.` | — | — |";
const oneSpent = "1 hunk in 1 file was not placed because the source hunk outline budget was spent.";

test.each([
  ["binary first", [binaryFile, textFile], [binaryRow, oneSpent]],
  ["binary last", [textFile, binaryFile], [binaryRow, oneSpent]],
  ["two spent files", [textFile, textFile], ["2 hunks in 2 files were not placed because the source hunk outline budget was spent."]],
  ["mode change after spent file", [textFile, { ...textFile, added: 0 }, binaryFile],
    ["| `src/\uFFFD.ts` | No hunk placement · source | 0 | 0 |", binaryRow, oneSpent]],
] satisfies [string, FileChange[], string[]][])("keeps records with the same decoded path in order, %s (#304)", async (_, changes, expected) => {
  const git = memoryGit([hunk(0, 0, 1, 1)], [collision]);
  const source = await sourceHunkPlacements(changes, range, git, memoryGraft(), 0);
  const md = where(changes, source);
  const rows = md.split("\n").filter((line) => line.startsWith("| `src/") || line.includes("outline budget was spent"));
  expect(rows).toEqual(expected);
});

test("late evidence survives a small table when budget-spent hunks sort first (#304)", async () => {
  const paths = [...Array.from({ length: 50 }, (_, i) => `src/a${i}.ts`), "src/z.ts"];
  const changes = paths.map((path) => ({ path, added: 1, removed: 0, binary: false }));
  const outline = memoryGraft({ outlines: { "src/z.ts": {
    "head:src/z.ts": [{ symbol: "late", kind: "function", start: 1, end: 3 }],
  } } });
  // Analyse z first, then present in path order.
  const source = await sourceHunkPlacements([...changes].reverse(), range, memoryGit([hunk(0, 0, 1, 1)], paths), outline, 1);
  const md = where(changes, source, 2400);
  expect(md).toContain("| `src/z.ts` | `function` `late` (head) | 1 | 0 |");
  expect(md).toContain("50 hunks in 50 files");
  expect(md).not.toContain("omitted");
});

test("one outline per head covers three hunks, with a counted line for the remaining files (#304)", async () => {
  const paths = Array.from({ length: 30 }, (_, i) => `src/f${i}.ts`);
  const changes = paths.map((path) => ({ path, added: 3, removed: 0, binary: false }));
  const git = memoryGit([hunk(0, 0, 1, 1), hunk(2, 0, 4, 1), hunk(4, 0, 7, 1)], paths);
  const outline = memoryGraft({ outlines: Object.fromEntries(paths.map((path) =>
    [path, { ["head:" + path]: [{ symbol: "run", kind: "function", start: 1, end: 8 }] }])) });
  const source = await sourceHunkPlacements(changes, range, git, outline, 24);
  const md = where(changes, source, 20000);
  expect(md.match(/outline budget was spent/g)).toHaveLength(1);
  expect(md).toContain("18 hunks in 6 files");
  const rows = md.split("\n").filter((line) => line.startsWith("| `src/"));
  expect(rows).toHaveLength(72);
  expect(rows.length + 18).toBe(source.files.reduce((sum, file) => sum + (file.hunks?.length ?? 0), 0));
  const small = where(changes, source, 2400);
  expect(small).toContain("18 hunks in 6 files");
  const omitted = Number(small.match(/(\d+) placement rows? omitted/)?.[1]);
  expect((small.match(/^\| `src\//gm)?.length ?? 0) + omitted).toBe(rows.length);
});

test("a partially outlined file keeps boundary and missing-kind evidence in order (#304)", async () => {
  const changes = [{ path, added: 3, removed: 3, binary: false }];
  const git = memoryGit([hunk(1, 2, 1, 1), hunk(5, 1, 4, 1), hunk(8, 0, 8, 1)]);
  const outline = memoryGraft({ outlines: { [path]: {
    ["base:" + path]: [{ symbol: "one", start: 1, end: 1 }, { symbol: "two", start: 5, end: 6 }],
  } } });
  const source = await sourceHunkPlacements(changes, range, git, outline, 1);
  const md = where(changes, source);
  expect(md).toContain("1 hunk in 1 file was not placed");
  expect(md).toMatch(/crosses a top-level symbol boundary.*\n.*did not name the enclosing symbol/);
  expect(md.match(/^\| `src\//gm)).toHaveLength(2);
});

test("failed outlines cannot crowd out later measured placements or boundary evidence (#304)", async () => {
  const first = "src/a.ts";
  const last = "src/z.ts";
  const changes = [
    { path: first, added: 200, removed: 0, binary: false },
    { path: last, added: 4, removed: 0, binary: false },
  ];
  const git = memoryHunkGit({
    ...range,
    hunks: new Map([
      [first, Array.from({ length: 200 }, (_, i) => hunk(i, 0, i * 2 + 1, 1))],
      [last, [hunk(0, 0, 1, 2), hunk(2, 0, 5, 1), hunk(4, 0, 8, 1)]],
    ]),
    files: new Map([[`head\0${first}`, "missing outline"], [`head\0${last}`, "available"]]),
  });
  const outline = memoryGraft({ outlines: { [last]: { available: [
    { symbol: "one", kind: "function", start: 1, end: 1 },
    { symbol: "late", kind: "function", start: 5, end: 6 },
    { symbol: "partial", start: 8, end: 9 },
  ] } } });
  const source = await sourceHunkPlacements(changes, range, git, outline);
  const md = where(changes, source, 40000);
  expect(md).toContain("`function` `late` (head)");
  expect(md).toMatch(/Graft could not read the source outline.*\n.*crosses a top-level symbol boundary.*\n.*`late`/);
  expect(md.match(/^\| `src\//gm)).toHaveLength(200);
  expect(md).toMatch(/`late`.*\n.*did not name the enclosing symbol/);
  expect(md).toContain("3 placement rows omitted");
  const small = where(changes, source, 2400);
  expect(small).toMatch(/crosses a top-level symbol boundary.*\n.*`late`/);
  const kept = small.match(/^\| `src\//gm)?.length ?? 0;
  expect(kept).toBeLessThan(200);
  expect(small).toMatch(/`late`.*\n.*did not name the enclosing symbol/);
  expect(small).toContain(`${203 - kept} placement rows omitted`);
});
