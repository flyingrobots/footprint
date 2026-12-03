import { expect, setDefaultTimeout, test } from "bun:test";
import { configDocuments } from "../src/adapters/config-documents.ts";
import { configHunkPlacements } from "../src/config-hunks.ts";
import type { DiffHunk } from "../src/hunks.ts";
import { memoryHunkGit } from "./fakes/git-hunks.ts";
import { memoryFiles } from "./fakes/system.ts";

setDefaultTimeout(0);

const range = { base: "base", head: "head" };

function replacement(line: number, count = 1): DiffHunk {
  return { base: { start: line, count }, head: { start: line, count } };
}

async function compare(
  path: string, before: string, after: string, hunks: readonly DiffHunk[], onHistoricalConfig?: (text: string) => boolean,
) {
  const changes = [{
    path,
    added: hunks.reduce((sum, hunk) => sum + hunk.head.count, 0),
    removed: hunks.reduce((sum, hunk) => sum + hunk.base.count, 0),
    binary: false,
  }];
  const git = memoryHunkGit({ ...range, hunks: new Map([[path, hunks]]), files: new Map() });
  const documents = {
    base: configDocuments(memoryFiles({ [path]: before })),
    head: configDocuments(memoryFiles({ [path]: after })),
  };
  return configHunkPlacements(changes, range, git, documents,
    onHistoricalConfig === undefined ? undefined : { onHistoricalConfig });
}

const value = (data: string | number | boolean | null) => ({ kind: "value", value: data } as const);
const absent = { kind: "absent" } as const;

test("a package.json hunk names the dependency and both versions", async () => {
  const before = ['{', '  "dependencies": {', '    "@git-stunts/plumbing": "^3.3.3"', '  }', '}'].join("\n");
  const after = before.replace("^3.3.3", "4.0.0-rc.1");
  const hunk = replacement(3);
  expect(await compare("package.json", before, after, [hunk])).toEqual({
    baseCommit: "base",
    headCommit: "head",
    files: [{
      path: "package.json", format: "json", status: "parsed",
      hunks: [{ ...hunk, edits: [{
        path: ["dependencies", "@git-stunts/plumbing"],
        before: value("^3.3.3"), after: value("4.0.0-rc.1"), dependencyBump: true,
      }] }],
    }],
  });
});

test("disjoint YAML hunks report their own typed key changes", async () => {
  const before = ["service:", "  enabled: false", "  config:", "    retries: 3", "    label: north"].join("\n");
  const after = before.replace("false", "true").replace("retries: 3", "retries: 4");
  const hunks = [replacement(2), replacement(4)];
  const report = await compare("deploy/settings.yaml", before, after, hunks);
  expect(report.files).toMatchObject([{
    path: "deploy/settings.yaml", format: "yaml", status: "parsed",
    hunks: [
      { ...hunks[0], edits: [{ path: ["service", "enabled"], before: value(false), after: value(true), dependencyBump: false }] },
      { ...hunks[1], edits: [{ path: ["service", "config", "retries"], before: value(3), after: value(4), dependencyBump: false }] },
    ],
  }]);
});

test("a renamed key and a changed array element have distinct paths", async () => {
  const before = ['{', '  "old": null,', '  "names": ["a", "b"]', '}'].join("\n");
  const after = before.replace('"old"', '"new"').replace('"b"', '"c"');
  const report = await compare("settings.json", before, after, [replacement(2, 2)]);
  const file = report.files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  expect(file.hunks[0]?.edits).toHaveLength(3);
  expect(file.hunks[0]?.edits).toContainEqual({ path: ["old"], before: value(null), after: absent, dependencyBump: false });
  expect(file.hunks[0]?.edits).toContainEqual({ path: ["new"], before: absent, after: value(null), dependencyBump: false });
  expect(file.hunks[0]?.edits).toContainEqual({ path: ["names", 1], before: value("b"), after: value("c"), dependencyBump: false });
});

test("invalid JSON at base preserves Git coordinates and names the failing side", async () => {
  const hunk = replacement(1);
  const report = await compare("settings.json", '{"enabled":true,}', '{"enabled":true}', [hunk]);
  expect(report.files).toMatchObject([{
    path: "settings.json", format: "json", status: "unparsed", hunks: [hunk],
    issues: [{ side: "base", code: "config.invalid_json", reason: expect.any(String) }],
  }]);
});

test("reformatting and moving JSON keys reports no changed values", async () => {
  const hunk = { base: { start: 1, count: 1 }, head: { start: 1, count: 4 } };
  const report = await compare("settings.json", '{"x":1,"y":[2,3]}', '{\n  "y": [2, 3],\n  "x": 1\n}', [hunk]);
  expect(report.files).toMatchObject([{ status: "parsed", hunks: [{ ...hunk, edits: [] }] }]);
});

