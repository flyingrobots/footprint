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
    [{
      path,
      added: hunks.reduce((sum, hunk) => sum + hunk.head.count, 0),
      removed: hunks.reduce((sum, hunk) => sum + hunk.base.count, 0),
      binary: false,
    }],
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

test("a thematic break does not hide the following indented heading", async () => {
  const text = ["## Old", "", "- - -", "  ## New", "", "Changed text"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["New"], line: 4, newHeading: false },
  ]);
});

test("HTML comments hide both fake headings and fence markers", async () => {
  const text = ["## Real", "", "<!--", "### Fake", "`".repeat(3), "-->", "Body", "## Next", "More body"].join("\n");
  const result = await places(text, [insertion(7), insertion(9)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Next"], line: 8, newHeading: false }],
  ]);
});

test("a tab-indented list fence does not hide the next heading", async () => {
  const text = ["## Real", "", "- ~~~", "\t### Example", "  ~~~", "", "### Actual", "Body"].join("\n");
  const result = await places(text, [insertion(4), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real", "Actual"], line: 7, newHeading: false }],
  ]);
});

test.each([
  ["  \t", "continued"],
  ["\t", "continued"],
  ["  \t", ""],
  ["\t", ""],
])("column four via %j ends list prose after %j", async (indent, lazy) => {
  const lines = [
    "## Old", "", "- Item", ...(lazy ? [lazy] : []), indent + "## Child", "Real section", "===", "Body",
  ];
  const result = await places(lines.join("\n"), [insertion(4), insertion(lines.length)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: lines.length - 2, newHeading: false }],
  ]);
});

test.each([
  "-  >\t prose",
  "-  > ## Heading\n   >\t prose",
  "-  > > ## Heading\n   >\t > prose",
  ">\t  prose",
])("a quote tab preserves enough indentation for code in %j", async (prefix) => {
  const lines = [...prefix.split("\n"), "Real section", "===", "Body"];
  const result = await places(lines.join("\n"), [insertion(lines.length)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: lines.length - 2, newHeading: false },
  ]);
});

test("a quote tab at column three takes one column and leaves the following prose lazy", async () => {
  const text = ["- >\t prose", "continued", "===", "Body"].join("\n");
  const result = await places(text, [insertion(4)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test("heading content retains tabs after a mixed-indentation list interrupt", async () => {
  const text = ["- Item", "  \t## Child", "Real\tsection", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real\tsection"], line: 3, newHeading: false },
  ]);
});

test("a space after a single-character Setext underline retains its heading", async () => {
  const text = ["Release notes", "- ", "", "Body"].join("\n");
  const result = await places(text, [insertion(4)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Release notes"], line: 1, newHeading: false },
  ]);
});

test("an indented continuation can be part of a Setext heading", async () => {
  const text = ["Release", "    notes", "---", "", "Body"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Release notes"], line: 1, newHeading: false },
  ]);
});

test("a tab after a list marker introduces its fenced example", async () => {
  const text = ["## Real", "", "-\t~~~", "\t# Fake", "\t~~~", "---", "", "Changed prose"].join("\n");
  const result = await places(text, [insertion(4), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
  ]);
});

test("a non-one ordered marker cannot start a list fence in a paragraph", async () => {
  const text = ["## Old", "", "Paragraph", "2. ~~~", "   ## New", "", "Changed text"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["New"], line: 5, newHeading: false },
  ]);
});

test("a non-one ordered marker can continue a Setext title", async () => {
  const text = ["Release", "2. notes", "===", "", "Changed prose"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Release 2. notes"], line: 1, newHeading: false },
  ]);
});

test("inline HTML is retained in a Setext heading", async () => {
  const text = ["<em>Overview</em>", "---", "", "Changed body"].join("\n");
  const result = await places(text, [insertion(4)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["<em>Overview</em>"], line: 1, newHeading: false },
  ]);
});

test("HTML blocks cannot supply fake headings or start a Markdown fence", async () => {
  const text = ["## Old", "", "<pre>", "### Fake", "~~~", "</pre>", "", "<div>", "### Fictitious", "</div>", "", "## Real", "Body"].join("\n");
  const result = await places(text, [insertion(4), insertion(9), insertion(13)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real"], line: 12, newHeading: false }],
  ]);
});

