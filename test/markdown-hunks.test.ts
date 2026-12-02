import { expect, setDefaultTimeout, test } from "bun:test";
import { markdownHunkPlacements } from "../src/markdown-hunks.ts";
import type { DiffHunk } from "../src/hunks.ts";
import { memoryHunkGit } from "./fakes/git-hunks.ts";
import { memoryFiles } from "./fakes/system.ts";

setDefaultTimeout(0);

const path = "CHANGELOG.md";
const range = { base: "base", head: "head" };

function insertion(start: number, count = 1): DiffHunk {
  return { base: { start: start - 1, count: 0 }, head: { start, count } };
}

async function places(text: string | null, hunks: readonly DiffHunk[]) {
  return markdownHunkPlacements(
    [{ path, added: hunks.reduce((sum, hunk) => sum + hunk.head.count, 0), removed: 0, binary: false }],
    range,
    memoryHunkGit({ ...range, hunks: new Map([[path, hunks]]), files: new Map() }),
    memoryFiles({ [path]: text }),
  );
}

test("locates a changelog hunk under Unreleased and Fixed", async () => {
  const text = [
    "# Changelog", "", "## Unreleased", "", "### Fixed", "", "- Fixed rendering.", "",
  ].join("\n");
  const hunk = insertion(7);
  const result = await places(text, [hunk]);
  expect(result.files).toEqual([{
    path,
    hunks: [{ ...hunk, locations: [{ kind: "heading", path: ["Unreleased", "Fixed"], line: 5, newHeading: false }] }],
  }]);
});

test("marks an introduced heading and retains distinct paths in a spanning hunk", async () => {
  const text = ["## Unreleased", "### Changed", "- This behavior changed.", "### Fixed", "- Fixed it."].join("\n");
  const addedHeading = insertion(3, 3);
  const result = await places(text, [addedHeading]);
  expect(result.files[0]?.hunks).toEqual([{
    ...addedHeading,
    locations: [
      { kind: "heading", path: ["Unreleased", "Changed"], line: 2, newHeading: false },
      { kind: "heading", path: ["Unreleased", "Fixed"], line: 4, newHeading: true },
    ],
  }]);
});

test("recognizes Setext headings and ignores code inside a longer fence", async () => {
  const fence = "`".repeat(4);
  const text = [
    "Introductory text.", "", "# Changelog", "", "Unreleased", "----------", "",
    fence + "md", "### Fake A", "`".repeat(3), "### Fake B", fence, "",
    "### Fixed", "", "- Fixed it.", "",
  ].join("\n");
  const hunks = [insertion(1), insertion(6), insertion(11), insertion(16)];
  const result = await places(text, hunks);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "outside" }],
    [{ kind: "heading", path: ["Unreleased"], line: 5, newHeading: true }],
    [{ kind: "heading", path: ["Unreleased"], line: 5, newHeading: false }],
    [{ kind: "heading", path: ["Unreleased", "Fixed"], line: 14, newHeading: false }],
  ]);
});

test("preserves Git ranges when the document could not be read", async () => {
  const hunk = insertion(2, 3);
  const result = await places(null, [hunk]);
  expect(result.files).toMatchObject([{
    path, hunks: [{ ...hunk, locations: [{ kind: "unplaced", code: "file.unreadable" }] }],
  }]);
});

test("seeded headings never place a hunk under a heading that follows it", async () => {
  let seed = 129;
  const next = (cap: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % cap;
  };
  const text = Array.from({ length: 100 }, (_, i) => next(4) === 0 ? `## heading ${i + 1}` : `body ${i + 1}`).join("\n");
  const hunks = Array.from({ length: 150 }, () => insertion(next(90) + 1, next(10) + 1));
  const result = await places(text, hunks);
  const records = result.files[0]?.hunks ?? [];
  expect(records).toHaveLength(hunks.length);
  for (const record of records) {
    const end = record.head.start + record.head.count - 1;
    const lastHeading = text.split("\n").slice(0, record.head.start).findLastIndex((line) => line.startsWith("## ")) + 1;
    if (lastHeading === 0) expect(record.locations[0]).toEqual({ kind: "outside" });
    else expect(record.locations[0]).toMatchObject({ kind: "heading", line: lastHeading });
    for (const location of record.locations) {
      if (location.kind !== "heading") continue;
      expect(location.line).toBeLessThanOrEqual(end);
      expect(location.newHeading).toBe(location.line >= record.head.start);
    }
  }
});

test("a fence opened on a list item hides its example heading", async () => {
  const fence = "~".repeat(3);
  const text = ["## Real section", "", "- " + fence, "  ### Example", "  " + fence, "", "### Actual heading"].join("\n");
  const result = await places(text, [insertion(4), insertion(7)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Real section"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section", "Actual heading"], line: 7, newHeading: true }],
  ]);
});
