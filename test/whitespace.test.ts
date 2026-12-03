import { expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { COMPOSITION_SCHEMA } from "../src/adapters/output.ts";
import { ISOLATED_GIT_ENV } from "./history.ts";
import { compareWhitespace } from "../src/whitespace.ts";

setDefaultTimeout(0);

test("subtracts filtered numstat for mixed, whitespace-only and unchanged counts", () => {
  const original = [
    { path: "mixed.ts", added: 4, removed: 2, binary: false },
    { path: "whitespace.ts", added: 2, removed: 2, binary: false },
    { path: "no-whitespace.md", added: 1, removed: 0, binary: false },
    { path: "binary.png", added: 0, removed: 0, binary: true },
  ];
  const normalized = [
    { path: "mixed.ts", added: 2, removed: 0, binary: false },
    { path: "no-whitespace.md", added: 1, removed: 0, binary: false },
    { path: "binary.png", added: 0, removed: 0, binary: true },
  ];
  expect(compareWhitespace(original, normalized)).toMatchObject({
    status: "available", added: 4, removed: 4,
    files: [
      { path: "mixed.ts", status: "measured", added: 2, removed: 2 },
      { path: "whitespace.ts", status: "measured", added: 2, removed: 2 },
      { path: "no-whitespace.md", status: "measured", added: 0, removed: 0 },
      { path: "binary.png", status: "not_applicable" },
    ],
  });
});

test("keeps a negative difference and changed rename pairing unavailable", () => {
  const original = [
    { path: "mixed.ts", added: 1, removed: 1, binary: false },
    { path: "new.ts", previousPath: "old.ts", added: 1, removed: 0, binary: false },
  ];
  const filtered = [
    { path: "mixed.ts", added: 2, removed: 0, binary: false },
    { path: "new.ts", previousPath: "different.ts", added: 0, removed: 0, binary: false },
  ];
  expect(compareWhitespace(original, filtered)).toMatchObject({
    status: "unavailable", added: 0, removed: 0,
    files: [
      { path: "mixed.ts", status: "unavailable", reason: "increased_count" },
      { path: "new.ts", status: "unavailable", reason: "identity_changed" },
    ],
  });
});

test("the CLI holds raw counts while comparing CRLF, blank lines, mixed edits and binaries", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-whitespace-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: ISOLATED_GIT_ENV, encoding: "utf8" });
  const file = (name: string, text: string) => writeFileSync(join(dir, name), text);
  const commit = (message: string) => {
    git("add", ".");
    git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message);
  };
  git("init", "-q");
  file("crlf.ts", "a\r\nb\r\n");
  file("blank.ts", "one\ntwo\n");
  file("mixed.ts", "let x = 1;\n");
  file("binary.ts", "\0one\n");
  commit("base");
  file("crlf.ts", "a\nb\n");
  file("blank.ts", "one\n\ntwo\n");
  file("mixed.ts", "  let x = 1;\nlet y = 2;\n");
  file("binary.ts", "\0two\n");
  commit("head");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const gitPath = Bun.which("git");
  if (gitPath === null) throw Error("Git fixture needs git");
  symlinkSync(gitPath, join(bin, "git"));
  const invoke = (...flags: string[]) => execFileSync(process.execPath, [
    join(import.meta.dir, "../src/cli.ts"), "HEAD^..HEAD", "--no-fetch", ...flags,
  ], { cwd: dir, env: { ...ISOLATED_GIT_ENV, PATH: bin, FOOTPRINT_GRAFT: "/missing-graft" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const lines = invoke().trim().split("\n").map((line) => JSON.parse(line));
  const result = lines.find((line) => line.event === "result" && line._schema.id === "footprint.composition");
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  expect(ajv.validate(COMPOSITION_SCHEMA, result)).toBe(true);
  expect(result.composition).toMatchObject({
    files: 4, added: 5, removed: 3,
    byCategory: [{ category: "source", files: 4, added: 5, removed: 3 }],
  });
  expect(result.whitespace).toMatchObject({
    status: "available", added: 4, removed: 3,
    files: [
      { path: "binary.ts", status: "not_applicable" },
      { path: "blank.ts", status: "measured", added: 1, removed: 0 },
      { path: "crlf.ts", status: "measured", added: 2, removed: 2 },
      { path: "mixed.ts", status: "measured", added: 1, removed: 1 },
    ],
  });
  expect(invoke("--human")).toContain("| source | 4 | +5/-3 | 100% | +4/-3 |");
});
