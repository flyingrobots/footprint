import { expect, setDefaultTimeout, test } from "bun:test";
import { measureCredentialEvidence, renderCredentialEvidence } from "../src/credential-evidence.ts";
import type { FileChange } from "../src/footprint.ts";
import type { HunkGitPort } from "../src/ports/git.ts";
import type { CredentialDetector } from "../src/ports/credentials.ts";
import { credentialBoundary } from "../src/adapters/credentials.ts";

setDefaultTimeout(0);

// An inert stand-in exercises the consumer contract without a private value or a copy of the
// shared package’s detector data.
const fixture = "synthetic-match-120";
const detect: CredentialDetector = {
  inPath: (text) => text.includes(fixture),
  onAddedLine: (text) => text.includes(fixture) ? ["fixture.detector"] : [],
  onHistoricalConfig: () => false,
};
const range = { base: "base", head: "head" };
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
  const evidence = await measureCredentialEvidence(git, range, [
    change(path, { previousPath: "old.txt" }),
    change("binary.dat", { binary: true, added: 0, removed: 0 }),
    change("removed.txt", { added: 0, removed: 3 }),
  ], new Set(), detect);
  expect(evidence).toEqual({
    ...range,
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
  const evidence = await measureCredentialEvidence(git, range, [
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
    const evidence = await measureCredentialEvidence(git, range, [change("added.txt")],
      new Set(), { ...detect, onAddedLine: (line) => line === fixture ? ["fixture.detector"] : [] });
    expect(evidence.findings).toEqual([{ path: "added.txt", line: 2, detector: "fixture.detector" }]);
  }
});

test("an unpinned range or oversized committed file remains explicitly unavailable", async () => {
  const git: HunkGitPort = {
    async diffHunks() { throw new Error("unavailable file must not reach Git's diff"); },
    async readFile() { return { code: "git.hunk_content_too_large", reason: "raw reader diagnostic" }; },
  };
  const changes = [change("unmeasured.txt")];
  const unpinned = await measureCredentialEvidence(git, { code: "git.hunk_range_unavailable", reason: "unresolved" }, changes, new Set(), detect);
  expect(unpinned).toMatchObject({ base: null, head: null, scannedLines: 0, findings: [],
    unavailable: [{ path: "unmeasured.txt", reason: "unpinned_range" }] });
  const oversized = await measureCredentialEvidence(git, range, changes, new Set(), detect);
  expect(oversized).toMatchObject({ ...range, scannedLines: 0, findings: [],
    unavailable: [{ path: "unmeasured.txt", reason: "oversized_text" }] });
});

test("only previously measured added values are withheld, even with several detectors on a line", () => {
  const boundary = credentialBoundary();
  const prior = "gho_" + "p".repeat(36);
  const material = "z".repeat(24);
  expect(boundary.redactText(prior)).toBe(prior);
  for (let seed = 0; seed < 64; seed++) {
    const suffix = seed.toString(36).padStart(4, "0") + "q".repeat(32);
    const sample = "ghp_" + suffix;
    const text = `fixture-${seed} ${sample} Bearer ${material}`;
    expect(boundary.detector.onAddedLine(text)).toEqual(["github.token", "http.bearer_token"]);
    expect(boundary.redactText(text)).toBe(`fixture-${seed} credential-withheld credential-withheld`);
    expect(boundary.redactText(`isolated ${material} ${prior}`)).toBe(`isolated credential-withheld ${prior}`);
  }
});


test("distinct redaction labels remain separate next to literal digits", () => {
  const boundary = credentialBoundary();
  const values = Array.from({ length: 11 }, (_, index) => ["gh", "p", "_", String(index).padStart(36, "a")].join(""));
  for (const value of values) boundary.detector.onAddedLine(value);
  const adjacent = values[0]! + "1";
  const another = values[10]!;
  const redact = boundary.distinctRedactor(JSON.stringify([adjacent, another]));
  const all = boundary.distinctRedactor(JSON.stringify([adjacent, ...values]));
  expect(redact(adjacent) === redact(another)).toBe(false);
  expect(all(adjacent) === all(another)).toBe(false);
});


test("CI labels remain distinct after all captured values mask the final report", () => {
  const boundary = credentialBoundary();
  const secret = ["gh", "p", "_", "e".repeat(36)].join("");
  boundary.detector.onAddedLine(secret);
  boundary.detector.onAddedLine("Bearer credential-withheld-1-end");
  const redact = boundary.distinctRedactor(JSON.stringify({ name: secret }));
  const label = redact(secret);
  expect(label === secret).toBe(false);
  expect(boundary.redactText(label) === label).toBe(true);
});


test("a fully measured clean credential scan has no Markdown section", () => {
  expect(renderCredentialEvidence({ base: null, head: null, findings: [], scannedLines: 10, binaryFiles: 0, unavailable: [] })).toBe("");
});
