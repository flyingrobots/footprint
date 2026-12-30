import { expect, setDefaultTimeout, test } from "bun:test";
import { declaredOwners, readCodeowners } from "../src/codeowners.ts";
import type { HunkGitPort } from "../src/ports/index.ts";

setDefaultTimeout(0);

test("matches GitHub's published root, directory and globstar cases", () => {
  const content = [
    "# GitHub CODEOWNERS example",
    "* @default",
    "*.js @js",
    "/build/logs/ @logs",
    "docs/* doc@example.org",
    "apps/ @app",
    "/scripts/ @tools @ops",
    "**/logs @every-log",
    "/apps/* @top-app",
    "/apps/github",
    "",
  ].join("\n");
  const expected = {
    "index.js": ["@js"],
    "src/utils.js": ["@js"],
    "build/logs/run.txt": ["@every-log"],
    "some/logs/nightly/run.txt": ["@every-log"],
    "docs/getting-started.md": ["doc@example.org"],
    "docs/build-app/troubleshooting.md": ["@default"],
    "other/apps/frontend/page.ts": ["@app"],
    "apps/start.ts": ["@top-app"],
    "apps/github/internal/main.ts": [],
    "scripts/tasks/run.ts": ["@tools", "@ops"],
    "tools/scripts/run.ts": ["@default"],
    "Scripts/run.ts": ["@default"],
  };
  expect(Object.fromEntries(declaredOwners(content, Object.keys(expected)))).toEqual(expected);
});

test("the root directory owns root and nested files unless a later rule overrides it", () => {
  const content = [
    "* @earlier",
    "/ @team",
    "/docs/ @writers",
    "/docs/generated/",
    "// @invalid",
    "/docs// @invalid",
    "/ invalid-owner",
  ].join("\n");
  const expected = {
    "README.md": ["@team"],
    "src/lib/app.ts": ["@team"],
    "src/docs/index.md": ["@team"],
    "docs": ["@team"],
    "docs/index.md": ["@writers"],
    "docs/generated/index.md": [],
  };
  expect(Object.fromEntries(declaredOwners(content, Object.keys(expected)))).toEqual(expected);
});

test("a later ownerless root rule clears earlier owners at every depth", () => {
  const paths = Array.from({ length: 8 }, (_, depth) => "src/".repeat(depth) + "file.ts");
  const owners = declaredOwners("* @earlier\n/\n", paths);
  expect([...owners.values()]).toEqual(paths.map(() => []));
});

test("handles escaped spaces, anchored patterns, owner replacement and invalid rules", () => {
  const content = "* @default\n/src/ @local\n/src/a/**/z?.ts @glob\n" +
    "/src/file\\ name.ts @space @space # inline comment\n" +
    "!/src/ @ignored\n\\#hash @ignored\n/src/[ab].ts @ignored\n/src/bad.ts prose\n";
  const expected = {
    "src/file name.ts": ["@space"],
    "src/a/z1.ts": ["@glob"],
    "src/a/long/path/z2.ts": ["@glob"],
    "top/src/a/z1.ts": ["@default"],
    "src/a.ts": ["@local"],
    "src/bad.ts": ["@local"],
    "#hash": ["@default"],
  };
  expect(Object.fromEntries(declaredOwners(content, Object.keys(expected)))).toEqual(expected);
});

test("ignores GitHub's documented invalid triple-star example", () => {
  const content = "* @default\n***/*.rb @invalid\n";
  expect(declaredOwners(content, ["lib/app.rb"]).get("lib/app.rb")).toEqual(["@default"]);
});

test("reads paths in precedence order and stops on an unreadable highest candidate", async () => {
  const base = "a".repeat(40);
  const checked: string[] = [];
  const preferredReader: Pick<HunkGitPort, "readFile"> = {
    async readFile(ref, path, maxBytes) {
      expect(ref).toBe(base);
      expect(maxBytes).toBe(3 * 1024 * 1024 - 1);
      checked.push(path);
      if (path === ".github/CODEOWNERS") return null;
      return path === "CODEOWNERS" ? "* @root\n" : "* @docs\n";
    },
  };
  const owner = await readCodeowners(preferredReader, base, ["src/app.ts", "src/app.ts"]);
  expect(checked).toEqual([".github/CODEOWNERS", "CODEOWNERS"]);
  expect(owner).toEqual({ status: "available", base, source: "CODEOWNERS", files: new Map([["src/app.ts", ["@root"]]]) });

  const failure = { code: "git.unreadable", reason: "The pinned file was unavailable." };
  checked.length = 0;
  const refusingReader: Pick<HunkGitPort, "readFile"> = {
    async readFile(_ref, path) {
      checked.push(path);
      return failure;
    },
  };
  const unavailable = await readCodeowners(refusingReader, base, []);
  expect(checked).toEqual([".github/CODEOWNERS"]);
  expect(unavailable).toEqual({ status: "unavailable", base, reason: failure });
});

test("the CODEOWNERS parser handles seeded malformed and wildcard-heavy inputs", () => {
  let state = 85;
  const alphabet = "/*?[\\]#@! .\0abc";
  for (let trial = 0; trial < 160; trial++) {
    const rows = Array.from({ length: 4 }, () => {
      const path = Array.from({ length: trial % 23 + 1 }, () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return alphabet.charAt(state % alphabet.length);
      }).join("");
      return `${path} @fixture`;
    });
    const result = declaredOwners(rows.join("\n"), ["a/b.ts", "c.ts"]);
    expect(result.size).toBe(2);
    expect(result.get("a/b.ts")?.every((owner) => owner === "@fixture")).toBe(true);
  }
});