test.each([">\t  ## Child", ">     ## Child"])("a quoted list retains its indentation before %j", async (child) => {
  const text = ["## Old", "", "> 10. Parent", "> continued", child, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(4), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: 6, newHeading: false }],
  ]);
});

test.each([
  ["> ~~~", "> \t> Item"],
  ["> <div>", "> \t> Item"],
  ["> ~~~", "> Item"],
  ["> <div>", "> Item"],
])("quoted block %s treats %j as content", async (opener, content) => {
  const text = [opener, content, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

test("a quoted list underline missing its inner quote stays lazy text", async () => {
  const result = await places("> - > Item\n> \t===\nReal section\n===\nBody", [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test.each([
  ["> - Item", "> \t==="],
  ["> - > Item", "> \t> ==="],
])("a quoted list underline matching %s and %j ends its paragraph", async (item, underline) => {
  const text = [item, underline, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

test.each([
  ["- - [ref]: /url", "  prose"],
  ["- - [ref]: /url", "    prose"],
  ["- - Item", "  prose"],
])("the nested item %s retains %j until the child heading", async (item, prose) => {
  const text = [item, prose, "      ## Child", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
  ]);
});

test.each([
  "- > [ref]: /url",
  "- > [ref]:\n  > /url",
  '- > [ref]: /url\n  > "title"',
  '- > [ref]:\n  > /url\n  > "title"',
  "- > [ref]:\n/url",
  '- > [ref]: /url\n"title"',
  "- > [ref]: /url\n  > [next]: /other",
  "- > [ref]: /url\n  > [next]: /other\n  > [last]: /end",
])("reference-only list content %j supplies no Setext title", async (definitions) => {
  const text = [definitions, "  > ===", "Not a document heading", "===", "Body"].join("\n");
  const result = await places(text, [insertion(text.split("\n").length)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test.each([
  "- > [ref]: /url\n  > Title",
  "- > [ref]: /url\nTitle",
  "- > Title\n  > [ref]: /url",
])("prose among list references %j supplies a Setext title", async (title) => {
  const text = [title, "  > ===", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
  ]);
});

test.each([
  "- > [ref]:\n  > /url\n  > Title",
  "- > [ref]:\n  > /url(",
  '- > [ref]: /url\n  > "title" and prose',
])("a wrapped reference leaves genuine Setext text in %j", async (prefix) => {
  const lines = [...prefix.split("\n"), "  > ===", "Real section", "===", "Body"];
  const result = await places(lines.join("\n"), [insertion(lines.length)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: lines.length - 2, newHeading: false },
  ]);
});

test.each([
  '- > [ref]: /url "first\n  > second\n  > third\n  > fourth"',
  "- > [long\n  > label]:\n  > /url\n  > (title)",
  "- > [first]: /one\n  > [long\nlabel]:\n===\n  > 'a title\ncontinued'\n  > [last]: /end",
  "- > [first]: /one\n  >     [next]: /two\n  >     [third]:\n  > /three\n  > (a long\n  > title)",
])("a quoted definition in %j leaves only adjacent prose for Setext", async (definitions) => {
  // A quoted heading closes the paragraph, letting the next title escape the list.
  const suffix = ["  > ===", "Real section", "===", "Body"];
  const lines = definitions.split("\n");
  const withProse = [...lines, "  > Independent prose", ...suffix];
  const heading = await places(withProse.join("\n"), [insertion(withProse.length)]);
  expect(heading.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: withProse.length - 2, newHeading: false },
  ]);

  const alone = [...lines, ...suffix];
  const lazy = await places(alone.join("\n"), [insertion(alone.length)]);
  expect(lazy.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test.each(["===", "/url"])("a lazy reference destination %j supplies no quoted title", async (destination) => {
  const text = ["- > [a]:", destination, "  > ===", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test("a matching quote marker makes === an underline instead of a lazy destination", async () => {
  const result = await places("- > [a]:\n  > ===\nReal section\n===\nBody", [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

test.each([
  ["> [ref]: /url", "Real section"],
  ["> [a]:\n/u", "x"],
])("a quote-only reference %j admits lazy prose until a blank line", async (definition, heading) => {
  const lines = [...definition.split("\n"), heading, "===", "Body"];
  const lazy = await places(lines.join("\n"), [insertion(lines.length)]);
  const separated = await places([definition, "", heading, "===", "Body"].join("\n"), [insertion(lines.length + 1)]);
  expect(lazy.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
  expect(separated.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [heading], line: lines.length - 1, newHeading: false },
  ]);
});

test.each(["2. Item", "-", "3) More"])("a list starting with %j leaves a reference-only quote", async (item) => {
  const text = ["> [ref]: /url", item, "> ===", "Not a heading", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test("lazy prose after a quoted reference can still form a quoted heading", async () => {
  const text = ["> [ref]: /url", "Title", "> ===", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
  ]);
});

test("an empty item outside a quoted list leaves the next heading in the document", async () => {
  const result = await places("> - Item\n-\nReal section\n===\nBody", [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

test.each(['> [a]: /url\n> "title"', "> [a]: /url", "> [a]:\n> /url"])(
  "indented prose after %j continues the quote unless separated by a blank line",
  async (definition) => {
    const lines = [...definition.split("\n"), ">     prose", "Real section", "===", "Body"];
    const joined = await places(lines.join("\n"), [insertion(lines.length)]);
    const separate = [definition, ">", ...lines.slice(-4)].join("\n");
    const code = await places(separate, [insertion(lines.length + 1)]);
    expect(joined.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
    expect(code.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: ["Real section"], line: lines.length - 1, newHeading: false },
    ]);
  },
);

test("leaving an inner quote lets the outer quote open an ordered list", async () => {
  const result = await places("> > Item\n> 2. ## Child\nReal section\n===\nBody", [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

test("a quoted paragraph can continue lazily before the next top-level heading", async () => {
  const text = ["## Old", "", "> Quoted prose", "2. ~~~", "   ## New", "", "Changed text"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["New"], line: 5, newHeading: false },
  ]);
});

test("leaving a quoted fence does not continue the quote as a paragraph", async () => {
  const text = ["## Old", "", "> ~~~", "> fenced", "2. ~~~", "   ## Fake", "   ~~~", "", "## Real", "Body"].join("\n");
  const result = await places(text, [insertion(6), insertion(10)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real"], line: 9, newHeading: false }],
  ]);
});

test("a link reference definition before a break does not become a heading", async () => {
  const text = ["## Old", "", "[ref]: /guide", "---", "", "Changed text"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Old"], line: 1, newHeading: false },
  ]);
});

test("reference-like text can stay in a Setext heading paragraph", async () => {
  const text = ["Heading", "[ref]: /guide", "---", "", "Changed text"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Heading [ref]: /guide"], line: 1, newHeading: false },
  ]);
});

test("a top-level quote ends the preceding list indentation", async () => {
  const text = ["## Old", "", "- Item", "> Quoted prose", "  ## New", "", "Changed"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["New"], line: 5, newHeading: false },
  ]);
});

test("an invalid bare reference destination can be the text of a Setext heading", async () => {
  const text = ["## Old", "", "[ref]: /guide(", "---", "", "Changed"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["[ref]: /guide("], line: 3, newHeading: false },
  ]);
});

test("balanced and escaped reference destinations stay out of the heading outline", async () => {
  for (const destination of ["/guide(a)", "/guide\\("]) {
    const text = ["## Old", "", "[ref]: " + destination, "---", "", "Changed"].join("\n");
    const result = await places(text, [insertion(6)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: ["Old"], line: 1, newHeading: false },
    ]);
  }
});

test("a nested list dedent preserves its enclosing item's indentation", async () => {
  const text = ["## Real", "", "- Parent", "  - Child", "", "  ## Example", "", "Body"].join("\n");
  const result = await places(text, [insertion(6), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real"], line: 1, newHeading: false }],
  ]);
});

test("a list dedent can leave every item before a document heading", async () => {
  const text = ["## Old", "", "- Parent", "  - Child", "", "## Real", "Body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real"], line: 6, newHeading: false },
  ]);
});

test("a link reference destination on the next line is consumed before a break", async () => {
  const text = ["## Real", "", "[guide]:", "  /guide", "---", "", "Changed body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real"], line: 1, newHeading: false },
  ]);
});

test("a link reference title on its own line stays out of the heading outline", async () => {
  const text = ["## Real", "", "[guide]: /guide", '  "A title"', "---", "", "Changed body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real"], line: 1, newHeading: false },
  ]);
});

test("a multiline reference title before a break stays out of the heading outline", async () => {
  const text = ["## Real", "", '[ref]: /url "first', "second", "third", 'fourth"', "---", "", "Changed"].join("\n");
  const result = await places(text, [insertion(9)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real"], line: 1, newHeading: false },
  ]);
});

test("a multiline reference leaves adjacent prose as an independent Setext heading", async () => {
  const text = [
    "## Real", "", "[first]: /one", "[long", "label]:", "  /two", "  'a title", "continued'",
    "Independent", "prose", "---", "", "Changed",
  ].join("\n");
  const result = await places(text, [insertion(13)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Independent prose"], line: 9, newHeading: false },
  ]);
});

test.each(["[\n]: /two", "[ \t ]: /two"])("a whitespace-only label in %j remains heading prose", async (title) => {
  const lines = ["[one]: /one", ...title.split("\n"), "===", "Body"];
  const result = await places(lines.join("\n"), [insertion(lines.length)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [title.replace("\n", " ")], line: 2, newHeading: false },
  ]);
});

test.each(["    Independent", "2. Item", "<span>"])("after a definition %j still belongs to the paragraph", async (first) => {
  const lines = ['[ref]: /url "first', 'second"', first, "prose", "===", "Body"];
  const result = await places(lines.join("\n"), [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [first.trim() + " prose"], line: 3, newHeading: false },
  ]);
});

test("a blank after a definition lets indentation start code", async () => {
  const text = '[ref]: /url "first\nsecond"\n\n    Independent\nprose\n===\nBody';
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["prose"], line: 5, newHeading: false },
  ]);
});

test("label content and length follow CommonMark characters", async () => {
  for (const label of ["\u00a0", "🦶".repeat(999)]) {
    const result = await places(`[${label}]: /url\n===\nBody`, [insertion(3)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
  }
});

test("a thousand characters across two lines cannot form a label", async () => {
  const first = "[" + "x".repeat(998);
  const result = await places(first + "\ny]: /url\n===\nBody", [insertion(4)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [first + " y]: /url"], line: 1, newHeading: false },
  ]);
});

test("indented definitions after the first leave the document heading intact", async () => {
  const wrapped = ["[first]: /one", "    [next]: /two", "\t[last]:", "/three", "Section", "===", "Body"].join("\n");
  const wrappedResult = await places(wrapped, [insertion(7)]);
  expect(wrappedResult.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Section"], line: 5, newHeading: false },
  ]);

  const text = ["[first]: /one", "    [next]: /two", "\t[last]: /three", "Section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Section"], line: 4, newHeading: false },
  ]);
});

test("an invalid continuation remains text in a Setext heading", async () => {
  const text = ["## Old", "", "[guide]:", "  /guide(", "---", "", "Changed body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["[guide]: /guide("], line: 3, newHeading: false },
  ]);
});

test("a reference destination cannot consume the Setext underline of its own paragraph", async () => {
  const text = ["## Old", "", "[guide]:", "---", "", "Changed"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["[guide]:"], line: 3, newHeading: false },
  ]);
});