test("seeded JSON pairs report exactly the changed paths for the hunk", async () => {
  let seed = 130;
  function next(): number {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 9) % 13;
  }
  for (let sample = 0; sample < 50; sample += 1) {
    const before = { service: { flag: next(), attempts: next() }, workers: [next(), next(), next()] };
    const after = { service: { flag: next(), attempts: next() }, workers: [next(), next(), next()] };
    const expected = [
      ...(["flag", "attempts"] as const).filter((key) => before.service[key] !== after.service[key]).map((key) => ["service", key]),
      ...before.workers.flatMap((item, index) => item === after.workers[index] ? [] : [["workers", index]]),
    ];
    const report = await compare("settings.json", JSON.stringify(before), JSON.stringify(after), [replacement(1)]);
    const file = report.files[0];
    expect(file?.status).toBe("parsed");
    if (file?.status !== "parsed") return;
    const actual = file.hunks[0]?.edits.map(({ path }) => path) ?? [];
    expect(actual).toHaveLength(expected.length);
    for (const path of expected) expect(actual).toContainEqual(path);
  }
});

test("npm lockfiles report versions without exposing resolution and integrity internals", async () => {
  const before = [
    "{", '  "packages": {', '    "node_modules/alpha": {',
    '      "version": "1.0.0",', '      "integrity": "old"', "    }", "  }", "}",
  ].join("\n");
  const after = before.replace("1.0.0", "2.0.0").replace('"old"', '"new"');
  const hunks = [replacement(4), replacement(5)];
  const report = await compare("package-lock.json", before, after, hunks);
  expect(report.files).toMatchObject([{ status: "parsed", hunks: [
    { ...hunks[0], edits: [{
      path: ["packages", "node_modules/alpha", "version"], before: value("1.0.0"), after: value("2.0.0"), dependencyBump: false,
    }] },
    { ...hunks[1], edits: [] },
  ] }]);
});

test("pnpm lockfiles keep importer and package versions while omitting lock metadata", async () => {
  const before = [
    "importers:", "  .:", "    dependencies:", "      '@scope/alpha':", "        specifier: ^1.0.0",
    "        version: 1.0.0", "packages:", "  '@scope/alpha@1.0.0':", "    resolution: { integrity: old }",
  ].join("\n");
  const after = before.replaceAll("1.0.0", "2.0.0").replace("old", "new");
  const hunks = [replacement(5), replacement(6), replacement(8), replacement(9)];
  const file = (await compare("pnpm-lock.yaml", before, after, hunks)).files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  expect(file.hunks.map(({ edits }) => edits.map(({ path }) => path))).toEqual([
    [],
    [["importers", ".", "dependencies", "@scope/alpha", "version"]],
    [["packages", "@scope/alpha@1.0.0"], ["packages", "@scope/alpha@2.0.0"]],
    [],
  ]);
});

test("pnpm peer context cannot create a package version edit", async () => {
  const before = [
    "importers:", "  .:", "    dependencies:", "      alpha:", "        version: 1.0.0(peer@1.0.0)",
    "snapshots:", "  alpha@1.0.0(peer@1.0.0): {}",
  ].join("\n");
  const after = before.replaceAll("peer@1.0.0", "peer@2.0.0");
  const file = (await compare("pnpm-lock.yaml", before, after, [replacement(5), replacement(7)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [] }, { edits: [] }] });
});

test("a YAML alias value change is attributed to its changed anchor", async () => {
  const before = "first: &a false\nsecond: &b true\ncopy: *a\n";
  const after = "first: &b false\nsecond: &a true\ncopy: *a\n";
  const file = (await compare("settings.yaml", before, after, [replacement(1, 2)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [
    { path: ["copy"], before: value(false), after: value(true), dependencyBump: false },
  ] }] });
});

test("numeric YAML keys remain distinct from quoted strings", async () => {
  const before = "1: no\n'1': unchanged\n";
  const after = "1: yes\n'1': unchanged\n";
  const file = (await compare("settings.yaml", before, after, [replacement(1)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [
    { path: [{ kind: "yaml_key", value: 1 }], before: value("no"), after: value("yes"), dependencyBump: false },
  ] }] });
});

