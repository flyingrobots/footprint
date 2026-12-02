// The graft adapter and the fake that stands in for it (flyingrobots/footprint#106). One contract,
// run against both, so the fake cannot drift from what graft answers; then the adapter's decoding,
// over answers captured from the real command and over answers graft's contract does not allow.
//
// Real graft is optional. When it does not resolve, its cases are skipped by name; with
// FOOTPRINT_REQUIRE_GRAFT=1, as CI sets, they run and a missing graft fails them loudly, as
// test/require-graft.test.ts does.
//
// Captured answers:
//   test/fixtures/graft.struct_review.initializer_only.json, graft.struct_exports.*.json: see
//     test/footprint.test.ts and test/exports.test.ts.
//   test/fixtures/graft.read_outline.render.json: `graft read outline render.ts --json` (graft
//     0.14.0) on src/render.ts at the history fixture's `signature` tag, with `path` cut from the
//     temporary directory's absolute path to `render.ts`.
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import {
  decodeStructuralReview,
  graftCli,
  parseExportSurface,
  parseExportSurfaceText,
  parseOutline,
  resolveGraft,
} from "../src/adapters/graft.ts";
import { GRAFT_EXPORTS_CONTRACT, type Exports } from "../src/exports.ts";
import type { StructuralFile, StructuralReview } from "../src/graft.ts";
import type { GraftPort } from "../src/ports/index.ts";
import type { Span } from "../src/symbols.ts";
import { memoryGraft } from "./fakes/graft.ts";
import { HISTORY_BUNDLE, ISOLATED_GIT_ENV } from "./history.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const fixture = (name: string) => readFileSync(join(ROOT, "test/fixtures", name), "utf8");
const REQUIRE_GRAFT = process.env.FOOTPRINT_REQUIRE_GRAFT === "1";

/**
 * A private clone of the history fixture (test/history.ts). graft writes its lazy index into the
 * repository it reads as git commits, so the clone carries its own identity rather than relying
 * on the environment's (see test/require-graft.test.ts).
 */
const CLONE = join(mkdtempSync(join(tmpdir(), "footprint-graft-adapter-")), "repo");
execFileSync("git", ["clone", "-q", HISTORY_BUNDLE, CLONE], { env: ISOLATED_GIT_ENV, stdio: ["ignore", "ignore", "pipe"] });
const git = (...args: string[]) => execFileSync("git", ["-C", CLONE, ...args], { env: ISOLATED_GIT_ENV, encoding: "utf8" }).trim();
git("config", "user.name", "footprint-test");
git("config", "user.email", "footprint-test@example.invalid");
const BASE = git("rev-parse", "signature~1");
const HEAD = git("rev-parse", "signature");
const MISSING = "0000000000000000000000000000000000000001";
const RENDER = git("show", "signature:src/render.ts") + "\n";

// The history fixture's signature range, as graft 0.14.0 reads it (oracle: the real command,
// `graft struct review --base signature~1 --head signature --json` and `graft struct exports`, on
// the clone; captured once, then held to both ports below).
const REVIEW_FILES: StructuralFile[] = [
  { path: "lib/report.ts", category: "formatting" },
  { path: "src/cli.ts", category: "formatting" },
  { path: "src/render.ts", category: "structural", added: 0, removed: 0, changed: 1 },
];
const RENDER_CHANGE = { symbol: "render", file: "src/render.ts", kind: "function", signature: "render(title: string, level = 1): string", previousSignature: "render(title: string): string" };
const RENDER_SPANS: readonly Span[] = [{ symbol: "render", kind: "function", start: 2, end: 4 }];
const NOT_RUN = { available: false, reason: { code: "scan.not_run", detail: "the export surface was parsed without a call-site scan, so no tree was read; this is not an empty call-site list" } } as const;