test("a reference destination cannot consume an empty ATX heading", async () => {
  const text = ["## Old", "", "[guide]:", "##", "", "Changed"].join("\n");
  const result = await places(text, [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [""], line: 4, newHeading: false },
  ]);
});

test("a reference destination can start with a hash when it is a fragment", async () => {
  const text = ["## Old", "", "[guide]:", "#fragment", "---", "", "Changed"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Old"], line: 1, newHeading: false },
  ]);
});

test("YAML front matter stays outside the document outline and preserves line numbers", async () => {
  const text = ["\uFEFF---", "# Metadata comment", "title: Guide", "---", "", "# Guide", "", "## Setup", "Changed"].join("\r\n");
  const result = await places(text, [insertion(2), insertion(9)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "outside" }],
    [{ kind: "heading", path: ["Setup"], line: 8, newHeading: false }],
  ]);
});

test("closed TOML front matter stays outside the document outline", async () => {
  const text = ["+++", "# Metadata comment", 'title = "Guide"', "+++", "", "## Setup", "Changed"].join("\n");
  const result = await places(text, [insertion(3), insertion(7)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "outside" }],
    [{ kind: "heading", path: ["Setup"], line: 6, newHeading: false }],
  ]);
});

test("an opening rule without recognizable closed front matter keeps ordinary headings", async () => {
  for (const fixture of [
    { lines: ["---", "Section title", "---", "Changed"], title: "Section title", line: 2 },
    { lines: ["---", "name: Guide", "## Real", "Changed"], title: "Real", line: 3 },
  ]) {
    const result = await places(fixture.lines.join("\n"), [insertion(4)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: [fixture.title], line: fixture.line, newHeading: false },
    ]);
  }
});

