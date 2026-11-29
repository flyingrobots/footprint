// Builds test/fixtures/history.bundle, the git history the CLI tests run against instead of this
// repository's own (flyingrobots/footprint#70). Every commit has a fixed author, committer and
// date, so the commit ids are the same on every machine and every run; the bundle's bytes are
// checked into the repository and this script is the record of how they were made.
//
// Usage: bun scripts/make-history-fixture.ts [--out <path>]
//
// Each commit is tagged, so a test names the range it means (`signature~1..signature`) rather
// than counting back from HEAD:
//
//   base       the starting tree: two systems (src, lib), tests, docs, RELEASE.md and AGENTS.md
//   signature  the exported `render` gains an optional parameter; callers in src and lib
//   tests      a change to test files only
//   rename     src/util.ts renamed to src/helpers.ts, content unchanged
//   wide       adds src/api.ts, 120 exported functions, each called from lib, app, cmd and pkg
//   docs       a README-only change (HEAD of main)
//
// Repository tooling, not part of the package: it prints the bundle path and each tag's commit id.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const outFlag = process.argv.indexOf("--out");
const OUT = outFlag > 0 ? resolve(process.argv[outFlag + 1]!) : join(ROOT, "test/fixtures/history.bundle");
const WIDE = 120;
// One caller per system: the --human report lists at most 100 call sites per system, so a report
// that has to pass 40960 characters unbounded needs several systems, not more symbols.
const WIDE_CALLERS = ["lib/alpha.ts", "app/beta.ts", "cmd/gamma.ts", "pkg/delta.ts"];

const repo = mkdtempSync(join(tmpdir(), "footprint-history-"));
// Nothing from the user's or the system's git configuration reaches the fixture.
const env: Record<string, string> = {
  PATH: process.env.PATH ?? "/usr/bin:/bin",
  HOME: repo,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Fixture Author",
  GIT_AUTHOR_EMAIL: "author@example.invalid",
  GIT_COMMITTER_NAME: "Fixture Author",
  GIT_COMMITTER_EMAIL: "author@example.invalid",
  TZ: "UTC",
};

function git(...args: string[]): string {
  return execFileSync("git", ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", "-c", "core.autocrlf=false", ...args], { cwd: repo, env, encoding: "utf8" }).trim();
}

function write(files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(repo, path)), { recursive: true });
    writeFileSync(join(repo, path), text);
  }
}

let day = 0;
function commit(tag: string, message: string): void {
  day += 1;
  const date = `2026-01-${String(day).padStart(2, "0")}T12:00:00Z`;
  env.GIT_AUTHOR_DATE = date;
  env.GIT_COMMITTER_DATE = date;
  git("add", "-A");
  git("commit", "-q", "-m", message);
  git("tag", tag);
}

const render = (signature: string, body: string) => `/** Renders a title as a Markdown heading. */
export function render(${signature}): string {
  ${body}
}
`;

git("init", "-q", "-b", "main");

write({
  "README.md": "# fixture\n\nA small project for footprint's CLI tests.\n",
  "AGENTS.md": "# Working agreement\n\nRun `bun test` before every commit.\n",
  "RELEASE.md": "# Releasing\n\n## After merge\n\n- Tag the merge commit as `vX.Y.Z` and push the tag.\n",
  "package.json": `${JSON.stringify({ name: "fixture", version: "1.0.0", private: true, type: "module" }, null, 2)}\n`,
  ".gitignore": "node_modules/\n",
  "docs/guide.md": "# Guide\n\nCall `render` with a title.\n",
  "src/render.ts": render("title: string", "return `# ${title}`;"),
  "src/format.ts": 'import { render } from "./render";\n\nexport function formatAll(titles: string[]): string {\n  return titles.map((t) => render(t)).join("\\n");\n}\n',
  "src/util.ts": "export function clamp(n: number, lo: number, hi: number): number {\n  return Math.min(hi, Math.max(lo, n));\n}\n",
  "src/cli.ts": 'import { render } from "./render";\nimport { clamp } from "./util";\n\nconsole.log(render(process.argv[2] ?? "untitled"), clamp(1, 0, 2));\n',
  "lib/report.ts": 'import { render } from "../src/render";\n\nexport function report(name: string): string {\n  return render(name);\n}\n',
  "lib/index.ts": 'export { report } from "./report";\n',
  "test/render.test.ts": 'import { expect, test } from "bun:test";\nimport { render } from "../src/render";\n\ntest("render", () => expect(render("a")).toBe("# a"));\n',
  "test/format.test.ts": 'import { expect, test } from "bun:test";\nimport { formatAll } from "../src/format";\n\ntest("formatAll", () => expect(formatAll(["a"])).toBe("# a"));\n',
});
commit("base", "Start the fixture project");

write({
  "src/render.ts": render("title: string, level = 1", 'return `${"#".repeat(level)} ${title}`;'),
  "src/cli.ts": 'import { render } from "./render";\nimport { clamp } from "./util";\n\nconsole.log(render(process.argv[2] ?? "untitled", 2), clamp(1, 0, 2));\n',
  "lib/report.ts": 'import { render } from "../src/render";\n\nexport function report(name: string): string {\n  return render(name, 2);\n}\n',
});
commit("signature", "render takes an optional heading level");

write({
  "test/render.test.ts": 'import { expect, test } from "bun:test";\nimport { render } from "../src/render";\n\ntest("render", () => expect(render("a")).toBe("# a"));\ntest("render at level 2", () => expect(render("a", 2)).toBe("## a"));\n',
});
commit("tests", "Test the heading level");

git("mv", "src/util.ts", "src/helpers.ts");
write({ "src/cli.ts": 'import { render } from "./render";\nimport { clamp } from "./helpers";\n\nconsole.log(render(process.argv[2] ?? "untitled", 2), clamp(1, 0, 2));\n' });
commit("rename", "Rename util to helpers");

const names = Array.from({ length: WIDE }, (_, i) => `operation${String(i).padStart(3, "0")}`);
write({
  "src/api.ts": names.map((n, i) => `/** Operation ${i}. */\nexport function ${n}(input: number): number {\n  return input + ${i};\n}\n`).join("\n"),
  ...Object.fromEntries(WIDE_CALLERS.map((file) => [
    file,
    `import { ${names.join(", ")} } from "../src/api";\n\nexport const results = [\n${names.map((n) => `  ${n}(1),`).join("\n")}\n];\n`,
  ])),
});
commit("wide", `Add ${WIDE} API operations`);

write({ "README.md": "# fixture\n\nA small project for footprint's CLI tests.\n\nSee docs/guide.md.\n" });
commit("docs", "Point the README at the guide");

mkdirSync(dirname(OUT), { recursive: true });
git("-c", "pack.threads=1", "bundle", "create", "-q", OUT, "HEAD", "main", "--tags");
console.log(OUT);
for (const line of git("tag", "--format=%(refname:short) %(objectname)").split("\n")) console.log(line);