test("JSON and YAML report exactly represented large numbers", async () => {
  const before = "9007199254740992";
  const after = "9007199254740993";
  for (const [path, wrap] of [
    ["settings.json", (text: string) => '{"id":' + text + '}'],
    ["settings.yaml", (text: string) => "id: " + text + "\n"],
  ] as const) {
    const file = (await compare(path, wrap(before), wrap(after), [replacement(1)])).files[0];
    expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [{
      path: ["id"], before: { kind: "number", decimal: before }, after: { kind: "number", decimal: after },
    }] }] });
  }
});

test("whitespace between a property name and value does not acquire the value edit", async () => {
  const before = '{\n  "retry":\n  \n\n    3\n}';
  const after = '{\n  "retry":\n\t\n\n    4\n}';
  const file = (await compare("settings.json", before, after, [replacement(3), replacement(5)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [
    { edits: [] }, { edits: [{ path: ["retry"], before: value(3), after: value(4) }] },
  ] });
});

test("array insertions retain the whole positional change at the containing path", async () => {
  const before = '{"workers":[\n  "a",\n  "b"\n]}';
  const after = '{"workers":[\n  "inserted",\n  "a",\n  "b"\n]}';
  const hunk = { base: { start: 1, count: 0 }, head: { start: 2, count: 1 } };
  const file = (await compare("settings.json", before, after, [hunk])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [{
    path: ["workers"], before: { kind: "value", value: ["a", "b"] },
    after: { kind: "value", value: ["inserted", "a", "b"] },
  }] }] });
});

test("fractional YAML mapping keys keep their exact decimal identity", async () => {
  const key = "0.1234567890123456789";
  const neighbor = "0.1234567890123456790: unchanged\n";
  const file = (await compare("settings.yaml", key + ": off\n" + neighbor, key + ": on\n" + neighbor, [replacement(1)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [{
    path: [{ kind: "yaml_key", value: { kind: "number", decimal: key } }],
    before: value("off"), after: value("on"),
  }] }] });
});

test("rebinding mapping anchors attributes a nested alias change to both declarations", async () => {
  const before = "first: &pick\n  answer: 42\nsecond: &other\n  answer: 43\nchoice: *pick\n";
  const after = "first: &other\n  answer: 42\nsecond: &pick\n  answer: 43\nchoice: *pick\n";
  const file = (await compare("settings.yaml", before, after, [replacement(1), replacement(3)])).files[0];
  const edits = [{ path: ["choice", "answer"], before: value(42), after: value(43) }];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits }, { edits }] });
});

test("historical final keys require a changed alias target and base key evidence", async () => {
  const before = [
    "alternate: &alternate {historical: prior}",
    "first: &first {old: before}",
    "fixed: &fixed {old: stable}",
    "provenance: valueOnly",
    "choice: *first",
    "steady: *fixed",
  ].join("\n");
  const after = before.replace("historical: prior}", "historical: prior, valueOnly: new}")
    .replace("old: stable}", "old: stable, historical: new}").replace("choice: *first", "choice: *alternate");
  const report = await compare("settings.yaml", before, after, [replacement(1), replacement(3), replacement(5)],
    (text) => text === "historical" || text === "valueOnly");
  const file = report.files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  const edits = file.hunks.flatMap(({ edits }) => edits);
  expect(edits.map(({ path }) => path)).toEqual(expect.arrayContaining([
    ["choice", "historical"], ["choice", "valueOnly"], ["steady", "historical"], ["fixed", "historical"],
  ]));
  const marked = edits.filter(({ historicalCredential }) => historicalCredential).map(({ path }) => path.join("."));
  expect(new Set(marked)).toEqual(new Set(["choice.historical"]));
});

test("an unchanged anchor path stays the same when its line shifts", async () => {
  const before = "prior: {historical: retained}\nbound: &pick {old: stable}\nchoice: *pick\n";
  const after = "prefix: inserted\nprior: {historical: retained}\nbound: &pick {old: stable, historical: new}\nchoice: *pick\n";
  const hunks = [
    { base: { start: 0, count: 0 }, head: { start: 1, count: 1 } },
    { base: { start: 2, count: 1 }, head: { start: 3, count: 1 } },
  ];
  const report = await compare("settings.yaml", before, after, hunks, (text) => text === "historical");
  const file = report.files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  const edit = file.hunks[1]?.edits.find(({ path }) => path[0] === "choice" && path[1] === "historical");
  expect(edit).toMatchObject({ before: absent, after: value("new") });
  expect(edit?.historicalCredential).toBeUndefined();
});