test("a deletion hunk uses Git's head anchor and never marks a heading new", async () => {
  const text = ["## Context", "Remaining body", "## Next", "Next body"].join("\n");
  const beforeFirstLine: DiffHunk = { base: { start: 1, count: 1 }, head: { start: 0, count: 0 } };
  const afterBody: DiffHunk = { base: { start: 4, count: 1 }, head: { start: 2, count: 0 } };
  const result = await places(text, [beforeFirstLine, afterBody]);
  expect(result.files[0]?.hunks).toEqual([
    { ...beforeFirstLine, locations: [{ kind: "outside" }] },
    { ...afterBody, locations: [{ kind: "heading", path: ["Context"], line: 1, newHeading: false }] },
  ]);
});

test("a deleted Markdown file preserves its hunk and reports the deletion", async () => {
  const hunk: DiffHunk = { base: { start: 1, count: 4 }, head: { start: 0, count: 0 } };
  const result = await markdownHunkPlacements(
    [{ path, added: 0, removed: 4, binary: false }],
    range,
    memoryHunkGit({ ...range, hunks: new Map([[path, [hunk]]]), files: new Map() }),
    memoryFiles({}),
  );
  expect(result.files).toMatchObject([{
    path,
    hunks: [{ ...hunk, locations: [{ kind: "unplaced", code: "git.hunk_file_deleted", reason: "The Markdown file was deleted in the evaluated range." }] }],
  }]);
});

