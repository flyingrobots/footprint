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

async function compare(path: string, before: string, after: string, hunks: readonly DiffHunk[]) {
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
  return configHunkPlacements(changes, range, git, documents);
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
