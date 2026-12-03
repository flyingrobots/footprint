import { expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { matchMovedBlocks, type ChangedBlock } from "../src/moved-blocks.ts";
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
  return {
    added: patch.split("\n").filter((line) => line.startsWith("\u001b[36m+")).length,
    removed: patch.split("\n").filter((line) => line.startsWith("\u001b[35m-")).length,
  };
}

function measured(removed: readonly ChangedBlock[], added: readonly ChangedBlock[]) {
  const files = matchMovedBlocks(removed, added);
  return {
    files,
    added: files.reduce((total, file) => total + file.added, 0),
    removed: files.reduce((total, file) => total + file.removed, 0),
  };
}

test("matches Git block counts and names a cross-file source", () => {
  const count = measured([{ path: "old.ts", lines: moved }], [{ path: "new.ts", lines: moved }]);
  const reference = oracle(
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
  const reference = oracle({ "old.ts": oldGuard + moved.join("") + fixed }, { "old.ts": oldGuard + fixed + moved.join("") });
  expect(reference).toEqual({ added: 2, removed: 2 });
  expect(count).toEqual({ ...reference, files: [{ path: "old.ts", added: 2, removed: 2, sources: ["old.ts"] }] });
});

test("ignores isolated boilerplate and reindented text", () => {
  const removed = ["}\n", ...moved];
  const added = ["}\n", ...moved.map((line) => "  " + line)];
  const count = measured([{ path: "old.ts", lines: removed }], [{ path: "new.ts", lines: added }]);
  const reference = oracle(
    { "old.ts": oldGuard + removed.join(""), "new.ts": newGuard },
    { "old.ts": oldGuard, "new.ts": newGuard + added.join("") },
  );
  expect(reference).toEqual({ added: 0, removed: 0 });
  expect(count).toEqual({ ...reference, files: [] });
});

test("counts duplicate destinations with one observed removal", () => {
  const count = measured([{ path: "old.ts", lines: moved }], [{ path: "new.ts", lines: moved }, { path: "copy.ts", lines: moved }]);
  const reference = oracle(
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