// Real graft's struct review of the signature range, captured with its run receipt (timing and ids)
// removed. The fake serves this answer decoded by the adapter's own decoder, so both ports must
// return exactly the same review, every field of every breaking change included.
const CAPTURED_REVIEW = decodeStructuralReview(readFileSync(join(import.meta.dir, "fixtures/graft.struct_review.history_signature.json"), "utf8"), "the captured review");
if ("code" in CAPTURED_REVIEW) throw new Error(`the captured review does not decode: ${CAPTURED_REVIEW.reason}`);
const FAKE_REVIEW: StructuralReview = CAPTURED_REVIEW;
const FAKE_EXPORTS: Exports = {
  available: true,
  surface: { base: BASE, head: HEAD, added: [], removed: [], signatureChanged: [RENDER_CHANGE], semverImpact: "minor", callSiteScan: NOT_RUN },
};

const LOCATION = await resolveGraft();
const real = LOCATION === null ? null : graftCli(LOCATION, CLONE);
const fake = memoryGraft({
  location: "memory:graft",
  reviews: { [`${BASE}..${HEAD}`]: FAKE_REVIEW },
  exports: { [`${BASE}..${HEAD}`]: FAKE_EXPORTS },
  outlines: { "src/render.ts": { [RENDER]: RENDER_SPANS } },
});
afterAll(() => { real?.dispose(); });

const ports: Array<[string, GraftPort | null, string | null]> = [
  ["the in-memory fake", fake, "memory:graft"],
  ["real graft", real, LOCATION],
];

for (const [name, port, location] of ports) {
  const skip = port === null && !REQUIRE_GRAFT;
  const it = skip ? test.skip : test;
  const title = (what: string) => (skip ? `skipped: graft did not resolve, so ${name} is not checked: ${what}` : what);
  /** The port under test; null only under FOOTPRINT_REQUIRE_GRAFT=1 with no graft, which must fail. */
  const use = (): GraftPort => {
    if (port === null) throw new Error("FOOTPRINT_REQUIRE_GRAFT=1, but graft could not be resolved through the package dependency or PATH");
    return port;
  };

  describe(`GraftPort: ${name}`, () => {
    it(title("names the graft that answers"), () => {
      expect(use().location).toBe(location!);
    });

    it(title("golden: struct review over the history fixture's signature range"), async () => {
      const r = await use().structuralReview(BASE, HEAD);
      if ("code" in r) throw new Error(`expected a review, got ${r.code}: ${r.reason}`);
      expect(r.files).toEqual(REVIEW_FILES);
      expect(r).toEqual(CAPTURED_REVIEW);
      expect(JSON.parse(r.breakingChanges[0]!)).toMatchObject({ changeType: "signature_changed", filePath: "src/render.ts", symbol: "render" });
    });

    it(title("struct review of a revision the repository lacks is graft.review_failed, not a throw"), async () => {
      expect(await use().structuralReview(MISSING, HEAD)).toMatchObject({ code: "graft.review_failed", reason: expect.stringContaining("exited 1") });
    });

    it(title("golden: the export surface over the history fixture's signature range"), async () => {
      expect(await use().exportSurface(BASE, HEAD)).toEqual(FAKE_EXPORTS);
    });

    it(title("the export surface of a revision the repository lacks is graft.exports_failed"), async () => {
      expect(await use().exportSurface(MISSING, HEAD)).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("exited 1") } });
    });

    it(title("outlines a file's top-level symbols with their line spans"), async () => {
      expect(await use().outline(RENDER, "src/render.ts")).toEqual(RENDER_SPANS);
    });

    it(title("a file graft has no grammar for is graft.outline_failed, with graft's reason"), async () => {
      expect(await use().outline("hello\n", "notes.zzz")).toMatchObject({ code: "graft.outline_failed", reason: expect.stringContaining("Unsupported file type") });
    });

    it(title("dispose releases what outlines held, and a second dispose has nothing to release"), () => {
      expect(use().dispose()).toBeNull();
      expect(use().dispose()).toBeNull();
    });
  });
}

/** A stand-in graft that prints `answer` whatever it is asked, so the real adapter reads it. */
function answering(answer: string): string {
  const dir = mkdtempSync(join(tmpdir(), "footprint-graft-answer-"));
  writeFileSync(join(dir, "answer.json"), answer);
  const path = join(dir, "graft");
  writeFileSync(path, `#!/bin/sh\ncat '${join(dir, "answer.json")}'\n`);
  chmodSync(path, 0o755);
  return path;
}

