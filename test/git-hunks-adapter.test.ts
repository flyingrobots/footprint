import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { committedTextFiles, gitHunks } from "../src/adapters/git/hunks.ts";
import { memoryHunkGit } from "./fakes/git-hunks.ts";
import { memoryFiles } from "./fakes/system.ts";

setDefaultTimeout(0);

const scratch = mkdtempSync(join(tmpdir(), "footprint-git-hunks-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function fixture() {
  const dir = mkdtempSync(join(scratch, "repo-"));
  const git = (...args: string[]): string => {
    const result = Bun.spawnSync(["git", ...args], { cwd: dir, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    if (!result.success) throw Error(`git ${args.join(" ")}: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  };
  git("init", "-q", "-b", "main");
  const commit = (message: string) => {
    git("add", "--all");
    git("-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgSign=false", "commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  return { dir, git, commit };
}

test("Git supplies separate zero-context insertion and removal ranges for a literal path", async () => {
  const { dir, git, commit } = fixture();
  const path = "[literal]\tname.ts";
  const before = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\n";
  const after = "one\ntwo\ninserted\nthree\nfour\nfive\nsix\neight\n";
  writeFileSync(join(dir, path), before);
  const base = commit("base");
  writeFileSync(join(dir, path), after);
  const head = commit("head");
  git("config", "diff.interHunkContext", "100");

  const change = { path, added: 1, removed: 1, binary: false };
  const hunks = [
    { base: { start: 2, count: 0 }, head: { start: 3, count: 1 } },
    { base: { start: 7, count: 1 }, head: { start: 7, count: 0 } },
  ];
  const adapter = gitHunks(dir);
  const fake = memoryHunkGit({
    base, head, hunks: new Map([[path, hunks]]),
    files: new Map([[`${base}\0${path}`, before], [`${head}\0${path}`, after]]),
  });

  for (const port of [adapter, fake]) {
    expect(await port.diffHunks(base, head, change)).toEqual(hunks);
    expect(await port.readFile(base, path)).toBe(before);
    expect(await port.readFile(head, path)).toBe(after);
    expect(await port.readFile(base, "not tracked.ts")).toBeNull();
  }
  expect(await adapter.diffHunks(base, head, { ...change, added: 2 })).toMatchObject({ code: "git.hunks_unreadable" });
});

test("a bounded committed read checks blob bytes before returning text", async () => {
  const { dir, commit } = fixture();
  writeFileSync(join(dir, "CODEOWNERS"), "å");
  const head = commit("owners");
  const fake = memoryHunkGit({ base: head, head, hunks: new Map(), files: new Map([[`${head}\0CODEOWNERS`, "å"]]) });
  for (const port of [gitHunks(dir), fake]) {
    expect(await port.readFile(head, "CODEOWNERS", 1)).toMatchObject({ code: "git.hunk_content_too_large" });
    expect(await port.readFile(head, "CODEOWNERS", 2)).toBe("å");
  }
});

test("Git compares the two file blobs of a rename and preserves their paths for content reads", async () => {
  const { dir, git, commit } = fixture();
  const previousPath = "old [file].ts";
  const path = "new [file].ts";
  const before = "one\ntwo\nthree\nfour\nfive\n";
  const after = "one\ntwo\nreplacement\nfour\nfive\n";
  writeFileSync(join(dir, previousPath), before);
  const base = commit("old");
  git("mv", "--", previousPath, path);
  writeFileSync(join(dir, path), after);
  const head = commit("renamed");

  const port = gitHunks(dir);
  expect(await port.diffHunks(base, head, { previousPath, path, added: 1, removed: 1, binary: false })).toEqual([
    { base: { start: 3, count: 1 }, head: { start: 3, count: 1 } },
  ]);
  expect(await port.readFile(base, previousPath)).toBe(before);
  expect(await port.readFile(head, path)).toBe(after);
  expect(await port.readFile(head, previousPath)).toBeNull();
});

test("an exact file receives only its own hunk when it becomes a directory or the reverse", async () => {
  const { dir, commit } = fixture();
  const path = "unit.ts";
  const nested = path + "/nested.ts";
  writeFileSync(join(dir, path), "export const flat = 1;\n");
  const flat = commit("flat");
  rmSync(join(dir, path));
  mkdirSync(join(dir, path));
  writeFileSync(join(dir, nested), "export class Nested {}\n");
  const tree = commit("nested");

  const port = gitHunks(dir);
  const deletion = { path, added: 0, removed: 1, binary: false };
  const addition = { path, added: 1, removed: 0, binary: false };
  expect(await port.diffHunks(flat, tree, deletion)).toEqual([
    { base: { start: 1, count: 1 }, head: { start: 0, count: 0 } },
  ]);
  expect(await port.diffHunks(tree, flat, addition)).toEqual([
    { base: { start: 0, count: 0 }, head: { start: 1, count: 1 } },
  ]);
});

test("the committed text reader uses the evaluated head even when the working tree differs", async () => {
  const { dir, commit } = fixture();
  const path = "guide.md";
  const text = "## From the evaluated commit\n";
  writeFileSync(join(dir, path), text);
  const head = commit("guide");
  writeFileSync(join(dir, path), "## Different working tree text\n");

  const adapter = committedTextFiles(gitHunks(dir), head);
  const fake = memoryFiles({ [path]: text });
  for (const files of [adapter, fake]) {
    expect(await files.readText(path)).toBe(text);
    expect(await files.readText("missing.md")).toMatchObject({ code: "file.missing" });
  }
});
