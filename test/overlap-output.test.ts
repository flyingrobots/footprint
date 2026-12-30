import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli } from "../src/adapters/output.ts";
import { computeOverlap, type PullRequest } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";

setDefaultTimeout(0);

const scratch = mkdtempSync(join(tmpdir(), "footprint-overlap-output-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
const sample = "ghp_" + "q".repeat(36);
const replacement = "credential-withheld";
const limit = 40960;

async function report(files: string[], peers: PullRequest[], budget: number) {
  const overlap = computeOverlap(files, peers);
  // Reserve two newlines between sections and the writer's final newline.
  const opening = "x".repeat(limit - budget - 3);
  let stdout = "";
  const status = await runCli(["base..head", "--human"], {
    async footprint({ out }) {
      out.result({
        kind: "overlap", range: "base..head", overlap, maxChars: limit, cochangeMarkdown: "",
        finalComposition: { opening, evidence: "", changedFiles: "" },
        merged: { status: "complete", targetRef: "main", mergeBase: "a".repeat(40), targetCommit: "b".repeat(40),
          targetBranch: null, repository: null, pullRequests: [] },
        renderMarkdown: (room, measure) => renderOverlap(overlap, room,
          undefined, undefined, undefined, undefined, undefined, undefined, undefined, measure),
      });
    },
    async board() { throw new Error("Unexpected board command"); },
    async comment() { throw new Error("Unexpected comment command"); },
  }, {
    cwd: scratch, env: { XDG_STATE_HOME: scratch }, history: null,
    stdout: { write: line => { stdout += line; } },
    inputs: () => [], resolved: async () => ({ command: "footprint" }),
    async prepareCredentials(_args, _cwd, detector) {
      expect(detector.onAddedLine(sample)).toEqual(["github.token"]);
    },
  });
  expect(status).toBe(0);
  expect(stdout.startsWith(opening + "\n\n")).toBe(true);
  expect(stdout).not.toContain(sample);
  expect(stdout.length).toBeLessThanOrEqual(limit);
  return stdout.slice(opening.length + 2);
}

test("the final report spends space released by whole-title redaction on another comparison (#301)", async () => {
  const files = ["src/Writer.ts"];
  const peers = Array.from({ length: 50 }, (_, i) => ({
    number: i + 1, title: i < 3 ? sample : `Merge train number ${i + 1}`, files, isDraft: false,
  }));
  const rows = peers.map(({ number, title }) =>
    `- **#${number}** ${title === sample ? replacement : title} — \`src/Writer.ts\` · Text merge unavailable. Symbol overlap undetermined.`);
  const size = (n: number) => ["## Intersecting work", rows.slice(0, n).join("\n"),
    `${50 - n} more pull requests omitted (${50 - n} with shared source files).`].join("\n\n").length;
  expect(size(37)).toBe(3947);
  expect(size(38)).toBeGreaterThan(4000);
  const md = await report(files, peers, 4000);
  expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
  expect(md).toContain(rows.slice(0, 37).join("\n"));
  expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
});

test("raw row lengths cannot exclude a prefix of redacted titles (#301)", async () => {
  const files = ["src/Writer.ts"];
  const peers = Array.from({ length: 50 }, (_, i) => ({ number: i + 1, title: sample, files, isDraft: false }));
  const md = await report(files, peers, 4000);
  expect(md.match(/^- \*\*#/gm)).toHaveLength(38);
  expect(md).toContain("12 more pull requests omitted (12 with shared source files).");
});

test("expansion measures whole redacted paths (#301)", async () => {
  const files = Array.from({ length: 18 }, (_, i) => `src/${sample}-${i}.ts`);
  const md = await report(files, [{ number: 1, title: "fixture", files, isDraft: false }], 1300);
  const row = md.split("\n").find(line => line.startsWith("- **#1**"));
  for (const file of files) expect(row).toContain(file.replace(sample, replacement));
});
