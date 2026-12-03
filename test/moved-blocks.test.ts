import { expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { gitHunks } from "../src/adapters/git/hunks.ts";
import { COMPOSITION_SCHEMA } from "../src/adapters/output.ts";
import { collectMovedBlocks, matchMovedBlocks, type ChangedBlock } from "../src/moved-blocks.ts";
import { ISOLATED_GIT_ENV } from "./history.ts";

setDefaultTimeout(0);

const oldGuard = "Retained source heading for the fixture.\n";
const newGuard = "Retained destination heading for the fixture.\n";
const moved = ["export const firstMovedSetting = true;\n", "export const secondMovedSetting = false;\n"];

function oracle(before: Readonly<Record<string, string>>, after: Readonly<Record<string, string>>) {
  const dir = mkdtempSync(join(tmpdir(), "footprint-moved-blocks-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: ISOLATED_GIT_ENV, encoding: "utf8" });
  git("init", "-q");
  for (const [file, content] of Object.entries(before)) writeFileSync(join(dir, file), content);
  git("add", ".");
  git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "base");
  for (const [file, content] of Object.entries(after)) writeFileSync(join(dir, file), content);
  const patch = git(
    "-c", "color.diff.oldMoved=magenta", "-c", "color.diff.newMoved=cyan",
    "diff", "-U0", "--no-renames", "--color=always", "--color-moved=blocks", "--color-moved-ws=no",
  );
  return { dir, git, counts: {
    added: patch.split("\n").filter((line) => line.startsWith("\u001b[36m+")).length,
    removed: patch.split("\n").filter((line) => line.startsWith("\u001b[35m-")).length,
  } };
}

function measured(removed: readonly ChangedBlock[], added: readonly ChangedBlock[]) {
  const files = matchMovedBlocks(removed, added);
  if ("code" in files) throw Error(files.reason);
  return {
    files,
    added: files.reduce((total, file) => total + file.added, 0),
    removed: files.reduce((total, file) => total + file.removed, 0),
  };
}

test("matches Git block counts and names a cross-file source", () => {
  const count = measured([{ path: "old.ts", lines: moved }], [{ path: "new.ts", lines: moved }]);
  const { counts: reference } = oracle(
    { "old.ts": oldGuard + moved.join(""), "new.ts": newGuard },
    { "old.ts": oldGuard, "new.ts": newGuard + moved.join("") },
  );
  expect(reference).toEqual({ added: 2, removed: 2 });
  expect(count).toEqual({ ...reference, files: [
    { path: "new.ts", added: 2, removed: 0, sources: ["old.ts"] },
    { path: "old.ts", added: 0, removed: 2, sources: [] },
  ] });
});

test("counts both sides of an in-file move once", () => {
  const fixed = ["unchanged first anchor in the middle\n", "unchanged second anchor in the middle\n", "unchanged third anchor in the middle\n"].join("");
  const count = measured([{ path: "old.ts", lines: moved }], [{ path: "old.ts", lines: moved }]);
  const { counts: reference } = oracle({ "old.ts": oldGuard + moved.join("") + fixed }, { "old.ts": oldGuard + fixed + moved.join("") });
  expect(reference).toEqual({ added: 2, removed: 2 });
  expect(count).toEqual({ ...reference, files: [{ path: "old.ts", added: 2, removed: 2, sources: ["old.ts"] }] });
});

test("ignores isolated boilerplate and reindented text", () => {
  const removed = ["}\n", ...moved];
  const added = ["}\n", ...moved.map((line) => "  " + line)];
  const count = measured([{ path: "old.ts", lines: removed }], [{ path: "new.ts", lines: added }]);
  const { counts: reference } = oracle(
    { "old.ts": oldGuard + removed.join(""), "new.ts": newGuard },
    { "old.ts": oldGuard, "new.ts": newGuard + added.join("") },
  );
  expect(reference).toEqual({ added: 0, removed: 0 });
  expect(count).toEqual({ ...reference, files: [] });
});

test("counts duplicate destinations with one observed removal", () => {
  const count = measured([{ path: "old.ts", lines: moved }], [{ path: "new.ts", lines: moved }, { path: "copy.ts", lines: moved }]);
  const { counts: reference } = oracle(
    { "old.ts": oldGuard + moved.join(""), "new.ts": newGuard, "copy.ts": newGuard },
    { "old.ts": oldGuard, "new.ts": newGuard + moved.join(""), "copy.ts": newGuard + moved.join("") },
  );
  expect(reference).toEqual({ added: 4, removed: 2 });
  expect(count).toEqual({ ...reference, files: [
    { path: "copy.ts", added: 2, removed: 0, sources: ["old.ts"] },
    { path: "new.ts", added: 2, removed: 0, sources: ["old.ts"] },
    { path: "old.ts", added: 0, removed: 2, sources: [] },
  ] });
});

test("agrees with Git for deterministic cross-file shuffles", () => {
  const lines = Array.from({ length: 8 }, (_, index) => "uniqueMovedLine" + index + "HasSufficientAlphanumericText\n");
  for (let seed = 1; seed < 9; seed += 1) {
    const order = [...lines];
    let state = seed;
    for (let index = order.length - 1; index > 0; index -= 1) {
      state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
      const swap = state % (index + 1);
      [order[index], order[swap]] = [order[swap]!, order[index]!];
    }
    const added = [{ path: "first.ts", lines: order.slice(0, 3) }, { path: "second.ts", lines: order.slice(3) }];
    const { counts: reference } = oracle(
      { "old.ts": oldGuard + lines.join(""), "first.ts": newGuard, "second.ts": newGuard },
      { "old.ts": oldGuard, "first.ts": newGuard + added[0]!.lines.join(""), "second.ts": newGuard + added[1]!.lines.join("") },
    );
    const actual = measured([{ path: "old.ts", lines }], added);
    expect({ added: actual.added, removed: actual.removed }).toEqual(reference);
  }
});

test("the CLI retains numstat totals and records the source paths and matched subset", () => {
  const { dir, git, counts } = oracle(
    { "old.ts": oldGuard + moved.join(""), "new.ts": newGuard },
    { "old.ts": oldGuard, "new.ts": newGuard + moved.join("") + "Unmatched addition.\n" },
  );
  git("add", ".");
  git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "head");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const gitPath = Bun.which("git");
  if (gitPath === null) throw Error("Git fixture needs git");
  symlinkSync(gitPath, join(bin, "git"));
  const invoke = (...flags: string[]) => execFileSync(process.execPath, [
    join(import.meta.dir, "../src/cli.ts"), "HEAD^..HEAD", "--no-fetch", ...flags,
  ], { cwd: dir, env: { ...ISOLATED_GIT_ENV, PATH: bin, FOOTPRINT_GRAFT: "/missing-graft" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const records = invoke().trim().split("\n").map((line) => JSON.parse(line));
  const result = records.find((record) => record.event === "result" && record._schema.id === "footprint.composition");
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  expect(ajv.validate(COMPOSITION_SCHEMA, result)).toBe(true);
  expect(result.composition).toMatchObject({ added: 3, removed: 2 });
  expect(result.moved_blocks).toMatchObject({
    status: "available", ...counts,
    files: [{ path: "new.ts", added: 2, removed: 0, sources: ["old.ts"] }, { path: "old.ts", added: 0, removed: 2 }],
  });
  expect(invoke("--human")).toContain("2 of 3 added lines match moved blocks from `old.ts`.");
});

test("counts matching removals across multiple possible source files", () => {
  const partial = moved.slice(0, 1);
  const removed = [{ path: "old.ts", lines: moved }, { path: "other.ts", lines: partial }];
  const added = [{ path: "new.ts", lines: moved }];
  const { counts: reference } = oracle(
    { "old.ts": oldGuard + moved.join(""), "other.ts": oldGuard + partial.join(""), "new.ts": newGuard },
    { "old.ts": oldGuard, "other.ts": oldGuard, "new.ts": newGuard + moved.join("") },
  );
  const actual = measured(removed, added);
  expect({ added: actual.added, removed: actual.removed }).toEqual(reference);
  expect(actual.files[0]?.sources).toEqual(["old.ts", "other.ts"]);
});

test("agrees with Git when short lines can join two competing blocks", () => {
  const blocks = (paths: Readonly<Record<string, readonly string[]>>) =>
    Object.entries(paths).map(([path, lines]) => ({ path, lines: lines.map((line) => line + "\n") }));
  const removed = blocks({
    "source1.ts": ["{", "shortBBB", "shortAAA", "shortCCC", "longAAAAEnoughForSingleLine", "shortBBB", "longCCCCEnoughForSingleLine", "}"],
    "source2.ts": ["}", "longAAAAEnoughForSingleLine", "shortCCC", "}", "}"],
  });
  const added = blocks({
    "destination1.ts": ["shortCCC", "longCCCCEnoughForSingleLine", "}", "longAAAAEnoughForSingleLine"],
    "destination2.ts": ["longBBBBEnoughForSingleLine", "{", "shortAAA", "{", "shortBBB", "longCCCCEnoughForSingleLine", "{"],
  });
  const before = Object.fromEntries([...added.map(({ path }) => [path, newGuard]), ...removed.map(({ path, lines }) => [path, oldGuard + lines.join("")])]);
  const after = Object.fromEntries([...removed.map(({ path }) => [path, oldGuard]), ...added.map(({ path, lines }) => [path, newGuard + lines.join("")])]);
  const { counts: reference } = oracle(before, after);
  const actual = measured(removed, added);
  expect(reference).toEqual({ added: 5, removed: 5 });
  expect({ added: actual.added, removed: actual.removed }).toEqual(reference);
});

test("refuses an oversized blob before Git emits its patch", async () => {
  const change = { path: "big.txt", added: 1, removed: 1, binary: false };
  const calls: string[] = [];
  const git = {
    async diffHunks() {
      calls.push("patch");
      return { code: "unexpected.patch", reason: "The large patch should stay unread." };
    },
    async readComparableFile(commit: string, _path: string, limit?: number) {
      calls.push(commit + ":" + limit);
      return { code: "git.hunk_content_too_large", reason: "The limit rejected the blob." };
    },
  };
  const evidence = await collectMovedBlocks([change], { base: "base", head: "head" }, git, new Set());
  expect(calls).toEqual(["base:524288"]);
  expect(evidence).toMatchObject({ status: "unavailable", unmeasured: ["big.txt"] });
});

test("Git normalizes a missing final LF but keeps carriage returns", async () => {
  const text = "long enough for Git to count as a moved block";
  for (const [ending, expected] of [["", 1], ["\r\n", 0]] as const) {
    const { dir, git, counts } = oracle(
      { "old.ts": oldGuard + text + ending, "new.ts": newGuard },
      { "old.ts": oldGuard, "new.ts": newGuard + text + "\n" },
    );
    const base = git("rev-parse", "HEAD").trim();
    git("add", ".");
    git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "head");
    const head = git("rev-parse", "HEAD").trim();
    const changes = [
      { path: "new.ts", added: 1, removed: 0, binary: false },
      { path: "old.ts", added: 0, removed: 1, binary: false },
    ];
    const actual = await collectMovedBlocks(changes, { base, head }, gitHunks(dir), new Set());
    expect(counts).toEqual({ added: expected, removed: expected });
    expect(actual).toMatchObject({ status: "available", ...counts });
  }
});