test("ordinary prose with an equals sign between plus rules keeps its heading", async () => {
  const text = ["+++", "One plus one = two", "", "## Real", "Changed text", "+++", "", "More"].join("\n");
  const result = await places(text, [insertion(8)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real"], line: 4, newHeading: false },
  ]);
});

test("TOML metadata can begin with dotted quoted keys or an array of tables", async () => {
  for (const field of ['config . "some key" = "Guide"', '[[config."some key"]]']) {
    const text = ["+++", field, "# Metadata", "+++", "", "## Real", "Changed"].join("\n");
    const result = await places(text, [insertion(3), insertion(7)]);
    expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
      [{ kind: "outside" }],
      [{ kind: "heading", path: ["Real"], line: 6, newHeading: false }],
    ]);
  }
});

test.each(["- Item", "1. Item", "- Parent\n  - Child"])(
  "a lazy continuation of %s stays in the list until a document heading interrupts it",
  async (item) => {
    const lines = ["## Old", "", ...item.split("\n"), "continued", "more prose", "   ## Example", "## Real", "Changed"];
    const result = await places(lines.join("\n"), [insertion(lines.length - 2), insertion(lines.length)]);
    expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
      [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
      [{ kind: "heading", path: ["Real"], line: lines.length - 1, newHeading: false }],
    ]);
  },
);