describe("the adapter states an answer it cannot read; it never throws (flyingrobots/footprint#106)", () => {
  const futureReview = fixture("graft.struct_review.initializer_only.json").replace('"version":"2.0.0"', '"version":"3.0.0"');
  const futureExports = JSON.stringify({ ...JSON.parse(fixture("graft.struct_exports.rename.json")), _schema: { id: GRAFT_EXPORTS_CONTRACT.id, version: "2.0.0" } });
  const futureOutline = JSON.stringify({ ...JSON.parse(fixture("graft.read_outline.render.json")), _schema: { id: "graft.cli.read_outline", version: "4.0.0" } });

  test("struct review answering an unknown _schema version is graft.response_invalid, naming both versions", async () => {
    expect(await graftCli(answering(futureReview), CLONE).structuralReview(BASE, HEAD)).toEqual({
      code: "graft.response_invalid",
      reason: `graft struct review --base ${BASE} --head ${HEAD} --json answered under graft.cli.struct_review@3.0.0; footprint reads graft.cli.struct_review@2.0.0 and will not guess at another`,
    });
  });

  test("struct exports answering an unknown _schema version is graft.schema_mismatch", async () => {
    expect(await graftCli(answering(futureExports), CLONE).exportSurface(BASE, HEAD)).toMatchObject({ available: false, reason: { code: "graft.schema_mismatch", detail: expect.stringContaining("2.0.0") } });
  });

  test("read outline answering an unknown _schema version is graft.outline_unreadable", async () => {
    const port = graftCli(answering(futureOutline), CLONE);
    try {
      expect(await port.outline(RENDER, "src/render.ts")).toMatchObject({ code: "graft.outline_unreadable", reason: expect.stringContaining("4.0.0") });
    } finally {
      port.dispose();
    }
  });

  test("a graft that is not there is a stated failure on every call", async () => {
    const port = graftCli(join(tmpdir(), "footprint-no-such-graft", "graft"), CLONE);
    try {
      expect(await port.structuralReview(BASE, HEAD)).toMatchObject({ code: "graft.review_failed", reason: expect.stringContaining("could not start") });
      expect(await port.exportSurface(BASE, HEAD)).toMatchObject({ available: false, reason: { code: "graft.exports_failed", detail: expect.stringContaining("could not start") } });
      expect(await port.outline(RENDER, "src/render.ts")).toMatchObject({ code: "graft.outline_failed", reason: expect.stringContaining("could not start") });
    } finally {
      port.dispose();
    }
  });
});

