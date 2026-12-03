import { expect, setDefaultTimeout, test } from "bun:test";
import { measurePersistedFormats, renderPersistedFormats } from "../src/persisted-formats.ts";
import type { FileChange } from "../src/footprint.ts";

setDefaultTimeout(0);

test("reports exact path hunks and same-side decoder candidates for changed types", async () => {
  const paths = ["schemas/record.schema.json", "db/migrations/001.sql", "src/store.ts", "src/plain.ts", "src/store.test.ts"];
  const changes: FileChange[] = paths.map((path) => ({ path, added: 1, removed: 1, binary: false }));
  const blobs = new Map([
    ["base:src/store.ts", "export interface Durable { old: string }\n"],
    ["head:src/store.ts", "export interface Durable { next: string }\n"],
    ["base:src/plain.ts", "export interface Control { old: string }\n"],
    ["head:src/plain.ts", "export interface Control { next: string }\n"],
    ["base:src/codec.ts", "export const read = () => decode<Durable>();\n"],
    ["head:src/codec.ts", "export const read = () => decode<Durable>();\n"],
    ["head:src/plain.test.ts", "decode<Control>();\n"],
  ]);
  const hunk = { base: { start: 1, count: 1 }, head: { start: 1, count: 1 } };
  const git = {
    async diffHunks() { return [hunk]; },
    async readFile(commit: string, path: string) { return blobs.get(commit + ":" + path) ?? null; },
    async targetCandidatePaths(commit: string, names: readonly string[]) {
      return [...blobs].filter(([key, text]) => key.startsWith(commit + ":") && names.some((name) => text.includes(name)))
        .map(([key]) => key.slice(commit.length + 1));
    },
    async readTargetText(commit: string, path: string) { return blobs.get(commit + ":" + path) ?? { binary: true } as const; },
  };
  const graft = {
    async outline(text: string) {
      return [{ symbol: text.includes("Durable") ? "Durable" : "Control", start: 1, end: 1, kind: "interface" }];
    },
  };
  const report = await measurePersistedFormats(changes, { base: "base", head: "head" }, git, graft, new Set());
  expect(report?.limitations).toEqual([]);
  expect(report?.hunks).toEqual([
    { path: "schemas/record.schema.json", ...hunk, pathEvidence: ["schemas/record.schema.json"], types: [] },
    { path: "db/migrations/001.sql", ...hunk, pathEvidence: ["db/migrations/001.sql"], types: [] },
    { path: "src/store.ts", ...hunk, pathEvidence: [], types: [
      { name: "Durable", kind: "interface", side: "base", decoderMentions: [{ file: "src/codec.ts", line: 1 }] },
      { name: "Durable", kind: "interface", side: "head", decoderMentions: [{ file: "src/codec.ts", line: 1 }] },
    ] },
  ]);
  const markdown = renderPersistedFormats(report);
  expect(markdown).toContain("Schema or migration path");
  expect(markdown).toContain("Decoder or recovery name match");
  expect(markdown).not.toContain("Control");
});