test("an unindented list continuation cannot become a document Setext heading", async () => {
  const text = ["## Old", "", "- Item", "continued", "---", "Next section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(4), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Next section"], line: 6, newHeading: false }],
  ]);
});

test.each(["- - ~~~", "- - <div>"])(
  "dedenting from a nested block opened by %s leaves the next Setext heading visible",
  async (opener) => {
    const text = ["## Old", "", opener, "    code", "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(7)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: ["Real section"], line: 5, newHeading: false },
    ]);
  },
);

test.each([
  ["10. > ~~~", "    > code"],
  ["10. > <div>", "    > code"],
  ["- - > > ~~~", "    > > code"],
  ["10. > - > <div>", "    >   > code"],
])("leaving the quoted block in %s restores document headings", async (opener, content) => {
  const text = ["## Old", "", opener, content, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 5, newHeading: false },
  ]);
});

test.each([
  ["  > Title", "  > ==="],
  ["  > Title", "  > ---"],
  ["  > - Title", "  >   ==="],
  ["  > - > Title", "  >   > ==="],
])("the quoted Setext heading %s / %s ends its list paragraph", async (title, underline) => {
  const text = ["## Old", "", "- Item", title, underline, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(8)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 6, newHeading: false },
  ]);
});

test("an underline without its quote marker stays lazy prose in the list", async () => {
  const text = ["## Old", "", "- > Title", "  ===", "continued", "===", "Body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Old"], line: 1, newHeading: false },
  ]);
});

test("a new quote starting with === cannot underline the list item outside it", async () => {
  const text = ["## Old", "", "- Item", "  > ===", "continued", "===", "Body"].join("\n");
  const result = await places(text, [insertion(7)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Old"], line: 1, newHeading: false },
  ]);
});

test.each(["- > ## Quoted", "- - ## Nested", "- > 1. > ## Deep"])(
  "a contained heading in %s leaves the next Setext heading at document level",
  async (item) => {
    const text = ["## Old", "", item, "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(6)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
    ]);
  },
);

test.each([
  ["- > 1. Parent", "  >    - Child"],
  ["- > 10. Parent", "  >     - Child"],
  ["- > 10. Parent", "  >     > Child"],
  ["- > 10. - First", "  >     - Sibling"],
])("lazy text after a child of %s (%s) stays in the quoted list until a break", async (parent, child) => {
  const text = ["## Old", "", parent, child, "continued", "---", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5), insertion(9)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: 7, newHeading: false }],
  ]);
});

test.each([
  ["10. > 10. Parent", "    > continued", "    >     ## Child"],
  ["10. > 10. Parent", "    > continued", "    >     > ## Child"],
  ["10. > 10. Parent", "    > continued", "    > 11. ## Sibling"],
  ["10. > > 10. Parent", "    > continued", "    > >     ## Child"],
  ["10. > 10. Parent", "    > ===", "    >     ## Child"],
])("lazy line %s / %s keeps list ownership until %s", async (parent, lazy, interrupt) => {
  const text = ["## Old", "", parent, lazy, interrupt, "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(4), insertion(8)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: 6, newHeading: false }],
  ]);
});

test("a lazy line can omit both a nested quote and its ordered list indentation", async () => {
  const text = [
    "## Old", "", "10. > > 10. Parent", "    > continued", "    > >     - Child",
    "continued again", "---", "Real section", "===", "Body",
  ].join("\n");
  const result = await places(text, [insertion(6), insertion(10)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: 8, newHeading: false }],
  ]);
});

test.each([
  ["- > 1. ## Child", "  >    Prose"],
  ["- > 10. ## Child", "  >     Prose"],
])("the quoted item %s still owns prose after its heading", async (item, prose) => {
  const text = ["## Old", "", item, prose, "continued", "---", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5), insertion(9)]);
  expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
    [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
    [{ kind: "heading", path: ["Real section"], line: 7, newHeading: false }],
  ]);
});