describe("decoding graft.cli.struct_review 2.0.0", () => {
  const LABEL = "graft struct review --base a --head b --json";
  const captured = fixture("graft.struct_review.initializer_only.json");
  const edit = (change: (answer: Record<string, unknown>) => void): string => {
    const answer = JSON.parse(captured) as Record<string, unknown>;
    change(answer);
    return JSON.stringify(answer);
  };

  test("a captured answer decodes to its files and categories", () => {
    expect(decodeStructuralReview(captured, LABEL)).toEqual({
      files: [
        { path: "CHANGELOG.md", category: "docs" },
        { path: "docs/topics/composition/README.md", category: "docs" },
        { path: "docs/topics/composition/test-plan.md", category: "docs" },
        { path: "src/classify.ts", category: "formatting" },
        { path: "test/footprint.test.ts", category: "test" },
      ],
      breakingChanges: [],
    });
  });

  test("malformed JSON is graft.response_invalid, with today's reason", () => {
    expect(decodeStructuralReview('{"files": [', LABEL)).toEqual({ code: "graft.response_invalid", reason: `${LABEL} did not answer with JSON footprint could read` });
  });

  test("JSON that is not an object is graft.response_invalid, not an empty review", () => {
    for (const text of ["null", "42", "[]", '"x"']) expect(decodeStructuralReview(text, LABEL)).toMatchObject({ code: "graft.response_invalid" });
  });

  test("another _schema id is graft.response_invalid, naming it", () => {
    expect(decodeStructuralReview(edit((a) => { a._schema = { id: "graft.cli.struct_diff", version: "2.0.0" }; }), LABEL)).toMatchObject({ code: "graft.response_invalid", reason: expect.stringContaining("graft.cli.struct_diff") });
  });

  test("another _schema version is graft.response_invalid, naming both", () => {
    expect(decodeStructuralReview(edit((a) => { a._schema = { id: "graft.cli.struct_review", version: "2.1.0" }; }), LABEL)).toEqual({
      code: "graft.response_invalid",
      reason: `${LABEL} answered under graft.cli.struct_review@2.1.0; footprint reads graft.cli.struct_review@2.0.0 and will not guess at another`,
    });
  });

  test("an answer with no _schema at all is graft.response_invalid", () => {
    expect(decodeStructuralReview(edit((a) => { delete a._schema; }), LABEL)).toMatchObject({ code: "graft.response_invalid" });
  });

  test("a missing files list is graft.response_invalid, not a review of nothing", () => {
    expect(decodeStructuralReview(edit((a) => { delete a.files; }), LABEL)).toMatchObject({ code: "graft.response_invalid", reason: expect.stringContaining("files") });
  });

  test("a file entry with structural counts that are not numbers is graft.response_invalid", () => {
    const r = decodeStructuralReview(edit((a) => { a.files = [{ path: "src/x.ts", category: "structural", structuralChanges: { added: "1", removed: 0, changed: 0 } }]; }), LABEL);
    expect(r).toMatchObject({ code: "graft.response_invalid", reason: expect.stringContaining("files[0]") });
  });

  test("a file in a category footprint does not read is left out, as before", () => {
    const r = decodeStructuralReview(edit((a) => { a.files = [{ path: "x.bin", category: "binary" }, { path: "y.md", category: "docs" }]; }), LABEL);
    expect(r).toMatchObject({ files: [{ path: "y.md", category: "docs" }] });
  });

  test("a breaking change graft states as an object is kept as its JSON, as before", () => {
    const change = { changeType: "signature_changed", symbol: "render" };
    expect(decodeStructuralReview(edit((a) => { a.breakingChanges = [change, "plain text"]; }), LABEL)).toMatchObject({ breakingChanges: [JSON.stringify(change), "plain text"] });
  });
});

describe("decoding graft.cli.struct_exports 1.0.0", () => {
  const captured = fixture("graft.struct_exports.signature_change.json");
  const edit = (change: (answer: Record<string, unknown>) => void): unknown => {
    const answer = JSON.parse(captured) as Record<string, unknown>;
    change(answer);
    return answer;
  };

  test("a captured answer decodes to its symbols, its ends and graft's semver reading", () => {
    const e = parseExportSurfaceText(captured);
    if (!e.available) throw new Error(`expected an available surface, got ${e.reason.code}: ${e.reason.detail}`);
    // Oracle: the captured answer's own entries. Their order is test/exports.test.ts's to check;
    // here they are compared as a set, since localeCompare's order of case variants is the locale's.
    expect(e.surface.added.map((s) => `${s.file}:${s.symbol}`).sort()).toEqual([
      "package.json:devDependencies",
      "src/graft.ts:StructuralFile",
      "src/graft.ts:StructuralReview",
      "src/graft.ts:resolveGraft",
      "src/graft.ts:structuralReview",
      "src/graft.ts:structuralSummary",
    ]);
    expect(e.surface.removed).toEqual([]);
    expect(e.surface.signatureChanged.map((s) => `${s.file}:${s.symbol}`)).toEqual(["src/render.ts:render"]);
    expect(e.surface).toMatchObject({ base: "543477a~1", head: "543477a", semverImpact: "minor", callSiteScan: NOT_RUN });
  });

  test("malformed JSON is graft.output_unreadable, naming the parse error", () => {
    expect(parseExportSurfaceText('{"added": [')).toMatchObject({ available: false, reason: { code: "graft.output_unreadable", detail: expect.stringContaining("did not answer with JSON") } });
  });

  test("another _schema id is graft.schema_mismatch, naming it", () => {
    expect(parseExportSurface(edit((a) => { a._schema = { id: "graft.cli.struct_diff", version: "1.0.0" }; }))).toMatchObject({ available: false, reason: { code: "graft.schema_mismatch", detail: expect.stringContaining("graft.cli.struct_diff@1.0.0") } });
  });

  test("another _schema version is graft.schema_mismatch, naming both", () => {
    expect(parseExportSurface(edit((a) => { a._schema = { id: GRAFT_EXPORTS_CONTRACT.id, version: "1.1.0" }; }))).toEqual({
      available: false,
      reason: { code: "graft.schema_mismatch", detail: "graft answered under graft.cli.struct_exports@1.1.0; footprint reads graft.cli.struct_exports@1.0.0 and will not guess at another" },
    });
  });

  test("a missing changed list is graft.output_unreadable, with today's detail", () => {
    expect(parseExportSurface(edit((a) => { delete a.changed; }))).toEqual({
      available: false,
      reason: { code: "graft.output_unreadable", detail: "graft's answer carries no changed array; footprint reads added, removed and changed" },
    });
  });

  test("a missing head is graft.output_unreadable, with today's detail", () => {
    expect(parseExportSurface(edit((a) => { delete a.head; }))).toEqual({
      available: false,
      reason: { code: "graft.output_unreadable", detail: "graft's answer names no base or no head; the result would not say what was compared" },
    });
  });

  test("an entry with no filePath is graft.output_unreadable, naming the entry", () => {
    expect(parseExportSurface(edit((a) => { a.added = [{ symbol: "x", kind: "function" }]; }))).toEqual({
      available: false,
      reason: { code: "graft.output_unreadable", detail: "graft's added[0] carries no symbol or no filePath; a symbol footprint cannot name is not reported as if it were absent" },
    });
  });

  test("an empty kind or signature is left out of the symbol, as before", () => {
    const e = parseExportSurface(edit((a) => { a.added = [{ symbol: "x", filePath: "src/x.ts", kind: "", signature: "" }]; }));
    expect(e).toMatchObject({ available: true, surface: { added: [{ symbol: "x", file: "src/x.ts" }] } });
    if (e.available) expect(Object.keys(e.surface.added[0]!)).toEqual(["symbol", "file"]);
  });
});

