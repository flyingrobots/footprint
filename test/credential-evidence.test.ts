import { expect, setDefaultTimeout, test } from "bun:test";
import { measureCredentialEvidence, renderCredentialEvidence } from "../src/credential-evidence.ts";
import type { FileChange } from "../src/footprint.ts";
import type { HunkGitPort } from "../src/ports/git.ts";

setDefaultTimeout(0);

// An inert stand-in exercises the consumer contract without a private value or a copy of the
// shared package’s detector data.
const fixture = "synthetic-match-120";
const detect = (text: string) => text.includes(fixture) ? "fixture.detector" : null;
const change = (path: string, fields: Partial<FileChange> = {}): FileChange =>
  ({ path, binary: false, added: 1, removed: 1, ...fields });

test("measures added head lines, uses rename destinations, and withholds values", async () => {
  const path = "renamed.txt";
  const git: HunkGitPort = {
    async diffHunks(base, head, file) {
      expect([base, head]).toEqual(["base", "head"]);
      expect(file.previousPath).toBe("old.txt");
      return [{ base: { start: 2, count: 1 }, head: { start: 2, count: 1 } }];
    },
    async readFile(commit, file) {
      expect([commit, file]).toEqual(["head", path]);
      // The same matching text in unchanged context must not produce a second finding.
      return [fixture, fixture, "tail", ""].join("\n");
    },
  };
  const evidence = await measureCredentialEvidence(git, "base", "head", [
    change(path, { previousPath: "old.txt" }),
    change("binary.dat", { binary: true, added: 0, removed: 0 }),
    change("removed.txt", { added: 0, removed: 3 }),
  ], new Set(), detect);
  expect(evidence).toEqual({
    findings: [{ path, line: 2, detector: "fixture.detector" }],
    scannedLines: 1,
    binaryFiles: 1,
    unavailable: [],
  });
  expect(JSON.stringify(evidence)).not.toContain(fixture);
  expect(renderCredentialEvidence(evidence)).toContain(path + ":2");
  expect(renderCredentialEvidence(evidence)).not.toContain(fixture);
});

test("incomplete spans retain their scope and never repeat a matching path or raw read error", async () => {
  const path = fixture + ".txt";
  const git: HunkGitPort = {
    async diffHunks() {
      return [{ base: { start: 1, count: 0 }, head: { start: 1, count: 1 } }];
    },
    async readFile(_, name) {
      return name === path ? { code: "git.fixture", reason: fixture } : "ordinary\n";
    },
  };
  const evidence = await measureCredentialEvidence(git, "base", "head", [
    change(path), change("counts-disagree.txt", { added: 2 }), change("measured.txt"),
  ], new Set(), detect);
  expect(evidence.unavailable).toEqual([
    { path: null, reason: "unavailable_text" },
    { path: "counts-disagree.txt", reason: "incomplete_hunks" },
  ]);
  expect(evidence.scannedLines).toBe(1);
  const markdown = renderCredentialEvidence(evidence);
  expect(markdown).toContain("No supported detector matched");
  expect(markdown).toContain("2 paths");
  expect(markdown).not.toContain(fixture);
});

test("passes the same text for LF and CRLF without changing head line numbers", async () => {
  for (const separator of ["\n", "\r\n"]) {
    const git: HunkGitPort = {
      async diffHunks() {
        return [{ base: { start: 1, count: 0 }, head: { start: 2, count: 1 } }];
      },
      async readFile() {
        return ["ordinary", fixture, ""].join(separator);
      },
    };
    const evidence = await measureCredentialEvidence(git, "base", "head", [change("added.txt")],
      new Set(), (line) => line === fixture ? "fixture.detector" : null);
    expect(evidence.findings).toEqual([{ path: "added.txt", line: 2, detector: "fixture.detector" }]);
  }
});