test.each([
  ["- > q", "  -", "Title"],
  ["- > q", "  2.", "Title"],
  ["- > > foo", "  > 2. ## Heading", "Real section"],
])("leaving %s for %s ends the quoted paragraph", async (item, marker, heading) => {
  const result = await places([item, marker, heading, "===", "Body"].join("\n"), [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [heading], line: 3, newHeading: false },
  ]);
});

test.each([
  ["    x", "Title"],
  ["    code", "Real section"],
])("a blank after an empty item leaves %s as document code", async (code, heading) => {
  const result = await places(["-", "", code, heading, "===", "Body"].join("\n"), [insertion(6)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: [heading], line: 4, newHeading: false },
  ]);
});

test.each([
  ["a quoted Setext heading", "- > - Title\n  >   ===\n  >     prose\nNot a document heading\n===\nBody"],
  ["a lazy reference-like line", "- > - Item\n  >   continued\n  > [ref]: /url\nReal section\n===\nBody"],
  ["a blank in a nonempty item", "- item\n\n    x\nTitle\n===\nBody"],
  ["immediate content in an empty item", "-\n  x\nTitle\n===\nBody"],
])("list prose after %s still accepts lazy text", async (_, text) => {
  const result = await places(text, [insertion(text.split("\n").length)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
});

test.each(["- > Prose", "- - Prose", "- > 1. > Prose"])(
  "contained prose in %s permits lazy text until a thematic break",
  async (item) => {
    const text = ["## Old", "", item, "continued", "---", "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(4), insertion(8)]);
    expect(result.files[0]?.hunks?.map((h) => h.locations)).toEqual([
      [{ kind: "heading", path: ["Old"], line: 1, newHeading: false }],
      [{ kind: "heading", path: ["Real section"], line: 6, newHeading: false }],
    ]);
  },
);

// Pandoc 3.14 with -f gfm places the empty list outside the quote.
test.each(["-", "+", "*", "2.", "3)", "   3) \t"])(
  "empty marker %j ends quoted prose after a reference",
  async (marker) => {
    const text = ["> [a]: /url", ">     prose", marker, "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(6)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
      { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
    ]);
  },
);

// Pandoc GFM keeps the underline and the following lazy lines in the quote.
test.each([">     [b]: /b", "    [b]: /b", "> \t\t[b]: /b", "      [b]: /b"])(
  "continued definition %j leaves no quoted title for a Setext underline",
  async (definition) => {
    const text = ["> [a]: /url", definition, "> ===", "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(6)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
  },
);

// Pandoc GFM renders a break inside one list item, then an indented code block.
test("a nested thematic break stops list nesting before the following code", async () => {
  const text = ["- * * *", "      Item", "Real section", "===", "Body"].join("\n");
  const result = await places(text, [insertion(5)]);
  expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
    { kind: "heading", path: ["Real section"], line: 3, newHeading: false },
  ]);
});

// Pandoc GFM keeps the reference paragraph open for interruption rules.
// A marker that cannot interrupt becomes the text of the inner Setext heading.
for (const [first, next] of [["> ", "> "], ["- ", "  "]] as const) {
  test.each(["2. x", "3) x", "-", "+", "*", "2.", "3)"])(
    `matched ${first}after a reference treats %j as heading text`,
    async (marker) => {
      const text = [first + "[a]: /url", next + marker, next + "===", "Real section", "===", "Body"].join("\n");
      const result = await places(text, [insertion(6)]);
      expect(result.files[0]?.hunks?.[0]?.locations).toEqual([
        { kind: "heading", path: ["Real section"], line: 4, newHeading: false },
      ]);
    },
  );

  test(`matched ${first}after a reference lets 1. x open a child list`, async () => {
    const text = [first + "[a]: /url", next + "1. x", next + "===", "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(6)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
  });

  test(`matched ${first}after a reference keeps inline HTML in the paragraph`, async () => {
    const text = [first + "[a]: /url", next + "<span>", "Real section", "===", "Body"].join("\n");
    const result = await places(text, [insertion(5)]);
    expect(result.files[0]?.hunks?.[0]?.locations).toEqual([{ kind: "outside" }]);
  });
}