describe("decoding graft.cli.read_outline 3.x", () => {
  const captured = fixture("graft.read_outline.render.json");
  const edit = (change: (answer: Record<string, unknown>) => void): string => {
    const answer = JSON.parse(captured) as Record<string, unknown>;
    change(answer);
    return JSON.stringify(answer);
  };

  test("a captured answer decodes to its jump table's spans", () => {
    expect(parseOutline(captured)).toEqual(RENDER_SPANS);
  });

  test("malformed JSON is graft.outline_unreadable", () => {
    expect(parseOutline('{"jumpTable": [')).toEqual({ code: "graft.outline_unreadable", reason: "graft read outline --json returned output that is not JSON" });
  });

  test("another _schema id is graft.outline_unreadable, naming it", () => {
    expect(parseOutline(edit((a) => { a._schema = { id: "graft.cli.read_range", version: "3.0.0" }; }))).toEqual({ code: "graft.outline_unreadable", reason: "graft read outline answered graft.cli.read_range@3.0.0, not graft.cli.read_outline 3.x" });
  });

  test("another major _schema version is graft.outline_unreadable; a 3.x minor is read", () => {
    expect(parseOutline(edit((a) => { a._schema = { id: "graft.cli.read_outline", version: "4.0.0" }; }))).toMatchObject({ code: "graft.outline_unreadable", reason: expect.stringContaining("4.0.0") });
    expect(parseOutline(edit((a) => { a._schema = { id: "graft.cli.read_outline", version: "3.2.0" }; }))).toEqual(RENDER_SPANS);
  });

  test("a missing jump table is graft.outline_unreadable", () => {
    expect(parseOutline(edit((a) => { delete a.jumpTable; }))).toEqual({ code: "graft.outline_unreadable", reason: "graft read outline carried no jump table" });
  });

  test("a jump-table entry with no line span is graft.outline_unreadable", () => {
    expect(parseOutline(edit((a) => { a.jumpTable = [{ symbol: "render", kind: "function", start: 2 }]; }))).toEqual({ code: "graft.outline_unreadable", reason: "graft read outline carried a jump-table entry without a symbol and a line span" });
  });
});