test("an array insertion stays out of a formatting-only hunk elsewhere in the array", async () => {
  const before = '{"workers":[\n  "a",\n  "b",\n  "c",\n  "d"\n]}';
  const after = '{"workers":[\n  "a" ,\n  "b",\n  "c",\n  "new",\n  "d"\n]}';
  const insertion = { base: { start: 4, count: 0 }, head: { start: 5, count: 1 } };
  const file = (await compare("settings.json", before, after, [replacement(2), insertion])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [] }, { edits: [{
    path: ["workers"], before: { kind: "value", value: ["a", "b", "c", "d"] },
    after: { kind: "value", value: ["a", "b", "c", "new", "d"] },
  }] }] });
});

test("YAML float and integer mapping keys have distinct typed paths", async () => {
  const before = "1: integer\n1.0: old\n";
  const after = "1: integer\n1.0: new\n";
  const file = (await compare("settings.yaml", before, after, [replacement(2)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [{
    path: [{ kind: "yaml_key", value: 1, yaml_type: "float" }], before: value("old"), after: value("new"),
  }] }] });
});

test("nested array item formatting does not inherit a different hunk's edits", async () => {
  const before = '{"workers":[\n  {\n    "retry":\n\n\n      3\n  },\n  "b",\n  "c",\n  "d"\n]}\n';
  const after = before.replace('"retry":\n\n', '"retry":\n\t\n').replace("      3", "      4").replace('  "d"', '  "new",\n  "d"');
  const insertion = { base: { start: 9, count: 0 }, head: { start: 10, count: 1 } };
  const file = (await compare("settings.json", before, after, [replacement(4), replacement(6), insertion])).files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  expect(file.hunks.map(({ edits }) => edits.map(({ path }) => path))).toEqual([[], [["workers"]], [["workers"]]]);
});

test("an array edit keeps a collection-key rename on its own hunk", async () => {
  const before = '{"workers":[\n  {\n    "limits": {\n      "retry": 3\n    }\n  },\n  "b",\n  "c",\n  "d"\n]}\n';
  const after = before.replace('"limits"', '"policy"').replace('  "d"', '  "new",\n  "d"');
  const insertion = { base: { start: 8, count: 0 }, head: { start: 9, count: 1 } };
  const file = (await compare("settings.json", before, after, [replacement(3), insertion])).files[0];
  expect(file?.status).toBe("parsed");
  if (file?.status !== "parsed") return;
  expect(file.hunks.map(({ edits }) => edits.map(({ path }) => path))).toEqual([[["workers"]], [["workers"]]]);
});

test("a YAML version directive hunk reports values changed by its interpretation", async () => {
  const before = "%YAML 1.1\n---\nenabled: on\nlabel: old\n";
  const after = "%YAML 1.2\n---\nenabled: on\nlabel: new\n";
  const file = (await compare("settings.yaml", before, after, [replacement(1), replacement(4)])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [
    { edits: [{ path: ["enabled"], before: value(true), after: value("on") }] },
    { edits: [{ path: ["label"], before: value("old"), after: value("new") }] },
  ] });
});

test("a removed YAML directive retains its typed mapping-key changes", async () => {
  const before = "%YAML 1.1\n---\non: active\n";
  const after = "---\non: active\n";
  const hunk = { base: { start: 1, count: 1 }, head: { start: 0, count: 0 } };
  const file = (await compare("settings.yaml", before, after, [hunk])).files[0];
  expect(file).toMatchObject({ status: "parsed", hunks: [{ edits: [
    { path: [{ kind: "yaml_key", value: true }], before: value("active"), after: absent },
    { path: ["on"], before: absent, after: value("active") },
  ] }] });
});

test("duplicate keys under the alternate version do not hide unrelated directive edits", async () => {
  const before = '%YAML 1.1\n---\nenabled: on\n\non: 1\n"on": 2\n';
  const after = "%YAML 1.2\n---\nenabled: on\n\non: 1\ntrue: 2\n";
  const file = (await compare("settings.yaml", before, after, [replacement(1), replacement(6)])).files[0];
  expect(file).toMatchObject({ status: "parsed" });
  if (file?.status !== "parsed") return;
  expect(file.hunks[0]?.edits).toContainEqual({ path: ["enabled"], before: value(true), after: value("on"), dependencyBump: false });
  expect(file.hunks[1]?.edits.map(({ path }) => path)).not.toContainEqual(["enabled"]);
});

test("duplicate keys under the document's declared version stay unparsed", async () => {
  const before = "%YAML 1.1\n---\non: 1\ntrue: 2\n";
  const after = "%YAML 1.2\n---\non: 1\ntrue: 2\n";
  const hunk = replacement(1);
  const file = (await compare("settings.yaml", before, after, [hunk])).files[0];
  expect(file).toMatchObject({ status: "unparsed", hunks: [hunk], issues: [{ side: "base", code: "config.invalid_yaml" }] });
});
