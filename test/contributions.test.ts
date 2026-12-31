import { expect, setDefaultTimeout, test } from "bun:test";
import { readContributions } from "../src/contributions.ts";
import type { ContributionGitPort } from "../src/ports/index.ts";

setDefaultTimeout(0);

async function contributions(base: string, working: string) {
  const file = "caller.ts";
  const author = { commit: "a".repeat(40), name: "Alice", bot: false };
  // Git reports only line 2 replaced. An unchanged first line should keep its blame.
  const git: ContributionGitPort = {
    shallowHistory: async () => false,
    workingRenames: async () => new Map(),
    readFile: async (_, path) => path === file ? base : null,
    fileIntroductions: async () => [author],
    workingHunks: async () => [{ base: { start: 2, count: 1 }, head: { start: 2, count: 1 } }],
    blameLines: async () => new Map([[1, author]]),
  };
  const result = await readContributions(git, { readText: async () => working }, author.commit,
    [{ file, line: 1 }, { file, line: 2 }]);
  return result.files.get(file);
}

for (const [side, base, working] of [
  ["base", "\uFEFF", ""],
  ["working", "", "\uFEFF"],
] as const) {
  test(`a BOM retained only in the ${side} text preserves call-site attribution`, async () => {
    const file = await contributions(`${base}call();\ncall(1);\n`, `${working}call();\ncall(2);\n`);
    expect(file?.unavailable).toBeUndefined();
    expect(file?.lines.get(1)).toEqual({ line: 1, baseLine: 1, contributor: "Alice" });
    expect(file?.lines.get(2)).toEqual({ line: 2, baseLine: null, contributor: null });
  });
}

test("an embedded U+FEFF still reports a contribution alignment mismatch", async () => {
  const file = await contributions("call();\ncall(1);\n", "call\uFEFF();\ncall(2);\n");
  expect(file?.unavailable?.code).toBe("git.contribution_alignment_unavailable");
  expect(file?.lines.size).toBe(0);
});
