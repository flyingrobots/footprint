// The CLI against a real git history: every stream of a real run validates line by line. The
// history is the fixed fixture of test/history.ts (flyingrobots/footprint#70), so what these tests
// cover does not depend on this repository's last commit; one smoke test still runs here.
import { readEvaluation } from "../src/report-freshness.ts";
import { importHistory } from "./fixtures/git-history.ts";
import { afterAll, describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { generatedValidators } from "../src/adapters/wire-contracts/validators.ts";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { canonical, SCHEMAS } from "@flyingrobots/parley-emit";
import { cloneHistoryTo, historyClone, ISOLATED_GIT_ENV } from "./history.ts";
import { numberCaptions } from "../src/render.ts";
import { decodeSummary } from "../src/adapters/report-summary.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const REPO = historyClone();
/** The fixture's signature change: `render` gains an optional parameter, called in four systems. */
const RANGE = "signature~1..signature";
const COMPOSITION = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.composition.schema.json"), "utf8")) as Record<string, unknown>;
const LANDING = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.landing.schema.json"), "utf8")) as Record<string, unknown>;
const BLAST_RADIUS = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.blast_radius.schema.json"), "utf8")) as Record<string, unknown>;
const OVERLAP = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.overlap.schema.json"), "utf8")) as Record<string, unknown>;
const REVERT_SCENARIOS = JSON.parse(readFileSync(join(ROOT, "schemas/footprint.revert_scenarios.schema.json"), "utf8")) as Record<string, unknown>;

const ajv = new Ajv2020({ strict: false, allErrors: true });
addFormats(ajv);
const byPair = new Map<string, ReturnType<typeof ajv.compile>>();
for (const s of SCHEMAS) byPair.set(`${s.id}@${s.version}`, ajv.compile(s.schema));
byPair.set("footprint.composition@1.7.0", ajv.compile(COMPOSITION));
byPair.set("footprint.landing@1.1.0", ajv.compile(LANDING));
byPair.set("footprint.blast_radius@1.7.0", ajv.compile(BLAST_RADIUS));
byPair.set("footprint.overlap@2.10.0", ajv.compile(OVERLAP));
byPair.set("footprint.patch_comparisons@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.patch_comparisons.schema.json"), "utf8"))));
byPair.set("footprint.integration_board@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.integration_board.schema.json"), "utf8"))));
byPair.set("footprint.dependency_registry@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.dependency_registry.schema.json"), "utf8"))));
byPair.set("footprint.configuration_names@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.configuration_names.schema.json"), "utf8"))));
byPair.set("footprint.revert_scenarios@1.0.0", ajv.compile(REVERT_SCENARIOS));
byPair.set("footprint.persisted_formats@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.persisted_formats.schema.json"), "utf8"))));
byPair.set("footprint.test_results@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.test_results.schema.json"), "utf8"))));
byPair.set("footprint.cochanges@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.cochanges.schema.json"), "utf8"))));
byPair.set("footprint.credential_evidence@1.0.0", ajv.compile(JSON.parse(readFileSync(join(ROOT, "schemas/footprint.credential_evidence.schema.json"), "utf8"))));

const STANDARD_RESULTS = ["footprint.composition", "footprint.landing", "footprint.blast_radius", "footprint.credential_evidence", "footprint.patch_comparisons", "footprint.overlap"];
const CHANGED_RANGE_RESULTS = [...STANDARD_RESULTS, "footprint.cochanges"];

// No test here depends on the network or on this repository having open pull requests: every run
// below gets a PATH holding nothing but the `git` the CLI needs, so `gh` is absent and the overlap
// result states its limitation. The computation itself is covered in `test/overlap.test.ts`.
//
// `node` is on that PATH as well as `git`, and deliberately: graft's own bin is a
// `#!/usr/bin/env node` script, so without it every graft subcommand fails to execute and the
// blast-radius assertions quietly take their "graft unavailable" branch -- a suite that passes
// while testing nothing. `gh` is the only thing kept out.
const BIN = mkdtempSync(join(tmpdir(), "footprint-bin-"));
for (const exe of ["git", "node"]) {
  const found = Bun.which(exe);
  if (found !== null) symlinkSync(found, join(BIN, exe));
}

type Line = Record<string, unknown> & { _schema: { id: string; version: string } };

// A real run spawns graft twice (struct review and struct exports), each of which parses the
// repository; the default 5s is not enough for that on a cold cache.

function validateAll(text: string, stream: string): Line[] {
  const lines = text.split("\n").filter((l) => l !== "");
  expect(text === "" || text.endsWith("\n")).toBe(true);
  return lines.map((raw, i) => {
    const obj = JSON.parse(raw) as Line;
    const key = `${obj._schema.id}@${obj._schema.version}`;
    const v = byPair.get(key);
    if (!v) throw new Error(`${stream}:${i + 1} no schema for ${key}`);
    if (!v(obj)) throw new Error(`${stream}:${i + 1} ${key}: ${ajv.errorsText(v.errors)}`);
    const generated = generatedValidators.get(obj._schema.id)?.safeParse(obj);
    if (generated?.success === false) throw new Error(`${stream}:${i + 1} ${key}: generated validator rejected the CLI result`);
    return obj;
  });
}

const OUTLINE_SCRATCH = mkdtempSync(join(tmpdir(), "footprint-cli-outlines-"));
afterAll(() => rmSync(OUTLINE_SCRATCH, { recursive: true, force: true }));

type Run = { stdout: string; stderr: string; status: number; tempDir: string };

async function cli(args: string[], cwd = REPO, environment: Readonly<Record<string, string>> = {}): Promise<Run> {
  const tempDir = mkdtempSync(join(OUTLINE_SCRATCH, "run-"));
  const env = { ...ISOLATED_GIT_ENV, PATH: BIN, TMPDIR: tempDir, XDG_STATE_HOME: mkdtempSync(join(tmpdir(), "footprint-state-")), ...environment };
  const offline = args[0] === "comment" || args[0] === "board" || args.includes("--no-registry") ? [] : ["--no-registry"];
  const proc = Bun.spawn([process.execPath, join(ROOT, "src/cli.ts"), ...args, ...offline], { cwd, env, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  return { stdout, stderr, status, tempDir };
}

const runsByArgs = new Map<string, Promise<Run>>();
/**
 * One run of the fixture per argument list, shared by every test that only reads its output. A
 * test that needs a run of its own (to compare two runs, say) calls `cli`.
 */
function shared(args: string[]): Promise<Run> {
  const key = JSON.stringify(args);
  if (!runsByArgs.has(key)) runsByArgs.set(key, cli(args));
  return runsByArgs.get(key)!;
}

function receiptPathOf(stdoutLines: Line[]): string {
  const boot = stdoutLines[0] as { paths?: { receipt?: string } };
  const path = boot.paths?.receipt;
  expect(path).toMatch(/^\//);
  expect(existsSync(path!)).toBe(true);
  return path!;
}

function receiptOf(stdoutLines: Line[]): Line[] {
  return validateAll(readFileSync(receiptPathOf(stdoutLines), "utf8"), "receipt");
}

/**
 * The results the receipt *bundle* carries, inline or in a sidecar. parley-emit writes a receipt
 * record over 64 KiB beside the receipt as its own file, leaving a `parley.sidecar` line naming it
 * with its sha256 — and the blast radius crosses that whenever the compared range moves many
 * symbols, because the call-site lists are complete by design (the Markdown is what abridges).
 * Resolving them here keeps "every result reaches the receipt" an assertion about the bundle
 * rather than about one file, and checks the sidecar's own digest on the way past.
 */
function resultsInBundle(receipt: Line[], receiptPath: string): Line[] {
  const dir = dirname(receiptPath);
  const out: Line[] = [];
  for (const line of receipt) {
    if (line.event === "result") { out.push(line); continue; }
    if (line.event !== "sidecar") continue;
    const sidecar = join(dir, String((line as unknown as { path: string }).path));
    expect(existsSync(sidecar)).toBe(true);
    const text = readFileSync(sidecar, "utf8");
    expect(createHash("sha256").update(text).digest("hex")).toBe((line as unknown as { sha256: string }).sha256);
    const [record] = validateAll(text.endsWith("\n") ? text : `${text}\n`, "sidecar");
    if (record!.event === "result") out.push(record!);
  }
  return out;
}

describe("added credential evidence (#120)", () => {
  // These fabricated strings exercise the shared package's published detector shapes.
  const samples = [
    ["aws.access_key_id", "AKIA" + "Z".repeat(16)],
    ["github.token", "ghp_" + "a".repeat(36)],
    ["github.fine_grained_pat", "github_pat_" + "b".repeat(22) + "_" + "c".repeat(59)],
    ["slack.token", "xoxb-" + "D".repeat(12)],
    ["google.api_key", "AIza" + "e".repeat(35)],
    ["pem.private_key", "-----BEGIN " + "PRIVATE KEY-----"],
    ["jwt", "eyJ" + "f".repeat(10) + "." + "g".repeat(10) + "." + "h".repeat(10)],
    ["http.bearer_token", "Bearer " + "k".repeat(20)],
    ["npm.token", "npm_" + "l".repeat(36)],
    ["stripe.live_key", "sk_live_" + "m".repeat(16)],
  ] as const;
  const repeated = "ghs_" + "n".repeat(36);
  const historicalPartner = `partner-${repeated}.txt`;

  function fixture(includeBinary = true, branch = "candidate", collideWithBase = false, includeHistoricalPartner = false): string {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "credential-evidence-"));
    const git = (...args: string[]) => {
      const result = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
      expect(result.exitCode).toBe(0);
      return result.stdout.toString().trim();
    };
    git("init", "-q", "-b", "main");
    const text = join(dir, "old.txt");
    const kept = "gho_" + "o".repeat(36);
    const removed = "ghu_" + "r".repeat(36);
    const filler = Array.from({ length: 80 }, (_, i) => `unchanged rename fixture line ${i}`);
    writeFileSync(text, [kept, removed, ...filler, ""].join("\n"));
    writeFileSync(join(dir, "settings.json"), '{"ordinary":"before"}\n');
    if (includeHistoricalPartner) writeFileSync(join(dir, historicalPartner), "initial partner\n");
    git("add", ".");
    git("commit", "-qm", "fixture base");
    if (includeHistoricalPartner) {
      writeFileSync(join(dir, historicalPartner), "updated partner\n");
      writeFileSync(join(dir, "settings.json"), '{"ordinary":"intermediate"}\n');
      git("add", ".");
      git("commit", "-qm", "second co-change sample");
    }
    const base = git("rev-parse", "HEAD");
    git("checkout", "-qb", branch);
    git("mv", "old.txt", "renamed.txt");
    writeFileSync(join(dir, "renamed.txt"), [kept, ...samples.map(([, sample]) => sample),
      "ghr_", "s".repeat(36), "a".repeat(40), ...filler, ""].join("\n"));
    writeFileSync(join(dir, "settings.json"), JSON.stringify({ ordinary: repeated, [repeated]: "visible" }) + "\n");
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    if (includeBinary) writeFileSync(join(dir, "blob.bin"), "\0" + repeated + "\n");
    if (collideWithBase) writeFileSync(join(dir, "bearer.txt"), `Bearer ${base}\n`);
    git("add", ".");
    git("commit", "-qm", "synthetic credential shape controls");
    return dir;
  }

  test("reports each published credential shape at the added head line without any value in CLI output", async () => {
    const dir = fixture(true, "candidate", false, true);
    const args = ["main..candidate", "--target", "main", "--no-fetch"];
    const wire = await cli(args, dir);
    const human = await cli([...args, "--human"], dir);
    const raw = wire.stdout + wire.stderr + human.stdout + human.stderr;
    expect(wire.status).toBe(0);
    expect(human.status).toBe(0);
    for (const sample of [...samples.map(([, sample]) => sample), repeated]) expect(raw.includes(sample)).toBe(false);

    const output = validateAll(wire.stdout, "stdout");
    const result = output.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
    expect(result?._schema.version).toBe("1.0.0");
    expect(result?.findings).toEqual([
      ...samples.map(([detector], i) => ({ path: "renamed.txt", line: i + 2, detector })),
      { path: "settings.json", line: 1, detector: "github.token" },
    ]);
    expect(result?.binary_files).toBe(1);
    expect(result?.scanned_lines).toBe(15);
    const receiptLines = receiptOf(output);
    const receipt = resultsInBundle(receiptLines, receiptPathOf(output));
    const recorded = receipt.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
    expect(recorded?.findings).toEqual(result?.findings);
    const expectedPartner = { path: "partner-credential-withheld.txt", commits: 2 };
    for (const report of [output, receipt]) {
      const cochanges = report.find(({ _schema }) => _schema.id === "footprint.cochanges");
      expect(cochanges?.subjects).toEqual(expect.arrayContaining([
        expect.objectContaining({ path: "settings.json", commits: 2, partners: [expectedPartner] }),
      ]));
    }
    for (const sample of [...samples.map(([, sample]) => sample), repeated]) {
      expect(JSON.stringify([receiptLines, receipt]).includes(sample)).toBe(false);
    }
    expect(human.stdout).toStartWith("# Footprint\n\n## ㊙️ Possible secret\n");
    expect(human.stdout).toContain("🚢 Version file matched");
    expect(human.stdout).toContain("Skipped 1 binary file.");
    expect(human.stdout).toContain(expectedPartner.path);
  });

  test("keeps captured values from the GitHub issue search transport", async () => {
    const dir = fixture(false);
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "issue-credential-gh-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const git = (...args: string[]) => {
      const result = Bun.spawnSync([join(BIN, "git"), ...args], { cwd: dir, env: ISOLATED_GIT_ENV });
      expect(result.exitCode).toBe(0);
      return result.stdout.toString().trim();
    };
    writeFileSync(join(dir, repeated + ".txt"), "ordinary text\n");
    git("add", "--", repeated + ".txt");
    git("commit", "-qm", "synthetic issue search term");
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      login: "fixture", head: git("rev-parse", "HEAD"), pr: 100, comments: [], calls: [], pulls: [],
      repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
    }));
    const result = await cli(["main..candidate", "--no-fetch", "--human"], dir, { PATH: tools, FAKE_GH_STATE: state });
    expect(result.status).toBe(0);
    const { calls } = JSON.parse(readFileSync(state, "utf8")) as { calls: { args: string[] }[] };
    const issueCalls = calls.filter(({ args }) => args.includes("search/issues"));
    expect(issueCalls.some(({ args }) => args.some((arg) => arg.includes("CHANGELOG.md")))).toBe(true);
    expect(issueCalls.some(({ args }) => args.some((arg) => arg.includes(repeated)))).toBe(false);
    expect(result.stdout).toContain("Some terms were withheld from GitHub issue search.");
    expect(result.stdout.includes(repeated)).toBe(false);
  });

  test("an already present added-line match takes priority over possible secret", async () => {
    const result = await cli(["main..candidate", "--target", "candidate", "--no-fetch", "--human"], fixture(false));
    expect(result.status).toBe(0);
    expect(result.stdout.trimStart()).toStartWith("# Footprint\n\n## 🔁 Added lines found on target\n");
    expect(result.stdout).toMatch(/^\*\*Also found\*\*.*㊙️ Possible secret/m);
  });

  test("a measured value repeated in a revision is withheld from the receipt head", async () => {
    const dir = fixture(false, repeated);
    const wire = await cli([`main..${repeated}`, "--no-fetch"], dir);
    expect(wire.status).toBe(0);
    const output = validateAll(wire.stdout, "stdout");
    const head = receiptOf(output).find(({ event }) => event === "receipt.head");
    const findings = output.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
    expect(findings?.findings).toHaveLength(11);
    expect(head?.resolved).toMatchObject({ head_commit: findings?.head_commit });
    expect(JSON.stringify(head).includes(repeated)).toBe(false);
  });

  test("withholds a captured revision before shortening the history endpoints", async () => {
    const dir = fixture(false, "candidate", true, true);
    const rev = Bun.spawnSync([join(BIN, "git"), "rev-parse", "main"], { cwd: dir, env: ISOLATED_GIT_ENV });
    expect(rev.exitCode).toBe(0);
    const shortened = rev.stdout.toString().trim().slice(0, 12);
    const run = await cli(["main..candidate", "--no-fetch", "--human"], dir);
    expect(run.status).toBe(0);
    const window = run.stdout.split("\n").find((line) => line.startsWith("Topological window from "));
    expect(typeof window).toBe("string");
    expect(window?.includes(shortened)).toBe(false);
    expect(window).toStartWith("Topological window from withheld through ");
    expect(run.stdout).toContain("Examined 2 commits");
  });

  test("withholding a measured value cannot corrupt a typed commit field", async () => {
    const dir = fixture(false, "candidate", true);
    const result = await cli(["main..candidate", "--no-fetch"], dir);
    expect(result.status).toBe(0);
    const wire = validateAll(result.stdout, "stdout");
    const evidence = wire.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
    expect(evidence?.base_commit).toBeNull();
    expect(evidence?.findings).toContainEqual({ path: "bearer.txt", line: 1, detector: "http.bearer_token" });
    const { event, t, seq, run, _schema, digest, ...semantic } = evidence!;
    expect(digest).toBe(createHash("sha256").update(canonical(semantic)).digest("hex"));
    expect(receiptOf(wire).find(({ event }) => event === "receipt.head")?.resolved).toMatchObject({ base_commit: "credential-withheld" });
    const human = await cli(["main..candidate", "--no-fetch", "--human"], dir);
    expect(human.status).toBe(0);
    expect(human.stdout.trimStart()).toStartWith("# Footprint\n\n## ㊙️ Possible secret\n");
    expect(decodeSummary(human.stdout)?.base).toBeNull();
  });
});

describe("historical configuration credentials (#224)", () => {
  test("withholds selected JSON and YAML history while preserving locations and ordinary values", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "config-credential-history-"));
    const repeated = "ghp_" + "A".repeat(36);
    const removedKey = "gho_" + "B".repeat(36);
    const nestedKeyA = "ghu_" + "C".repeat(36);
    const nestedKeyB = "ghs_" + "D".repeat(36);
    const yamlValue = "xoxb-" + "E".repeat(12);
    const yamlParent = "ghp_" + "F".repeat(36);
    const aliasValue = "xoxb-" + "G".repeat(12);
    const aliasKey = "ghp_" + "H".repeat(36);
    const flowValue = "xoxb-" + "I".repeat(12);
    const flowKey = "ghp_" + "J".repeat(36);
    function git(...args: string[]) {
      const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
      expect(run.exitCode).toBe(0);
    }
    git("init", "-q", "-b", repeated);
    const beforeJson = {
      auth: repeated,
      [removedKey]: "ordinary key evidence",
      section: { [nestedKeyA]: "first", [nestedKeyB]: "second", "credential-withheld": "ordinary placeholder" },
      label: "before",
    };
    writeFileSync(join(dir, "settings.json"), JSON.stringify(beforeJson, null, 2) + "\n");
    const parentKey = `"\\x67${yamlParent.slice(1)}":`;
    writeFileSync(join(dir, "settings.yaml"), `items:\n  - token: "\\x78${yamlValue.slice(1)}"\n  - ordinary\n${parentKey}\n  existing: ordinary\n`);
    const anchor = `existing: &prior\n  ${aliasKey}: ${aliasValue}\n  ordinary: retain\n`;
    writeFileSync(join(dir, "aliases.yaml"), anchor);
    const flow = `existing: &flow {"\\x67${flowKey.slice(1)}": "\\x78${flowValue.slice(1)}", ordinary: `;
    writeFileSync(join(dir, "edited-alias.yaml"), `${flow}before}\n`);
    git("add", ".");
    git("commit", "-qm", "synthetic before settings");
    git("checkout", "-qb", "candidate");
    writeFileSync(join(dir, "settings.json"), '{"auth":"rotated","label":"after"}\n');
    writeFileSync(join(dir, "settings.yaml"), `items:\n  - ordinary\n${parentKey}\n  existing: ordinary\n  new: visible\n`);
    writeFileSync(join(dir, "aliases.yaml"), `label: changed\n${anchor}new: *prior\n`);
    writeFileSync(join(dir, "edited-alias.yaml"), `${flow}after}\nnew: *flow\n`);
    git("add", ".");
    git("commit", "-qm", "synthetic after settings");

    const args = [`${repeated}..candidate`, "--target", "candidate", "--no-fetch"];
    const wire = await cli(args, dir);
    const human = await cli([...args, "--human"], dir);
    const badImpact = await cli([...args, "--impact", flowValue], dir);
    expect(wire.status).toBe(0);
    expect(human.status).toBe(0);
    expect(badImpact.status).not.toBe(0);
    const output = validateAll(wire.stdout, "stdout");
    const receipt = receiptOf(output);
    const bundle = resultsInBundle(receipt, receiptPathOf(output));
    const badOutput = validateAll(badImpact.stdout, "stdout");
    expect(validateAll(badImpact.stderr, "stderr")).toMatchObject([{ code: "impact.invalid" }]);
    const views = [wire.stdout + wire.stderr, human.stdout + human.stderr,
      badImpact.stdout + badImpact.stderr, JSON.stringify([receipt, bundle, receiptOf(badOutput)])];
    for (const [index, view] of views.entries()) {
      const leaks = [repeated, removedKey, nestedKeyA, nestedKeyB, yamlValue, yamlParent, aliasValue, aliasKey, flowValue, flowKey]
        .filter((sample) => view.includes(sample)).length;
      expect(leaks, `historical credential matches in output channel ${index}`).toBe(0);
    }

    const composition = output.find(({ _schema }) => _schema.id === "footprint.composition");
    const receiptComposition = bundle.find(({ _schema }) => _schema.id === "footprint.composition");
    const credentials = output.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
    expect(credentials?.findings).toEqual([]);
    expect(receiptComposition?.config_placements).toEqual(composition?.config_placements);
    expect(receiptComposition?.digest).toBe(composition?.digest);
    const { event, t, seq, run, _schema, digest, ...semantic } = composition!;
    expect(digest).toBe(createHash("sha256").update(canonical(semantic)).digest("hex"));
    const config = composition?.config_placements as { files: { path: string; hunks: { edits: unknown[] }[] }[] };
    const json = config.files.find(({ path }) => path === "settings.json");
    const edits = json?.hunks.flatMap(({ edits }) => edits);
    expect(edits).toContainEqual({
      path: ["auth"], before: { kind: "value", value: "credential-withheld" },
      after: { kind: "value", value: "rotated" }, dependency_bump: false,
    });
    expect(edits).toContainEqual({
      path: ["label"], before: { kind: "value", value: "before" },
      after: { kind: "value", value: "after" }, dependency_bump: false,
    });
    expect(edits).toContainEqual({
      path: ["section"], before: { kind: "value", value: {
        "credential-withheld [2]": "first", "credential-withheld [3]": "second", "credential-withheld": "ordinary placeholder",
      } },
      after: { kind: "absent" }, dependency_bump: false,
    });
    expect(edits).toContainEqual({
      path: ["credential-withheld"], before: { kind: "value", value: "ordinary key evidence" },
      after: { kind: "absent" }, dependency_bump: false,
    });
    const yaml = config.files.find(({ path }) => path === "settings.yaml");
    expect(yaml?.hunks.flatMap(({ edits }) => edits)).toContainEqual({
      path: ["credential-withheld", "new"], before: { kind: "absent" },
      after: { kind: "value", value: "visible" }, dependency_bump: false,
    });
    const aliases = config.files.find(({ path }) => path === "aliases.yaml");
    expect(aliases?.hunks.flatMap(({ edits }) => edits)).toContainEqual({
      path: ["new"], before: { kind: "absent" },
      after: { kind: "value", value: { "credential-withheld": "credential-withheld", ordinary: "retain" } },
      dependency_bump: false,
    });
    const editedAliases = config.files.find(({ path }) => path === "edited-alias.yaml");
    expect(editedAliases?.hunks.flatMap(({ edits }) => edits)).toContainEqual({
      path: ["new"], before: { kind: "absent" },
      after: { kind: "value", value: { "credential-withheld": "credential-withheld", ordinary: "after" } },
      dependency_bump: false,
    });
    expect(human.stdout).toContain("settings.json");
    expect(human.stdout).toContain("settings.yaml");
    expect(human.stdout).toContain("historical credential-shaped text withheld");
    expect(human.stdout).not.toContain("㊙️ Possible secret");
  });
});

test("withholds a historical mapping key newly selected by a retargeted alias (#246)", async () => {
  const dir = mkdtempSync(join(OUTLINE_SCRATCH, "retargeted-alias-key-"));
  const hiddenKey = "ghp_" + "K".repeat(36);
  function git(...args: string[]) {
    const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
  }
  git("init", "-q", "-b", "main");
  const anchorLines = [
    "first: &first",
    "  retired: old",
    "  mode: before",
    "second: &second",
    `  "${hiddenKey}": visible value`,
    "  ordinary: retain it",
    "  mode: after",
  ];
  for (const [alias, message] of [["first", "before alias"], ["second", "retarget alias"]] as const) {
    writeFileSync(join(dir, "selection.yaml"), [...anchorLines, `selected: *${alias}`, ""].join("\n"));
    git("add", "selection.yaml");
    git("commit", "-qm", message);
  }

  const args = ["HEAD^..HEAD", "--target", "HEAD^", "--no-fetch"];
  const wire = await cli(args, dir);
  const human = await cli([...args, "--human"], dir);
  expect(wire.status).toBe(0);
  expect(human.status).toBe(0);
  const output = validateAll(wire.stdout, "stdout");
  const receipt = receiptOf(output);
  const bundle = resultsInBundle(receipt, receiptPathOf(output));
  expect((wire.stdout + wire.stderr).includes(hiddenKey), "wire contains historical key").toBe(false);
  expect(human.stdout.includes(hiddenKey), "human report contains historical key").toBe(false);
  expect(JSON.stringify([receipt, bundle]).includes(hiddenKey), "receipt contains historical key").toBe(false);

  const composition = output.find(({ _schema }) => _schema.id === "footprint.composition");
  const recorded = bundle.find(({ _schema }) => _schema.id === "footprint.composition");
  const credentials = output.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
  expect(credentials?.findings).toEqual([]);
  expect(credentials?.scanned_lines).toBe(1);
  expect(recorded?.config_placements).toEqual(composition?.config_placements);
  expect(recorded?.digest).toBe(composition?.digest);
  const locations = composition?.config_placements as { files: { path: string; hunks: { edits: unknown[] }[] }[] };
  expect(locations.files).toMatchObject([{
    path: "selection.yaml",
    hunks: [{
      base: { start: 8, count: 1 },
      head: { start: 8, count: 1 },
      edits: expect.arrayContaining([
        { path: ["selected", "credential-withheld"], before: { kind: "absent" },
          after: { kind: "value", value: "visible value" }, dependency_bump: false },
        { path: ["selected", "ordinary"], before: { kind: "absent" },
          after: { kind: "value", value: "retain it" }, dependency_bump: false },
        { path: ["selected", "mode"], before: { kind: "value", value: "before" },
          after: { kind: "value", value: "after" }, dependency_bump: false },
      ]),
    }],
  }]);
  expect(human.stdout).toContain("selection.yaml");
  expect(human.stdout).toContain("historical credential-shaped text withheld");
  expect(human.stdout).not.toContain("㊙️ Possible secret");
});

test("withholds a historical key after an unchanged alias resolves to a different anchor (#258)", async () => {
  const dir = mkdtempSync(join(OUTLINE_SCRATCH, "rebound-anchor-key-"));
  const hiddenKey = "ghp_" + "R".repeat(36);
  function git(...args: string[]) {
    const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
  }
  git("init", "-q", "-b", "main");
  for (const [first, second] of [["pick", "other"], ["other", "pick"]] as const) {
    writeFileSync(join(dir, "settings.yaml"), [
      `first: &${first}`,
      "  retired: old",
      `second: &${second}`,
      `  "${hiddenKey}": retain`,
      "  ordinary: still visible",
      "choice: *pick",
      "",
    ].join("\n"));
    git("add", "settings.yaml");
    git("commit", "-qm", "synthetic YAML fixture");
  }

  const args = ["HEAD^..HEAD", "--target", "HEAD^", "--no-fetch"];
  const wire = await cli(args, dir);
  const human = await cli([...args, "--human"], dir);
  expect(wire.status).toBe(0);
  expect(human.status).toBe(0);
  const output = validateAll(wire.stdout, "stdout");
  const receipt = receiptOf(output);
  const bundle = resultsInBundle(receipt, receiptPathOf(output));
  expect((wire.stdout + wire.stderr).includes(hiddenKey), "wire contains historical key").toBe(false);
  expect(human.stdout.includes(hiddenKey), "human report contains historical key").toBe(false);
  expect(JSON.stringify([receipt, bundle]).includes(hiddenKey), "receipt contains historical key").toBe(false);
  const composition = output.find(({ _schema }) => _schema.id === "footprint.composition");
  const recorded = bundle.find(({ _schema }) => _schema.id === "footprint.composition");
  const credentials = output.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
  expect(credentials?.findings).toEqual([]);
  expect(credentials?.scanned_lines).toBe(2);
  expect(recorded?.config_placements).toEqual(composition?.config_placements);
  expect(recorded?.digest).toBe(composition?.digest);
  const locations = composition?.config_placements as { files: { path: string; hunks: { edits: unknown[] }[] }[] };
  expect(locations.files).toMatchObject([{
    path: "settings.yaml",
    hunks: [
      { base: { start: 1, count: 1 }, head: { start: 1, count: 1 }, edits: expect.arrayContaining([
        { path: ["choice", "retired"], before: { kind: "value", value: "old" },
          after: { kind: "absent" }, dependency_bump: false },
      ]) },
      { base: { start: 3, count: 1 }, head: { start: 3, count: 1 }, edits: expect.arrayContaining([
        { path: ["choice", "credential-withheld"], before: { kind: "absent" },
          after: { kind: "value", value: "retain" }, dependency_bump: false },
        { path: ["choice", "ordinary"], before: { kind: "absent" },
          after: { kind: "value", value: "still visible" }, dependency_bump: false },
      ]) },
    ],
  }]);
  expect(human.stdout).toContain("historical credential-shaped text withheld");
  expect(human.stdout).not.toContain("㊙️ Possible secret");
});

test("withholds a key when a different anchor reuses the same sequence index (#258)", async () => {
  const dir = mkdtempSync(join(OUTLINE_SCRATCH, "reused-anchor-index-"));
  const hiddenKey = "ghp_" + "S".repeat(36);
  function git(...args: string[]) {
    const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
    expect(run.exitCode).toBe(0);
  }
  git("init", "-q", "-b", "main");
  const first = "  - &pick\n    retired: old\n";
  const second = `  - &other\n    "${hiddenKey}": retain\n    ordinary: visible\n`;
  const before = "definitions:\n  - placeholder\n" + first + second + "choice: *pick\n";
  const after = "definitions:\n" + first.replace("&pick", "&other") + second.replace("&other", "&pick") +
    "  - *pick\nchoice: *pick\n";
  for (const content of [before, after]) {
    writeFileSync(join(dir, "settings.yaml"), content);
    git("add", "settings.yaml");
    git("commit", "-qm", "synthetic sequence fixture");
  }

  const args = ["HEAD^..HEAD", "--target", "HEAD^", "--no-fetch"];
  const wire = await cli(args, dir);
  const human = await cli([...args, "--human"], dir);
  expect(wire.status).toBe(0);
  expect(human.status).toBe(0);
  const lines = validateAll(wire.stdout, "stdout");
  const receipt = receiptOf(lines);
  const bundle = resultsInBundle(receipt, receiptPathOf(lines));
  expect((wire.stdout + wire.stderr).includes(hiddenKey), "wire contains historical sequence key").toBe(false);
  expect(human.stdout.includes(hiddenKey), "human report contains historical sequence key").toBe(false);
  expect(JSON.stringify([receipt, bundle]).includes(hiddenKey), "receipt contains historical sequence key").toBe(false);
  const composition = lines.find(({ _schema }) => _schema.id === "footprint.composition");
  const recorded = bundle.find(({ _schema }) => _schema.id === "footprint.composition");
  const credentials = lines.find(({ _schema }) => _schema.id === "footprint.credential_evidence");
  expect(recorded?.digest).toBe(composition?.digest);
  expect(credentials?.findings).toEqual([]);
  const locations = composition?.config_placements as { files: { hunks: { edits: unknown[] }[] }[] };
  const edits = locations.files.flatMap(({ hunks }) => hunks.flatMap(({ edits }) => edits));
  expect(edits).toContainEqual({
    path: ["choice", "credential-withheld"], before: { kind: "absent" },
    after: { kind: "value", value: "retain" }, dependency_bump: false,
  });
  expect(edits).toContainEqual({
    path: ["choice", "ordinary"], before: { kind: "absent" },
    after: { kind: "value", value: "visible" }, dependency_bump: false,
  });
});

function captions(markdown: string): Map<string, number[]> {
  const found = new Map<string, number[]>();
  const lines = markdown.split("\n");
  let fence = false;
  for (const [index, line] of lines.entries()) {
    let item: string | undefined;
    if (line.startsWith("```")) {
      if (fence) item = "Figure";
      fence = !fence;
    } else if (!fence && line.startsWith("|") && !lines[index + 1]?.startsWith("|")) {
      item = "Table";
    }
    if (item === undefined) continue;
    const caption = lines.slice(index + 1).find((next) => next.trim() !== "");
    expect(caption).toMatch(new RegExp(`^_${item} [1-9][0-9]*\\. .+_$`));
    const number = Number(caption?.match(/ [1-9][0-9]*\./)?.[0].slice(1, -1));
    found.set(item, [...(found.get(item) ?? []), number]);
  }
  return found;
}

describe("the human report section shape (#124)", () => {
  test("the history fixture opens with one title and puts each section in reading order", async () => {
    const { status, stdout } = await shared([RANGE, "--human"]);
    expect(status).toBe(0);
    expect(stdout.match(/^# .+$/gm)).toEqual(["# Footprint"]);
    expect(stdout).not.toMatch(/^#{5,} /m);
    const sections = [...stdout.matchAll(/^## ([^\n]+)\n\n([^\n]+)\n([\s\S]*?)(?=^## |$(?![\s\S]))/gm)];
    expect(sections[0]?.[1]).toMatch(/^(🔁|🥊|💥|🐘|😱|🦶) /u);
    expect(sections.slice(1).map((section) => section[1])).toEqual([
      "Intersecting work", "Blast radius", "Evidence", "Where it changed", "Landing", "Appendix. Sources",
    ]);
    for (const section of sections) {
      expect(section[2]).not.toMatch(/^[-#|>]|^<|^```/);
      const closing = section[3]?.trim().split("\n").at(-1) || section[2];
      if (closing === "</details>" || section[1] === "Evidence" || section[1] === "Appendix. Sources") continue;
      expect(closing).toMatch(/[.!?]$/);
      expect(closing).not.toMatch(/^[-#|>]|^<|^```/);
    }
  });

  test("a closed stdout pipe makes the human command report a failed exit", async () => {
    const child = spawn(process.execPath, [join(ROOT, "src/cli.ts"), "base..base", "--human", "--no-fetch"], {
      cwd: REPO,
      env: { ...process.env, ...ISOLATED_GIT_ENV, PATH: BIN, XDG_STATE_HOME: OUTLINE_SCRATCH },
      stdio: ["ignore", "pipe", "ignore"],
    });
    child.stdout.destroy();
    const status = await new Promise<number | null>((resolveExit, reject) =>
      child.once("error", reject).once("close", resolveExit));
    expect(status).toBe(4);
  });

  test("numbered captions follow the displayed evidence even when optional bodies disappear", async () => {
    for (const range of [RANGE, "docs~1..docs", "base..base"]) {
      const { status, stdout } = await shared([range, "--human"]);
      expect(status).toBe(0);
      const found = captions(stdout);
      expect(found.get("Table")?.length ?? 0).toBeGreaterThan(0);
      for (const numbers of found.values()) expect(numbers).toEqual(numbers.map((_, index) => index + 1));
    }
  });

  test("Sources names each numbered item once, with its computation", async () => {
    const { status, stdout } = await shared([RANGE, "--human"]);
    expect(status).toBe(0);
    const appendix = stdout.split("## Appendix. Sources\n")[1];
    expect(appendix).toBeDefined();
    expect(appendix).toContain("| Item | Shows | Computed by |");
    expect(appendix).toMatch(/Changed lines and files by kind[^\n]+git diff --numstat/);
    const cited = [...(appendix ?? "").matchAll(/^\| ((?:Table|Figure|Listing) \d+) \|/gm)].map((row) => row[1]);
    const displayed = [...stdout.matchAll(/^_((?:Table|Figure|Listing) \d+)\. .+_$/gm)].map((row) => row[1]);
    expect(cited).toEqual(displayed);
    expect(stdout).not.toMatch(/^<summary>.*(?:Table|Figure|Listing) \d+/m);
    expect(stdout).not.toContain("<sub>Exported symbols from");
  });

  test("every subset of optional evidence keeps independent caption sequences", () => {
    const kinds = ["Table", "Figure", "Table", "Listing", "Figure", "Listing"] as const;
    const fixture = kinds.map((kind) => ["detail", `_${kind} 0000. Evidence._`].join("\n\n"));
    for (let mask = 0; mask < 2 ** fixture.length; mask++) {
      const kept = fixture.filter((_, index) => (mask & (1 << index)) !== 0);
      const rendered = numberCaptions(kept.join("\n\n"));
      for (const kind of ["Table", "Figure", "Listing"] as const) {
        const count = kinds.filter((item, index) => item === kind && (mask & (1 << index)) !== 0).length;
        const numbers = [...rendered.matchAll(new RegExp(`^_${kind} ([0-9]+)\\. `, "gm"))].map((match) => match[1]);
        expect(numbers).toEqual(Array.from({ length: count }, (_, index) => String(index + 1)));
      }
    }
  });

  test("folds have a Markdown body and the Landing guard note stays outside them", async () => {
    const { status, stdout } = await shared([RANGE, "--human"]);
    expect(status).toBe(0);
    const openings = stdout.match(/^<details>$/gm) ?? [];
    const folds = [...stdout.matchAll(/^<details>\n<summary>[^\n]+<\/summary>\n\n([\s\S]*?)\n\n<\/details>$/gm)];
    expect(openings.length).toBeGreaterThan(0);
    expect(folds).toHaveLength(openings.length);
    expect(folds.every((fold) => !/^> \[!/m.test(fold[1] ?? ""))).toBe(true);
    expect(stdout.match(/^## Landing\n[\s\S]*$/m)?.[0].split("<details>", 1)[0]).toContain("> [!NOTE]");
  });

  test("the test-file classification scope is stated without the legacy wording", async () => {
    const { status, stdout } = await shared([RANGE, "--human"]);
    expect(status).toBe(0);
    const section = stdout.match(/^# Footprint\n\n## [^\n]+\n([\s\S]*?)(?=^## )/m)?.[1];
    expect(section).toContain("test-classified files");
    expect(section).not.toContain("Source changed, no tests changed");
  });

  test("the changed paths use a numbered table inside the fold", async () => {
    const { status, stdout } = await shared([RANGE, "--human"]);
    expect(status).toBe(0);
    const section = stdout.match(/^## Where it changed\n([\s\S]*?)(?=^## )/m)?.[1];
    const fold = section?.match(/<details>[\s\S]*?<\/details>/)?.[0];
    expect(fold).toContain("| File | Where | + | − |");
    expect(fold).toMatch(/^_Table \d+\. Changed paths and hunk placements\._$/m);
  });

  test("an empty file breakdown leaves a statement with no empty fold", async () => {
    const { status, stdout } = await shared(["base..base", "--human"]);
    expect(status).toBe(0);
    const section = stdout.match(/^## Where it changed\n([\s\S]*?)(?=^## |$(?![\s\S]))/m)?.[1];
    expect(section).toBeDefined();
    expect(section).toContain("No files changed.");
    expect(section).not.toContain("<details>");
  });
});

describe("declarations named by composition (#131)", () => {
  type Evidence = {
    readonly result: Line | undefined;
    readonly markdown: unknown;
    readonly bodyOnlyMarkdown: string;
  };
  let fixture: Promise<Evidence> | undefined;

  function declarations(): Promise<Evidence> {
    fixture ??= runFixture();
    return fixture;
  }

  async function runFixture(): Promise<Evidence> {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "test-declarations-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(
        ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
        { env: ISOLATED_GIT_ENV },
      );
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }

    git("init", "-q");
    mkdirSync(join(dir, "tests"));
    mkdirSync(join(dir, "src"));
    const javascript = join(dir, "tests", "report.test.ts");
    writeFileSync(javascript, [
      "test('old name', () => {});",
      "test('unchanged', () => {});",
      "test('body only', () => { return 1; });",
      "",
    ].join("\n"));
    const unicode = join(dir, "tests", "unicode.test.ts");
    const unicodeBase = "const example = `one\u2028two`;\ntest('unchanged coordinate', () => {});\ntest('old coordinate', () => {});\n";
    writeFileSync(unicode, unicodeBase);
    git("add", ".");
    git("commit", "--no-gpg-sign", "-qm", "base declarations");
    const base = git("rev-parse", "HEAD");
    const bodyOnly = readFileSync(javascript, "utf8").replace("return 1", "return 2");
    writeFileSync(javascript, bodyOnly);
    git("commit", "--no-gpg-sign", "-qam", "change a body on the declaration line");
    const bodyHead = git("rev-parse", "HEAD");
    writeFileSync(javascript, [
      "test('new name', () => {});",
      "test('unchanged', () => {});",
      "describe('outer suite', () => {",
      "  describe(`inner suite`, () => {",
      String.raw`    it("a \"quoted\" name", () => {});`,
      "  });",
      "});",
      "// it('line comment', () => {});",
      "/*",
      "test('block comment', () => {});",
      "*/",
      "const example = `",
      "describe('string example', () => {});",
      "`;",
      "const description = \"test('prose', () => {})\";",
      "test(`dynamic ${description}`, () => {});",
      String.raw`const quote = /["']/;`,
      "describe('inline suite', () => { it('inline case', () => {}); });",
      "const nested = `${`",
      "it('nested template prose', () => {});",
      "`}`;",
      "test(",
      "  'multiline real test',",
      "  () => {},",
      ");",
      "test('body only', () => { return 2; });",
      "",
    ].join("\n"));
    writeFileSync(join(dir, "tests", "cases.rs"), [
      "#[test] fn same_line() {}",
      "#[test]",
      "fn two_lines() {}",
      "proptest! {",
      "    fn generated(n in 0u8..=9) { prop_assert!(n <= 9); }",
      "}",
      "fn helper() {}",
      "#[test] #[ignore] fn ignored_test() {}",
      "proptest! { #[test] fn compact_property(x in 0u8..9) { prop_assert!(x <= 9); } }",
      "#[test] fn test_café() {}",
      "#[test] fn 测试() {}",
      'const EXAMPLE: &std::ffi::CStr = cr#"',
      '"',
      "#[test] fn phantom() {}",
      '"',
      '"#;',
      "#[test]",
      "#[allow(",
      "    dead_code,",
      ")]",
      "fn attributed() {}",
      "#[",
      "    test",
      "]",
      "fn multiline_test_attribute() {}",
      "#[cfg(any(windows, unix))]",
      "fn ordinary_item() {}",
      "",
    ].join("\n"));
    writeFileSync(join(dir, "tests", "test_report.py"), [
      "def test_receipt():",
      "    pass",
      "# def test_comment():",
      "def helper():",
      "    '''",
      "def test_in_string():",
      "    '''",
      "",
    ].join("\n"));
    writeFileSync(join(dir, "tests", "syntax.test.tsx"), [
      "const example = <pre>",
      'test("JSX prose", () => {});',
      "</pre>;",
      "test(",
      "  /* first argument",
      "     with a documentation comment */",
      "  'comment before literal',",
      "  () => {},",
      ");",
      "",
    ].join("\n"));
    writeFileSync(unicode, unicodeBase.replace("old coordinate", "new coordinate"));
    writeFileSync(join(dir, "src", "inline.ts"), "test('source file', () => {});\n");
    git("add", ".");
    git("commit", "--no-gpg-sign", "-qm", "change declarations");

    const [run, bodyReport] = await Promise.all([
      cli([`${base}..HEAD`, "--no-fetch"], dir),
      cli([`${base}..${bodyHead}`, "--no-fetch", "--human"], dir),
    ]);
    expect(run.status).toBe(0);
    expect(bodyReport.status).toBe(0);
    const records = validateAll(run.stdout, "stdout");
    return {
      result: records.find((line) => line._schema.id === "footprint.composition"),
      markdown: receiptOf(records).find((line) => line._schema.id === "footprint.blast_radius")?.markdown,
      bodyOnlyMarkdown: bodyReport.stdout,
    };
  }

  test("quotes literal declarations from changed lines of classified test files", async () => {
    expect((await declarations()).result?.test_declarations).toMatchObject({
      added: [
        { path: "tests/cases.rs", name: "same_line", line: 1 },
        { path: "tests/cases.rs", name: "two_lines", line: 3 },
        { path: "tests/cases.rs", name: "generated", line: 5 },
        { path: "tests/cases.rs", name: "ignored_test", line: 8 },
        { path: "tests/cases.rs", name: "compact_property", line: 9 },
        { path: "tests/cases.rs", name: "test_café", line: 10 },
        { path: "tests/cases.rs", name: "测试", line: 11 },
        { path: "tests/cases.rs", name: "attributed", line: 21 },
        { path: "tests/cases.rs", name: "multiline_test_attribute", line: 25 },
        { path: "tests/report.test.ts", name: "new name", line: 1 },
        { path: "tests/report.test.ts", name: "outer suite", line: 3 },
        { path: "tests/report.test.ts", name: "inner suite", line: 4 },
        { path: "tests/report.test.ts", name: String.raw`a \"quoted\" name`, line: 5 },
        { path: "tests/report.test.ts", name: "inline suite", line: 18 },
        { path: "tests/report.test.ts", name: "inline case", line: 18 },
        { path: "tests/report.test.ts", name: "multiline real test", line: 23 },
        { path: "tests/report.test.ts", name: "body only", line: 26 },
        { path: "tests/syntax.test.tsx", name: "comment before literal", line: 7 },
        { path: "tests/test_report.py", name: "test_receipt", line: 1 },
        { path: "tests/unicode.test.ts", name: "new coordinate", line: 3 },
      ],
    });
  });

  test("ignores statement-shaped text in a nested template literal", async () => {
    const { result } = await declarations();
    expect(result?.test_declarations).toMatchObject({
      added: expect.not.arrayContaining([
        { path: "tests/report.test.ts", name: "nested template prose", line: 20 },
      ]),
    });
  });

  test("a renamed declaration appears on the removed side", async () => {
    expect((await declarations()).result?.test_declarations).toMatchObject({
      removed: [
        { path: "tests/report.test.ts", name: "old name", line: 1 },
        { path: "tests/report.test.ts", name: "body only", line: 3 },
        { path: "tests/unicode.test.ts", name: "old coordinate", line: 3 },
      ],
    });
  });

  test("reports recognized declarations with the receipt as the source of omitted rows", async () => {
    const { markdown } = await declarations();
    expect(markdown).toContain("## What it adds");
    expect(markdown).toContain("**Test declarations on changed lines** · 20 on added lines, 3 on removed lines.");
    expect(markdown).toContain("A declaration can appear on both sides.");
    expect(markdown).toContain("Added line `tests/cases.rs:1` names `same_line`.");
    expect(markdown).toContain("The receipt lists 13 more declarations.");
  });

  test("a body-only edit describes both changed lines without an addition heading", async () => {
    const { bodyOnlyMarkdown } = await declarations();
    expect(bodyOnlyMarkdown).toContain("## Changed test declarations");
    expect(bodyOnlyMarkdown).not.toContain("## What it adds");
    expect(bodyOnlyMarkdown).toContain("Added line `tests/report.test.ts:3` names `body only`.");
    expect(bodyOnlyMarkdown).toContain("Removed line `tests/report.test.ts:3` names `body only`.");
  });
});

describe("Where it changed uses measured hunk placements (#132)", () => {
  function comparison() {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "placement-report-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(
        ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
        { env: ISOLATED_GIT_ENV },
      );
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    git("init", "-q");
    return { dir, git };
  }

  function whereSection(markdown: string): string | undefined {
    return markdown.match(/^## Where it changed\n[\s\S]*?(?=^## |$(?![\s\S]))/m)?.[0];
  }

  test("places source, Markdown and configuration hunks in one folded table", async () => {
    const { dir, git } = comparison();
    mkdirSync(join(dir, "src"));
    function write(removed: string, limit: number): void {
      writeFileSync(join(dir, "README.md"), `## Configuration\n\nUse ${removed}.\n`);
      writeFileSync(join(dir, "settings.yaml"), `limits:\n  max: ${limit}\n`);
      writeFileSync(join(dir, "src", "service.ts"), `export function limit() {\n  return ${limit};\n}\n`);
      writeFileSync(join(dir, "src", "unknown.unrecognised"), `${removed}\n`);
      writeFileSync(join(dir, "CHANGELOG.md"), `${removed}\n`);
    }
    write("old", 1);
    git("add", ".");
    git("commit", "--no-gpg-sign", "-qm", "base placements");
    write("new", 2);
    git("commit", "--no-gpg-sign", "-qam", "change each placement kind");

    const { status, stdout } = await cli(["HEAD~..HEAD", "--human", "--no-fetch"], dir);
    expect(status).toBe(0);
    const where = whereSection(stdout);
    expect(where).toContain("<details>");
    expect(where).toContain("| File | Where | + | − |");
    expect(where).toMatch(/\| `README\.md` \| [^\n]*Configuration[^\n]* \| 1 \| 1 \|/);
    expect(where).toMatch(/\| `settings\.yaml` \| [^\n]*limits[^\n]*max[^\n]* \| 1 \| 1 \|/);
    expect(where).toMatch(/\| `src\/service\.ts` \| [^\n]*limit[^\n]* \| 1 \| 1 \|/);
    expect(where).toMatch(/\| `src\/unknown\.unrecognised` \| [^\n]*[Uu]nplaced[^\n]* \| 1 \| 1 \|/);
    expect(where).toMatch(/\| `CHANGELOG\.md` \| [^\n]* \| 1 \| 1 \|/);
    expect(where?.match(/^\| File \|/gm)).toHaveLength(1);
    expect(where).toMatch(/^_Table \d+\..+_$/m);
  });

  test("gives an unplaced reason without exposing the runner's temporary path", async () => {
    const { dir, git } = comparison();
    const path = join(dir, "location.ts");
    writeFileSync(path, "export function limit() { return 1; }\n");
    git("add", "location.ts");
    git("commit", "--no-gpg-sign", "-qm", "base function");
    writeFileSync(path, "export function limit() { return 2; }\n");
    git("commit", "--no-gpg-sign", "-qam", "change function");

    const temp = join(dir, "missing-parent", "tmp");
    const { status, stdout } = await cli(["HEAD~..HEAD", "--human", "--no-fetch"], dir, { TMPDIR: temp });
    expect(status).toBe(0);
    const where = whereSection(stdout);
    expect(where).not.toContain(temp);
    expect(where).toContain("Graft could not read the source outline.");
    expect(where).toMatch(/\| `location\.ts` \| [^\n]*Unplaced[^\n]* \| 1 \| 1 \|/);
  });

  test("distinguishes a YAML string key from integer and float keys with the same spelling", async () => {
    const { dir, git } = comparison();
    const path = join(dir, "typed.yaml");
    function document(value: string): string {
      return `1: ${value}\n"1": ${value}\n1.0: ${value}\n`;
    }
    writeFileSync(path, document("old"));
    git("add", "typed.yaml");
    git("commit", "--no-gpg-sign", "-qm", "base typed keys");
    writeFileSync(path, document("new"));
    git("commit", "--no-gpg-sign", "-qam", "change each typed key");

    const { status, stdout } = await cli(["HEAD~..HEAD", "--human", "--no-fetch"], dir);
    expect(status).toBe(0);
    const where = whereSection(stdout);
    const row = where?.match(/^\| `typed\.yaml` \| .+$/m)?.[0];
    expect(row).toContain("`1` (YAML integer key)");
    expect(row).toContain("`1` (YAML float key)");
    expect(row).toContain("<br>`1`<br>");
    expect(row).toMatch(/\| 3 \| 3 \|$/);
  });

  test("states how many hunk rows the report omits from a large measured file", async () => {
    const { dir, git } = comparison();
    const hunkCount = 240;
    const path = join(dir, "bulk.md");
    function document(value: string): string {
      return Array.from({ length: hunkCount }, (_, index) => `## Hunk ${index + 1}\n\nA ${value} line.\n`).join("\n");
    }
    writeFileSync(path, document("former"));
    git("add", "bulk.md");
    git("commit", "--no-gpg-sign", "-qm", "base sections");
    writeFileSync(path, document("revised"));
    git("commit", "--no-gpg-sign", "-qam", "change each section");

    const { status, stdout } = await cli(["HEAD~..HEAD", "--human", "--max-chars", "40960", "--no-fetch"], dir);
    expect(status).toBe(0);
    expect(stdout.length).toBeLessThanOrEqual(40960);
    const where = whereSection(stdout);
    const shown = where?.match(/^\| `bulk\.md` \|/gm)?.length ?? 0;
    const omitted = Number(where?.match(/(\d+) placement rows omitted/)?.[1]);
    expect(shown).toBeGreaterThan(0);
    expect(omitted).toBeGreaterThan(0);
    expect(shown + omitted).toBe(hunkCount);
  });
});

describe("workspace package call-site grouping (#138)", () => {
  test.each([
    {
      label: "Cargo members and excludes",
      manifests: {
        "Cargo.toml": '[workspace]\nmembers = ["crates/*"]\nexclude = ["crates/ignored"]\n'
          + '[workspace.dependencies]\nshared = { path = "support/shared" }\n',
        "crates/a/Cargo.toml": '[package]\nname = "alpha-core"\nversion = "0.1.0"\n'
          + '[dependencies]\nshared.workspace = true\n',
        "crates/b/Cargo.toml": '[package]\nname = "beta-core"\nversion = "0.1.0"\n',
        "crates/ignored/Cargo.toml": '[package]\nname = "ignored-crate"\nversion = "0.1.0"\n',
        "support/shared/Cargo.toml": '[package]\nname = "shared"\nversion = "0.1.0"\n',
      },
      files: { "crates/a/use.ts": "alpha-core", "crates/b/use.ts": "beta-core", "crates/ignored/use.ts": "crates", "support/shared/use.ts": "shared" },
      rule: "workspace_package_or_path_prefix",
    },
    {
      label: "pnpm globs and negative patterns",
      manifests: {
        "pnpm-workspace.yaml": 'packages:\n  - "apps/*"\n  - "!apps/excluded"\n  - "apps/{.explicit,web}"\n',
        "apps/web/package.json": '{"name":"@flight/web"}\n',
        "apps/docs/package.json": '{"name":"@flight/docs"}\n',
        "apps/excluded/package.json": '{"name":"@flight/excluded"}\n',
        "apps/.hidden/package.json": '{"name":"@flight/hidden"}\n',
        "apps/.explicit/package.json": '{"name":"@flight/explicit"}\n',
        "apps/collision/package.json": '{"name":"docs"}\n',
      },
      files: {
        "apps/web/use.ts": "@flight/web",
        "apps/docs/use.ts": "@flight/docs",
        "apps/excluded/use.ts": "apps",
        "apps/.hidden/use.ts": "apps",
        "apps/.explicit/use.ts": "@flight/explicit",
        "apps/collision/use.ts": "docs (apps/collision)",
        "docs/use.ts": "docs",
      },
      rule: "workspace_package_or_path_prefix",
    },
    {
      label: "npm nested membership and a named root package",
      manifests: {
        "package.json": '{"name":"flight-root","workspaces":{"packages":["packages/*","packages/a/plugins/*"]}}\n',
        "packages/a/package.json": '{"name":"flight-a"}\n',
        "packages/a/plugins/b/package.json": '{"name":"flight-plugin"}\n',
      },
      files: {
        "root-use.ts": "flight-root",
        "packages/a/use.ts": "flight-a",
        "packages/a/plugins/b/use.ts": "flight-plugin",
      },
      rule: "workspace_package_or_path_prefix",
    },
    {
      label: "no workspace falls back even when a root manifest names a package",
      manifests: { "package.json": '{"name":"plain-project"}\n' },
      files: { "root-use.ts": "(unassigned)", "src/use.ts": "src" },
      rule: "path_prefix",
    },
    {
      label: "unreadable workspace layout keeps fallback evidence",
      manifests: { "Cargo.toml": "[workspace\n" },
      files: { "crates/a/use.ts": "crates" },
      rule: "path_prefix",
      unavailable: [{ path: "Cargo.toml", reason: "The manifest's workspace fields could not be decoded." }],
    },
  ])("places lexical matches by package under $label", async ({ manifests, files, rule, unavailable }) => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "workspace-systems-"));
    function git(...args: string[]): void {
      const result = Bun.spawnSync(
        ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
        { env: ISOLATED_GIT_ENV },
      );
      if (!result.success) throw Error(result.stderr.toString());
    }
    function write(path: string, text: string): void {
      const file = join(dir, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, text);
    }
    git("init", "-q");
    for (const [path, text] of Object.entries(manifests)) write(path, text);
    for (const path of Object.keys(files)) write(path, "workspaceMarker();\n");
    git("add", ".");
    git("commit", "--no-gpg-sign", "-qm", "base workspace");
    write("src/api.ts", "export function workspaceMarker() {}\n");
    git("add", ".");
    git("commit", "--no-gpg-sign", "-qm", "export marker");

    const { status, stdout } = await cli(["HEAD~..HEAD", "--no-fetch"], dir);
    expect(status).toBe(0);
    const result = validateAll(stdout, "stdout").find((record) => record._schema.id === "footprint.blast_radius");
    expect(result?.exports).toMatchObject({
      call_site_systems: { rule, ...(unavailable === undefined ? {} : { unavailable_workspace_manifests: unavailable }) },
      added: [
        {
          symbol: "workspaceMarker",
          call_sites: expect.arrayContaining(Object.entries(files).map(([file, system]) =>
            expect.objectContaining({ file, system }))),
        },
      ],
    });
  });
});

describe("the CLI speaks the Parley output protocol", () => {
  test("comment startup emits gh.not_found when gh is absent from PATH", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "comment-without-gh-"));
    const path = join(dir, "report.md");
    writeFileSync(path, "# Footprint\n\nA saved report.\n");
    const tools = join(dir, "bin");
    mkdirSync(tools);
    const { status, stderr } = await cli([
      "comment", "7", "--report", path, "--change", "First report", "--reason", "Review",
    ], dir, { PATH: tools, FOOTPRINT_GH: "" });
    expect(status).toBe(2);
    expect(validateAll(stderr, "stderr").find((line) => line.event === "error")?.code).toBe("gh.not_found");
  });

  test("report provenance uses the pinned head for two-dot and three-dot ranges", async () => {
    const head = Bun.spawnSync(["git", "rev-parse", "signature"], { cwd: REPO, env: ISOLATED_GIT_ENV }).stdout.toString().trim();
    const digestBefore = await shared([RANGE]);
    const reports = await Promise.all([shared([RANGE, "--human"]), shared([RANGE.replace("..", "..."), "--human"])]);
    for (const result of reports) {
      expect(result.status).toBe(0);
      const top = result.stdout.split("<details>", 1)[0];
      expect(top).toContain("Evaluated head `" + head + "`");
      expect(top).toMatch(/· `\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z`/);
    }
    const composition = validateAll(digestBefore.stdout, "stdout").find(({ event, _schema }) =>
      event === "result" && _schema.id === "footprint.composition");
    expect(composition).toBeDefined();
    expect(composition).not.toHaveProperty("evaluated_at");
  });

  test("a real range validates line by line and closes with end", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    validateAll(r.stderr, "stderr");
    expect(out[0]).toMatchObject({ event: "run", seq: 0, tool: "footprint" });
    expect(out.at(-1)).toMatchObject({ event: "end", status: 0 });
    const result = out.find((o) => o.event === "result") as Line & { composition: { files: number; byCategory: { added: number; removed: number }[]; added: number; removed: number }; structural: { available: boolean }; digest: string };
    expect(result._schema).toEqual({ id: "footprint.composition", version: "1.7.0" });
    expect(result.composition.byCategory.reduce((n, c) => n + c.added + c.removed, 0)).toBe(result.composition.added + result.composition.removed);
    expect(typeof result.structural.available).toBe("boolean");
    const hunk = { base: { start: 2, count: 2 }, head: { start: 2, count: 2 }, side: "base" };
    const placements = result.hunk_placements as { outline_budget: number; files: Array<{ path: string; hunks: unknown }> };
    expect(placements.outline_budget).toBe(24);
    const renderHunks = placements.files.find((file) => file.path === "src/render.ts")?.hunks;
    expect(renderHunks).toMatchObject([hunk]);
    if (process.env.FOOTPRINT_REQUIRE_GRAFT === "1") {
      expect(renderHunks).toEqual([{ ...hunk, placement: { kind: "symbol", name: "render", symbol_kind: "function" } }]);
      expect(readdirSync(r.tempDir).filter((name) => name.startsWith("footprint-outline-"))).toEqual([]);
    }
    const receipt = receiptOf(out);
    expect(receipt[0]!.event).toBe("receipt.head");
    expect(receipt.at(-1)).toMatchObject({ event: "end", status: 0 });
    expect(receipt.some((o) => o.event === "receipt.step" && /compare/.test(String(o.decision)))).toBe(true);
    expect(receipt.some((o) => o.event === "result" && Array.isArray(o.files))).toBe(true);
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("removes source outlines when gh cannot list pull requests", async () => {
    const bin = mkdtempSync(join(OUTLINE_SCRATCH, "bin-"));
    symlinkSync(join(BIN, "git"), join(bin, "git"));
    symlinkSync(join(BIN, "node"), join(bin, "node"));
    const gh = join(bin, "gh");
    writeFileSync(gh, "#!/bin/sh\nexit 1\n");
    chmodSync(gh, 0o755);
    const r = await cli([RANGE], REPO, { PATH: bin });
    expect(r.status).toBe(0);
    const records = validateAll(r.stdout, "stdout");
    expect(records.find((record) => record._schema.id === "footprint.composition")?.hunk_placements).toMatchObject({ outlines_run: 3 });
    expect(records.find((record) => record._schema.id === "footprint.overlap")?.overlap).toMatchObject({ available: false });
    expect(readdirSync(r.tempDir).filter((name) => name.startsWith("footprint-outline-"))).toEqual([]);
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("keeps Git hunk ranges when Graft cannot create its temporary directory", async () => {
    const tmpFile = join(OUTLINE_SCRATCH, "not-a-directory");
    writeFileSync(tmpFile, "");
    const r = await cli([RANGE], REPO, { TMPDIR: tmpFile });
    expect(r.status).toBe(0);
    const records = validateAll(r.stdout, "stdout");
    const composition = records.find((record) => record._schema.id === "footprint.composition");
    const placements = composition?.hunk_placements as { files: Array<{ path: string; hunks: unknown }> };
    expect(placements.files.find((file) => file.path === "src/render.ts")?.hunks).toMatchObject([{
      base: { start: 2, count: 2 },
      head: { start: 2, count: 2 },
      side: "base",
      placement: { kind: "unplaced", code: "graft.outline_failed" },
    }]);
  });

  test("pins the omitted base to HEAD for two-dot and three-dot ranges", async () => {
    const [explicit, omitted] = await Promise.all([shared(["HEAD..base"]), shared(["..base"])]);
    const readComposition = (r: Run) => {
      expect(r.status).toBe(0);
      return validateAll(r.stdout, "stdout").find((record) => record._schema.id === "footprint.composition")?.hunk_placements;
    };
    expect(readComposition(omitted)).toEqual(readComposition(explicit));
    const triple = await shared(["...signature"]);
    const threeDotPlacement = readComposition(triple) as { base_commit: string; head_commit: string; files: unknown[] };
    expect(threeDotPlacement).toMatchObject({ files: [] });
    expect(threeDotPlacement.base_commit).toBe(threeDotPlacement.head_commit);
    const resolved = receiptOf(validateAll(triple.stdout, "stdout"))[0]?.resolved;
    const explicitHead = receiptOf(validateAll(explicit.stdout, "stdout"))[0]?.resolved as { base_commit: string };
    expect(explicitHead.base_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(resolved).toMatchObject({ range: "...signature", base_commit: explicitHead.base_commit });
    expect(threeDotPlacement.base_commit).not.toBe(explicitHead.base_commit);
  });

  test("source hunk ranges use zero context and literal matching under Git environment overrides", async () => {
    const settings: readonly Readonly<Record<string, string>>[] = [
      { GIT_DIFF_OPTS: "--unified=3" },
      { GIT_LITERAL_PATHSPECS: "1" },
    ];
    for (const environment of settings) {
      const r = await cli([RANGE], REPO, environment);
      expect(r.status).toBe(0);
      const result = validateAll(r.stdout, "stdout").find((record) => record._schema.id === "footprint.composition");
      const placements = result?.hunk_placements as { files: Array<{ path: string; hunks: unknown }> };
      expect(placements.files.find((file) => file.path === "src/render.ts")?.hunks).toMatchObject([{
        base: { start: 2, count: 2 }, head: { start: 2, count: 2 }, side: "base",
      }]);
    }
  });

  test("configuration hunk output reads both commits and carries the dependency badge", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "config-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    git("init", "-q");
    const manifest = join(dir, "package.json");
    const yaml = join(dir, "settings.yaml");
    const readme = join(dir, "README.md");
    writeFileSync(manifest, '{\n  "dependencies": {\n    "alpha": "1.0.0"\n  }\n}\n');
    writeFileSync(yaml, "1: 9007199254740992\n1.0: old\n");
    writeFileSync(readme, "## Dependencies\n\nOld version.\n");
    git("add", "package.json", "settings.yaml", "README.md");
    git("commit", "--no-gpg-sign", "-qm", "add manifest");
    const base = git("rev-parse", "HEAD");
    writeFileSync(manifest, '{\n  "dependencies": {\n    "alpha": "2.0.0"\n  }\n}\n');
    writeFileSync(yaml, "1: 9007199254740993\n1.0: new\n");
    writeFileSync(readme, "## Dependencies\n\nNew version.\n");
    git("commit", "--no-gpg-sign", "-qam", "bump dependency");
    const head = git("rev-parse", "HEAD");
    writeFileSync(manifest, '{"dependencies":{"alpha":"uncommitted"}}\n');

    const r = await cli([`${base}..${head}`, "--no-fetch"], dir);
    expect(r.status).toBe(0);
    const lines = validateAll(r.stdout, "stdout");
    const result = lines.find((record) => record._schema.id === "footprint.composition");
    expect(result?.gut_check).toMatchObject({ flags: expect.arrayContaining(["⬆️ Dependency bump"]) });
    expect(result?.markdown_placements).toMatchObject({
      base_commit: base, head_commit: head,
      files: [{ path: "README.md", hunks: [{
        base: { start: 3, count: 1 }, head: { start: 3, count: 1 },
        locations: [{ kind: "heading", path: ["Dependencies"], line: 1, new: false }],
      }] }],
    });
    expect(result?.config_placements).toMatchObject({
      base_commit: base, head_commit: head,
      files: [
        { path: "package.json", format: "json", status: "parsed", hunks: [{
          base: { start: 3, count: 1 }, head: { start: 3, count: 1 },
          edits: [{ path: ["dependencies", "alpha"], dependency_bump: true,
            before: { kind: "value", value: "1.0.0" }, after: { kind: "value", value: "2.0.0" } }],
        }] },
        { path: "settings.yaml", format: "yaml", status: "parsed", hunks: [{
          base: { start: 1, count: 2 }, head: { start: 1, count: 2 },
          edits: [
            { path: [{ kind: "yaml_key", value: 1 }], dependency_bump: false,
              before: { kind: "number", decimal: "9007199254740992" }, after: { kind: "number", decimal: "9007199254740993" } },
            { path: [{ kind: "yaml_key", value: 1, yaml_type: "float" }], dependency_bump: false,
              before: { kind: "value", value: "old" }, after: { kind: "value", value: "new" } },
          ],
        }] },
      ],
    });
    expect(receiptOf(lines).find((record) => record._schema.id === "footprint.composition")?.markdown).toContain("⬆️ Dependency bump");
  });


  describe("merged target overlap", () => {
    let history: ReturnType<typeof mergedHistory> | undefined;

    async function mergedHistory() {
      const dir = mkdtempSync(join(OUTLINE_SCRATCH, "merged-target-"));
      function git(...args: string[]): string {
        const result = Bun.spawnSync(
          ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
          { env: ISOLATED_GIT_ENV },
        );
        if (!result.success) throw Error(result.stderr.toString());
        return result.stdout.toString().trim();
      }
      const { main: base, heads } = await importHistory(dir, {
        "a.txt": "base\n", "b.txt": "base\n", "other.txt": "base\n", "module.ts": "export const value = 0;\n",
      }, {
        candidate: { files: { "a.txt": "candidate a\n", "b.txt": "candidate b\n", "module.ts": "export const value = 1;\n" } },
        ordinary: { files: { "a.txt": "main a\n" }, message: "ordinary branch" },
        mergeOrdinary: { ref: "main", merges: ["ordinary"], files: { "a.txt": "main a\n" }, message: "merge ordinary" },
        irrelevant: { from: "mergeOrdinary", files: { "other.txt": "unrelated\n" }, message: "unrelated branch" },
        mergeUnrelated: { ref: "main", from: "mergeOrdinary", merges: ["irrelevant"], files: { "other.txt": "unrelated\n" }, message: "merge unrelated" },
        squashed: { from: "mergeUnrelated", files: { "b.txt": "main b\n" }, message: "squash source" },
        squash: { ref: "main", from: "mergeUnrelated", files: { "b.txt": "main b\n" }, message: "squash without a PR number in the subject" },
        direct: { ref: "main", from: "squash", files: { "b.txt": "direct push\n" }, message: "direct push" },
        crowded: { files: { "a.txt": null, "a.txt/child": "first\n" }, message: "replace the file with a directory" },
        ...Object.fromEntries(Array.from({ length: 66 }, (_, index) => [`child-${index}`, {
          ref: "crowded", from: index === 0 ? "crowded" : `child-${index - 1}`, files: { "a.txt/child": `${index}\n` }, message: "child-only change",
        }])),
      });
      const head = heads.candidate!;
      const ordinary = heads.mergeOrdinary!;
      const unrelated = heads.mergeUnrelated!;
      const squash = heads.squash!;
      const direct = heads.direct!;
      const crowded = heads.crowded!;
      git("remote", "add", "origin", "https://github.com/example/project.git");
      git("update-ref", "refs/remotes/origin/main", direct);
      git("branch", "--track", "integration", "origin/main");
      git("remote", "add", "foreign", "https://github.com/other/project.git");
      git("update-ref", "refs/remotes/foreign/release", direct);
      return { dir, base, head, ordinary, unrelated, squash, direct, crowded };
    }

    function association(commit: string | null, number: number, branch = "main") {
      return { number, merged_at: "2026-11-01T12:00:00Z", merge_commit_sha: commit,
        base: { ref: branch, repo: { full_name: "example/project" } } };
    }

    async function measure(options: { target?: string; rateLimited?: boolean; secondListRate?: boolean; repoRate?: boolean; missingIntegration?: boolean; moveCheckout?: boolean; ordinaryRate?: boolean; roles?: boolean } = {}) {
      const repo = await (options.moveCheckout ? mergedHistory() : history ??= mergedHistory());
      const tools = mkdtempSync(join(OUTLINE_SCRATCH, "merged-gh-"));
      for (const tool of ["git", "node"]) symlinkSync(join(BIN, tool), join(tools, tool));
      symlinkSync(process.execPath, join(tools, "bun"));
      symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
      const state = join(tools, "state.json");
      const endpoint = (commit: string) => `repos/{owner}/{repo}/commits/${commit}/pulls?per_page=100`;
      writeFileSync(state, JSON.stringify({
        login: "fixture", head: repo.head, pr: 100, comments: [], calls: [], pulls: [],
        ...(options.secondListRate ? { limitOpenListingAt: 2 } : {}),
        ...(options.repoRate ? {
          pulls: [{ number: 80, title: "missing local head", isDraft: false, headRefOid: "c".repeat(40), headRefName: "peer", baseRefName: "main", baseRefOid: repo.base, isCrossRepository: false }],
          files: { 80: ["module.ts"] },
          fail: { "repo view --json nameWithOwner,url": { err: "API rate limit exceeded" } },
        } : {}),
        ...(options.moveCheckout ? { checkoutOnFirstList: "candidate" } : {}),
        repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
        api: {
          [endpoint(repo.ordinary)]: options.ordinaryRate ? { err: "API rate limit exceeded", code: 1 } :
            { out: JSON.stringify([association(repo.ordinary, 41)]) },
          [endpoint(repo.unrelated)]: { out: JSON.stringify([association(repo.unrelated, 42)]) },
          [endpoint(repo.squash)]: options.rateLimited ? { err: "API rate limit exceeded", code: 1 } :
            { out: JSON.stringify([association(options.missingIntegration ? null : repo.squash, 43)]) },
          [endpoint(repo.direct)]: { out: "[]" },
          [endpoint(repo.crowded)]: { out: JSON.stringify([association(repo.crowded, 44, "crowded")]) },
          ...(options.roles ? {
            "graphql:41": {
              err: "gh: reviewer metadata unavailable",
              code: 1,
              out: JSON.stringify({
                errors: [{ path: ["repository", "pullRequest", "reviewRequests"], message: "unavailable" }],
                data: { repository: { pullRequest: {
                  bodyHTML: "", author: { login: "historical-author" }, reviewRequests: null, closingIssuesReferences: null,
                } } },
              }),
            },
            "graphql:43": { out: JSON.stringify({ data: { repository: { pullRequest: {
              bodyHTML: "", author: null,
              reviewRequests: {
                nodes: [{ requestedReviewer: { __typename: "EnterpriseTeam", combinedSlug: "enterprise/core" } }],
                pageInfo: { hasNextPage: false },
              },
              closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
            } } } }) },
          } : {}),
        },
      }));
      const run = await cli([`${repo.base}..${repo.head}`, "--target", options.target ?? "main", "--no-fetch"], repo.dir, { PATH: tools, FAKE_GH_STATE: state });
      expect(run.status).toBe(0);
      const lines = validateAll(run.stdout, "stdout");
      const record = lines.find((line) => line._schema.id === "footprint.overlap");
      const markdown = receiptOf(lines).find((line) => line._schema.id === "footprint.overlap")?.markdown;
      const calls = (JSON.parse(readFileSync(state, "utf8")) as { calls: { args: string[] }[] }).calls;
      const commitCalls = calls.flatMap(({ args }) => args.filter((arg) => arg.includes("/commits/")));
      return { repo, record, markdown, calls: commitCalls, apiCalls: calls.filter(({ args }) => args[0] === "api"), endpoint };
    }

    test("lists shared paths for merges and squash merges without including unrelated work or direct pushes", async () => {
      const { repo, record, markdown, calls, endpoint } = await measure();
      expect(record?.merged_since_base).toMatchObject({
        status: "complete", merge_base: repo.base, target_commit: repo.direct,
        pull_requests: [{ number: 43, shared_files: ["b.txt"] }, { number: 41, shared_files: ["a.txt"] }],
      });
      expect(calls).toEqual([endpoint(repo.direct), endpoint(repo.squash), endpoint(repo.ordinary)]);
      expect(markdown).toContain("#43");
      expect(markdown).toContain("#41");
      expect(markdown).not.toContain("#42");
    });

    test("retains measured pull roles when another metadata field is unavailable", async () => {
      const { record, markdown } = await measure({ roles: true });
      expect(record?.pull_contacts).toMatchObject({
        pull_requests: [
          { number: 41, relations: ["merged"], author: "historical-author", requested_reviewers: null },
          { number: 43, relations: ["merged"], author: null, requested_reviewers: [{ kind: "team", name: "enterprise/core" }] },
        ],
      });
      expect(markdown).toContain("`historical-author` | Unavailable");
      expect(markdown).toContain("Unavailable | `enterprise/core` (team)");
    });

    test("states a rate limit and makes no further commit lookups", async () => {
      const { repo, record, markdown, calls, endpoint } = await measure({ rateLimited: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "partial", pull_requests: [], reason: { code: "gh.rate_limited" },
      });
      expect(calls).toEqual([endpoint(repo.direct), endpoint(repo.squash)]);
      expect(markdown).toContain("rate limit");
    });

    test("uses the verified upstream branch of a configured local target alias", async () => {
      const { repo, record, markdown } = await measure({ target: "integration" });
      expect(record?.merged_since_base).toMatchObject({
        status: "complete", target_branch: "main", target_commit: repo.direct,
        pull_requests: [{ number: 43 }, { number: 41 }],
      });
      expect(markdown).toContain("integration");
      expect(markdown).toContain(repo.direct);
    });

    test("does not attribute a foreign named target to the current GitHub repository", async () => {
      const { record, calls } = await measure({ target: "refs/remotes/foreign/release" });
      expect(record?.merged_since_base).toMatchObject({
        status: "unavailable", pull_requests: [], reason: { code: "gh.target_unconfirmed" },
      });
      expect(calls).toEqual([]);
    });

    test("pins the symbolic target before the checkout changes during GitHub reads", async () => {
      const { repo, record } = await measure({ target: "HEAD", moveCheckout: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "complete", target_branch: "main", target_commit: repo.direct,
        pull_requests: [{ number: 43 }, { number: 41 }],
      });
    });

    test("does not hide an exact shared path below unrelated descendant-only history", async () => {
      const { repo, record, calls, endpoint } = await measure({ target: "crowded" });
      expect(record?.merged_since_base).toMatchObject({
        status: "complete", pull_requests: [{ number: 44, shared_files: ["a.txt"] }],
      });
      expect(calls).toEqual([endpoint(repo.crowded)]);
    });

    test("carries the second open listing rate limit into merged overlap", async () => {
      const { record, calls } = await measure({ secondListRate: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "unavailable", pull_requests: [], reason: { code: "gh.rate_limited" },
      });
      expect(calls).toEqual([]);
    });

    test("a metadata rate limit stops symbol and merged REST calls in one run", async () => {
      const { record, apiCalls } = await measure({ repoRate: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "unavailable", reason: { code: "gh.rate_limited" },
      });
      expect(apiCalls).toEqual([]);
    });

    test("states an earlier integration limitation and the rate limit that stops the scan", async () => {
      const { record, markdown } = await measure({ missingIntegration: true, ordinaryRate: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "partial", pull_requests: [], reason: { code: "gh.rate_limited" },
      });
      expect(markdown).toContain("rate limit");
      expect(markdown).toContain("GitHub did not give a verified integration commit for #43.");
    });

    test("states that a merged association has no verified integration commit", async () => {
      const { record } = await measure({ missingIntegration: true });
      expect(record?.merged_since_base).toMatchObject({
        status: "partial", pull_requests: [{ number: 41 }], reason: { code: "gh.integration_unavailable" },
      });
    });
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("target identifier matches come from the pinned target tree when added lines match", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "target-identifier-matches-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(
        ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
        { env: ISOLATED_GIT_ENV },
      );
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    function commit(message: string): string {
      git("add", ".");
      git("commit", "--no-gpg-sign", "-qm", message);
      return git("rev-parse", "HEAD");
    }

    git("init", "-qb", "main");
    git("remote", "add", "origin", "https://github.com/example/footprint-fixture.git");
    git("config", "branch.main.remote", "origin");
    git("config", "branch.main.merge", "refs/heads/main");
    mkdirSync(join(dir, "src"));
    const decoder = join(dir, "src/decoder.ts");
    const oldLine = 'export function decode(data: string): string { return data; }\n';
    const newLine = 'export function decode(data: string, width?: number): string { return data.slice(0, width); }\n';
    const obsolete = "// obsolete\n";
    writeFileSync(decoder, obsolete + oldLine);
    const base = commit("seed decoder");

    git("switch", "-qc", "candidate");
    writeFileSync(decoder, newLine);
    const candidate = commit("remove the old note and change decoder");

    git("switch", "-q", "main");
    writeFileSync(decoder, obsolete + newLine);
    writeFileSync(join(dir, "src/recovery.ts"), 'import { decode } from "./decoder";\nexport const recovery = decode("from target");\n');
    writeFileSync(join(dir, "src/target.dat"), "\0decode\n");
    writeFileSync(join(dir, "target-note.txt"), "decode appears outside the invocation directory\n");
    const target = commit("add the signature and target-only recovery");
    git("update-ref", "refs/remotes/origin/main", target);

    git("switch", "-q", "candidate");
    writeFileSync(join(dir, "src/worktree.ts"), 'import { decode } from "./decoder";\nexport const worktree = decode("from checkout");\n');
    commit("add a checkout-only use");
    writeFileSync(join(dir, ".gitattributes"), "src/recovery.ts -diff\n");

    const run = await cli([`${base}..${candidate}`, "--target", "main", "--no-fetch"], dir);
    expect(run.status).toBe(0);
    const records = validateAll(run.stdout, "stdout");
    const blast = records.find((record) => record._schema.id === "footprint.blast_radius");
    expect(blast?.target_identifier_matches).toMatchObject({
      target_commit: target,
      status: "available",
      symbols: [{ symbol: "decode", matches: [
        { file: "src/decoder.ts", line: 2 },
        { file: "src/recovery.ts", line: 1 },
        { file: "src/recovery.ts", line: 2 },
        { file: "target-note.txt", line: 1 },
      ] }],
    });
    const nested = await cli([`${base}..${candidate}`, "--target", "main", "--no-fetch"], join(dir, "src"));
    expect(nested.status).toBe(0);
    expect(validateAll(nested.stdout, "stdout").find((record) => record._schema.id === "footprint.blast_radius")?.target_identifier_matches)
      .toEqual(blast?.target_identifier_matches);
    const receipts = receiptOf(records);
    const report = receipts.find((record) => record._schema.id === "footprint.blast_radius")?.markdown;
    expect(report).toContain(`https://github.com/example/footprint-fixture/blob/${target}/src/recovery.ts#L2`);
    expect(report).not.toContain(`/blob/${candidate}/src/recovery.ts`);
    const composition = receipts.find((record) => record._schema.id === "footprint.composition")?.markdown;
    expect(composition).toContain("Added lines found on target");
    expect(composition).not.toContain("Already on");

    const partial = await cli([`${base}..${candidate}`, "--target", base, "--no-fetch"], dir);
    expect(partial.status).toBe(0);
    expect(validateAll(partial.stdout, "stdout").find((record) => record._schema.id === "footprint.blast_radius")?.target_identifier_matches).toBeUndefined();

    git("switch", "-qc", "many-target-matches", target);
    writeFileSync(join(dir, "src/pre-recovery.ts"), "// decode\n".repeat(2_005));
    const crowded = commit("add more candidate matches than the scan budget");
    const bounded = await cli([`${base}..${candidate}`, "--target", crowded, "--no-fetch"], dir);
    expect(bounded.status).toBe(0);
    const boundedRecords = validateAll(bounded.stdout, "stdout");
    const boundedBlast = boundedRecords.find((record) => record._schema.id === "footprint.blast_radius");
    expect(boundedBlast?.target_identifier_matches).toMatchObject({
      target_commit: crowded, status: "partial", reason: { code: "git.target_identifiers_match_budget" },
      symbols: [{ symbol: "decode", matches: expect.any(Array) }],
    });
    expect(boundedBlast?.target_identifier_matches).toMatchObject({
      symbols: [{ matches: expect.not.arrayContaining([{ file: "src/recovery.ts", line: 1 }]) }],
    });

    git("switch", "-qc", "no-identifier", base);
    writeFileSync(decoder, "// replacement marker\n");
    const replacement = commit("remove the export and add a marker");
    const zero = await cli([`${base}..${replacement}`, "--target", replacement, "--no-fetch"], dir);
    expect(zero.status).toBe(0);
    const zeroRecords = validateAll(zero.stdout, "stdout");
    expect(zeroRecords.find((record) => record._schema.id === "footprint.blast_radius")?.target_identifier_matches).toMatchObject({
      target_commit: replacement, status: "available", symbols: [{ symbol: "decode", matches: [] }],
    });

    git("switch", "-qc", "deletion-only", base);
    git("rm", "src/decoder.ts");
    const deletion = commit("delete decoder without adding lines");
    const deletionRun = await cli([`${base}..${deletion}`, "--target", deletion, "--no-fetch"], dir);
    expect(deletionRun.status).toBe(0);
    const deletionRecords = validateAll(deletionRun.stdout, "stdout");
    expect(deletionRecords.find((record) => record._schema.id === "footprint.blast_radius")?.target_identifier_matches).toBeUndefined();
    expect(receiptOf(deletionRecords).find((record) => record._schema.id === "footprint.composition")?.markdown).not.toContain("Added lines found on target");
  });

  describe("target containment", () => {
    let fixture: ReturnType<typeof targetHistory> | undefined;

    async function targetHistory() {
      const dir = mkdtempSync(join(OUTLINE_SCRATCH, "target-containment-"));
      function git(...args: string[]): string {
        const result = Bun.spawnSync(
          ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args],
          { env: ISOLATED_GIT_ENV },
        );
        if (!result.success) throw Error(result.stderr.toString());
        return result.stdout.toString().trim();
      }

      const header = "original heading\n";
      const headA = "first\nrepeat\nrepeat\n";
      const headB = "  keep indentation\n";
      const headFiles = { "a.txt": header + headA, "b.txt": header + headB };
      const landed = { ...headFiles, "a.txt": header + "target note\nfirst\nrepeat\nanother note\nrepeat\n" };
      const later = { ...headFiles, "a.txt": header + "later edit\nfirst\nrepeat\nanother note\nrepeat\n" };
      const { main: comparisonBase, heads } = await importHistory(
        dir,
        {
          "a.txt": header, "b.txt": header, "empty.txt": "",
        }, {
          candidate: { files: headFiles, message: "implement candidate" },
          "mixed-change": { files: { ...headFiles, "a.txt": headA }, message: "add text and remove an old line" },
          "deletion-only": { files: { "a.txt": "" }, message: "remove an old line" },
          "inline-tests": { files: {
            "inline.ts": 'import { test } from "bun:test";\ntest("inline case", () => {});\n',
          }, message: "add an inline test to a source file" },
          landed: { files: landed, message: "implement with extra lines" },
          mergeLanded: { ref: "main", merges: ["landed"], files: landed, message: "Merge pull request #42 from example/landed" },
          later: { from: "mergeLanded", files: later, message: "adjust target notes" },
          mergeLater: { ref: "main", from: "mergeLanded", merges: ["later"], files: later, message: "Merge pull request #88 from example/later" },
          "repeat-on-main": { from: "mergeLater", files: { "b.txt": header + headB + headB }, message: "add a second copy of a line already on main" },
          "empty-deletion": { files: { "empty.txt": null }, message: "remove the empty path" },
          missing: { files: { ...headFiles, "b.txt": null, "empty.txt": null }, message: "the second path and the empty path were removed" },
          partial: { files: { ...headFiles, "b.txt": header + " keep indentation\n" }, message: "the second path has different indentation" },
          reordered: { files: { ...headFiles, "a.txt": header + "repeat\nfirst\nrepeat\n" }, message: "the first path lost one repeat" },
        },
        { checkout: "reordered" },
      );
      const head = heads.candidate!;
      const target = heads.mergeLater!;
      const partial = heads.partial!;
      git("branch", "comment", target);

      // Build raw Git tree paths through the index so the host filesystem need not allow them.
      function rawCommit(name: string, paths: readonly Uint8Array[]) {
        const index = join(dir, ".git", `index-${name}`);
        function indexed(args: readonly string[], stdin?: Uint8Array): string {
          const result = Bun.spawnSync(
            ["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args],
            { env: { ...ISOLATED_GIT_ENV, GIT_INDEX_FILE: index }, ...(stdin === undefined ? {} : { stdin }) },
          );
          if (!result.success) throw Error(result.stderr.toString());
          return result.stdout.toString().trim();
        }
        indexed(["read-tree", comparisonBase]);
        const blob = indexed(["hash-object", "-w", "--stdin"], Buffer.from("match this line\n"));
        const entries = paths.flatMap((path) => [Buffer.from(`100644 ${blob}\t`), path, Buffer.from([0])]);
        indexed(["update-index", "-z", "--index-info"], Buffer.concat(entries));
        const tree = indexed(["write-tree"]);
        git("branch", name, indexed(["commit-tree", tree, "-p", comparisonBase, "-m", name]));
      }
      const valid = Buffer.from("x\uFFFD.txt");
      const invalid = Buffer.from([0x78, 0x80, 0x2e, 0x74, 0x78, 0x74]);
      rawCommit("raw-head", [valid, invalid]);
      rawCommit("raw-target", [valid]);
      const distinct = Buffer.from("distinct\uFFFD.txt");
      rawCommit("raw-distinct-head", [distinct, invalid]);
      rawCommit("raw-distinct-target", [distinct]);

      // Compare committed content even when a third version is checked out or modified locally.
      writeFileSync(join(dir, "b.txt"), "working tree only\n");
      return { dir, comparisonBase, head, target, partial };
    }

    async function fromRange(range: string, target?: string) {
      const repo = await (fixture ??= targetHistory());
      const args = [range, "--no-fetch"];
      if (target !== undefined) args.push("--target", target);
      const run = await cli(args, repo.dir);
      if (run.status !== 0) throw Error(run.stdout + run.stderr);
      const lines = validateAll(run.stdout, "stdout");
      return {
        result: lines.find((record) => record._schema.id === "footprint.composition"),
        markdown: receiptOf(lines).find((record) => record._schema.id === "footprint.composition")?.markdown,
      };
    }

    test("measures the target tip while deriving added lines from the merge base", async () => {
      const repo = await (fixture ??= targetHistory());
      const { result, markdown } = await fromRange("main...candidate");
      expect(result?.target_containment).toMatchObject({
        target_ref: "main",
        target_commit: repo.target,
        status: "contained",
        contained_files: ["a.txt", "b.txt"],
        merged_pull_requests: [42],
      });
      expect(markdown).toContain("🔁 Added lines found on target");
      expect(markdown).toContain("#42");
      expect(markdown).not.toContain("#88");
    });

    test("attributes existing added text when the target is also the comparison base", async () => {
      const { result } = await fromRange("main..repeat-on-main");
      expect(result?.target_containment).toMatchObject({
        status: "contained", contained_files: ["b.txt"], merged_pull_requests: [42],
      });
    });

    test("accepts an integration target apart from the range's comparison base", async () => {
      const repo = await (fixture ??= targetHistory());
      const { result } = await fromRange(`${repo.comparisonBase}..${repo.head}`, "main");
      expect(result?.target_containment).toMatchObject({
        target_ref: "main", target_commit: repo.target, status: "contained",
      });
    });

    test("keeps the added lines found badge in the human report", async () => {
      const { result, markdown } = await fromRange("main...candidate");
      expect(markdown).toContain("🔁 Added lines found on target");
      expect(JSON.stringify(result?.gut_check)).not.toContain("🔁 Added lines found on target");
    });

    test("shows only the measured added lines when the target retains a requested deletion", async () => {
      const { dir, target } = await (fixture ??= targetHistory());
      const { status, stdout } = await cli(["main...mixed-change", "--target", "main", "--human", "--no-fetch"], dir);
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🔁 Added lines found on target\n\n");
      const opening = stdout.split("## Intersecting work")[0];
      expect(opening).toContain(target);
      expect(opening).toContain("This checks added lines only");
      expect(opening).not.toContain("Merged into");
    });

    test("shows that there are no added lines to compare for a deletion-only diff", async () => {
      const { dir } = await (fixture ??= targetHistory());
      const { status, stdout } = await cli(["main...deletion-only", "--target", "main", "--human", "--no-fetch"], dir);
      expect(status).toBe(0);
      expect(stdout).toContain("No added lines to compare");
      expect(stdout).not.toContain("🔁 Added lines found on target");
    });

    test("reports no test-classified files for a source file that adds an inline test", async () => {
      const { dir } = await (fixture ??= targetHistory());
      const { status, stdout } = await cli(["main...inline-tests", "--target", "main", "--no-fetch", "--human"], dir);
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 😱 No test files changed\n\n");
      expect(stdout.split("## Intersecting work")[0]).toContain("zero changed test-classified files");
    });

    async function conflictReport(stacked: boolean) {
      const { dir, partial, head, comparisonBase } = await (fixture ??= targetHistory());
      const tools = mkdtempSync(join(OUTLINE_SCRATCH, "stack-gh-"));
      for (const tool of ["git", "node"]) symlinkSync(join(BIN, tool), join(tools, tool));
      symlinkSync(process.execPath, join(tools, "bun"));
      symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
      const state = join(tools, "state.json");
      writeFileSync(state, JSON.stringify({
        login: "fixture", head, pr: 100, comments: [], calls: [],
        pulls: [
          ...(stacked ? [{ number: 99, title: "parent", isDraft: false, headRefOid: partial, headRefName: "partial", baseRefName: "base", baseRefOid: comparisonBase, isCrossRepository: false }] : []),
          { number: 100, title: "candidate", isDraft: true, headRefOid: head, headRefName: "candidate", baseRefName: "partial", baseRefOid: partial, isCrossRepository: false },
        ],
        files: { 99: ["b.txt"], 100: ["a.txt", "b.txt"] },
        repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
      }));
      const { status, stdout } = await cli(["partial...candidate", "--target", "partial", "--no-fetch", "--human"], dir, {
        PATH: tools, FAKE_GH_STATE: state,
      });
      expect(status).toBe(0);
      return { stdout, dir, partial, head };
    }

    test("opens with a recorded text conflict and identifies the tested heads and path", async () => {
      const { stdout, partial, head } = await conflictReport(false);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
      const opening = stdout.split("## Intersecting work")[0];
      expect(opening).toContain(partial);
      expect(opening).toContain(head);
      expect(opening).toContain("`b.txt`");
      expect(opening).toMatch(/^📚 Docs only · 🐣 Draft$/m);
    });

    for (const stacked of [false, true]) {
      test(`retains the final composition for a target conflict (stacked=${stacked}, #274)`, async () => {
        const { stdout, dir } = await conflictReport(stacked);
        if (stacked) expect(stdout).toContain("⏳ Waits on #99");
        const opening = stdout.split(/\n\n(?:> \[!IMPORTANT\]|## Intersecting work)/)[0];
        expect(opening).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
        expect(opening).toContain("🐣 Draft");
        const receipt = join(dir, ".parley", "receipts", decodeSummary(stdout)?.receipt + ".jsonl");
        const results = resultsInBundle(validateAll(readFileSync(receipt, "utf8"), "receipt"), receipt);
        const recorded = results.find(line => line._schema.id === "footprint.composition")?.markdown;
        const evidence = stdout.match(/^## Evidence\n[\s\S]*?(?=\n\n## )/m)?.[0];
        const files = stdout.match(/^## Where it changed\n[\s\S]*?(?=\n\n## )/m)?.[0];
        expect(evidence).toBeDefined();
        expect(files).toBeDefined();
        // Standalone receipt tables start at one. The report counts intervening sections too.
        let table = 0;
        const expected = [opening, evidence, files].join("\n\n").replace(/^_Table \d+\./gm, () => `_Table ${++table}.`);
        expect(recorded).toBe(expected);
      });
    }

    // flyingrobots/footprint#291: a peer that branched from an older main conflicts with this
    // change's head on a path main changed in between. The change never modified that path.
    async function driftHistory() {
      const dir = mkdtempSync(join(OUTLINE_SCRATCH, "conflict-drift-"));
      const changelog = "# Changelog\n\n## Unreleased\n";
      const shared = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n";
      const { main: oldMain, heads } = await importHistory(dir, { "CHANGELOG.md": changelog, "shared.md": shared }, {
        peer: { files: { "CHANGELOG.md": changelog + "- peer entry\n", "shared.md": shared.replace("one\n", "one peer\n") }, message: "peer work" },
        drift: { ref: "main", files: { "CHANGELOG.md": changelog + "- main entry\n" }, message: "main records an entry" },
        subject: { from: "drift", files: { "shared.md": shared.replace("nine\n", "nine subject\n") }, message: "subject work" },
        "subject-changelog": { from: "drift", files: { "CHANGELOG.md": changelog + "- subject entry\n- main entry\n" }, message: "subject records an entry" },
        "subject-both": { from: "drift", files: { "shared.md": shared.replace("one\n", "one subject\n") }, message: "subject edits the peer's line" },
      });
      const tools = mkdtempSync(join(OUTLINE_SCRATCH, "conflict-drift-gh-"));
      for (const tool of ["git", "node"]) symlinkSync(join(BIN, tool), join(tools, tool));
      symlinkSync(process.execPath, join(tools, "bun"));
      symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
      function ghState(subject: "subject" | "subject-changelog" | "subject-both", subjectFiles: readonly string[]): string {
        const state = join(tools, `${subject}.json`);
        writeFileSync(state, JSON.stringify({
          login: "fixture", head: heads[subject], pr: 8, comments: [], calls: [],
          pulls: [
            { number: 7, title: "peer", isDraft: false, headRefOid: heads.peer, headRefName: "peer", baseRefName: "main", baseRefOid: oldMain, isCrossRepository: false },
            { number: 8, title: subject, isDraft: false, headRefOid: heads[subject], headRefName: subject, baseRefName: "main", baseRefOid: heads.drift, isCrossRepository: false },
          ],
          files: { 7: ["CHANGELOG.md", "shared.md"], 8: subjectFiles },
          repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
        }));
        return state;
      }
      return { dir, tools, heads, ghState };
    }
    let drift: ReturnType<typeof driftHistory> | undefined;

    test("does not open with conflicts when a peer conflicts only on a path the target changed", async () => {
      const { dir, tools, ghState } = await (drift ??= driftHistory());
      const { status, stdout } = await cli(["main...subject", "--human", "--no-fetch"], dir, {
        PATH: tools, FAKE_GH_STATE: ghState("subject", ["shared.md"]),
      });
      expect(status).toBe(0);
      expect(stdout.split("## Intersecting work")[0]).not.toContain("🥊 Conflicts");
    });

    test("names the conflicted path outside the change in the intersecting pull request callout", async () => {
      const { dir, tools, ghState } = await (drift ??= driftHistory());
      const { status, stdout } = await cli(["main...subject", "--human", "--no-fetch"], dir, {
        PATH: tools, FAKE_GH_STATE: ghState("subject", ["shared.md"]),
      });
      expect(status).toBe(0);
      // Oracle: git merge-tree of the subject and peer heads conflicts in CHANGELOG.md only.
      expect(stdout).toContain("> - #7 · `shared.md` · Text merge conflicts only outside this change: `CHANGELOG.md`.");
    });

    test("opens with conflicts naming the peer when it conflicts on a path the change modifies", async () => {
      const { dir, tools, heads, ghState } = await (drift ??= driftHistory());
      const { status, stdout } = await cli(["main...subject-changelog", "--human", "--no-fetch"], dir, {
        PATH: tools, FAKE_GH_STATE: ghState("subject-changelog", ["CHANGELOG.md"]),
      });
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
      expect(stdout.split("## Intersecting work")[0]).toContain(`and the head of #7, \`${heads.peer}\`. Git reported \`CHANGELOG.md\`.\n`);
    });

    test("names the conflicted paths it left out as drift and why", async () => {
      const { dir, tools, ghState } = await (drift ??= driftHistory());
      const { status, stdout } = await cli(["main...subject-both", "--human", "--no-fetch"], dir, {
        PATH: tools, FAKE_GH_STATE: ghState("subject-both", ["shared.md"]),
      });
      expect(status).toBe(0);
      // Oracle: subject vs peer conflicts in CHANGELOG.md and shared.md; peer vs main conflicts in CHANGELOG.md only.
      expect(stdout.split("## Intersecting work")[0]).toContain("Git reported `shared.md`. Git also reported `CHANGELOG.md`, on which #7 conflicts with the base without this change.\n");
    });

    // Review of flyingrobots/footprint#292: a peer's rename moves the conflict to a path this
    // change never names, and a peer branched from a newer main carries the drift itself.
    async function peerScenario(name: string, branches: (lines: (from: number, to: number) => string) => Parameters<typeof importHistory>[2], files: { readonly peer: readonly string[]; readonly subject: readonly string[] }, peerBase: string) {
      const dir = mkdtempSync(join(OUTLINE_SCRATCH, `peer-${name}-`));
      const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => `${from + i}\n`).join("");
      const { main: oldMain, heads } = await importHistory(dir, { "a.txt": lines(1, 40), "q.txt": lines(100, 140) }, branches(lines), { checkout: "subject" });
      const tools = mkdtempSync(join(OUTLINE_SCRATCH, `peer-${name}-gh-`));
      for (const tool of ["git", "node"]) symlinkSync(join(BIN, tool), join(tools, tool));
      symlinkSync(process.execPath, join(tools, "bun"));
      symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
      const state = join(tools, "state.json");
      writeFileSync(state, JSON.stringify({
        login: "fixture", head: heads.subject, pr: 8, comments: [], calls: [],
        pulls: [
          { number: 7, title: "peer", isDraft: false, headRefOid: heads.peer, headRefName: "peer", baseRefName: "main", baseRefOid: heads[peerBase] ?? oldMain, isCrossRepository: false },
          { number: 8, title: "subject", isDraft: false, headRefOid: heads.subject, headRefName: "subject", baseRefName: "main", baseRefOid: oldMain, isCrossRepository: false },
        ],
        files: { 7: files.peer, 8: files.subject },
        repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
      }));
      return cli(["main...subject", "--human", "--no-fetch"], dir, { PATH: tools, FAKE_GH_STATE: state });
    }

    test("opens with conflicts when a peer renamed the path this change edits", async () => {
      // Oracle: git merge-tree of subject and peer conflicts at c.txt, the peer's name for a.txt;
      // the peer alone merges cleanly with main.
      const { status, stdout } = await peerScenario("rename", (lines) => ({
        peer: { files: { "a.txt": null, "c.txt": lines(1, 40).replace("\n5\n", "\nfive-p\n"), "q.txt": lines(100, 140).replace("120\n", "p120\n") } },
        subject: { files: { "a.txt": lines(1, 40).replace("\n5\n", "\nfive-s\n"), "q.txt": lines(100, 140) + "s\n" } },
      }), { peer: ["c.txt", "q.txt"], subject: ["a.txt", "q.txt"] }, "old");
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
      expect(stdout.split("## Intersecting work")[0]).toContain("the head of #7");
    });

    test("counts a peer conflict on the old name of a path this change renamed", async () => {
      // Oracle: main rewrites a.txt; the subject, from that main, renames it to b.txt. Merged with
      // the peer's edit of a.txt, git cannot pair the rename and reports a modify/delete conflict
      // on a.txt, which the peer also conflicts on with main alone. The subject deleted a.txt.
      const rewritten = Array.from({ length: 40 }, (_, i) => `rewritten ${i + 1}\n`).join("");
      const { status, stdout } = await peerScenario("subject-rename", (lines) => ({
        drift: { ref: "main", files: { "a.txt": rewritten } },
        subject: { from: "drift", files: { "a.txt": null, "b.txt": rewritten, "q.txt": lines(100, 140) + "s\n" } },
        peer: { files: { "a.txt": lines(1, 40).replace("\n5\n", "\nfive-p\n"), "q.txt": lines(100, 140).replace("120\n", "p120\n") } },
      }), { peer: ["a.txt", "q.txt"], subject: ["b.txt", "q.txt"] }, "old");
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
      expect(stdout).not.toContain("only outside this change");
    });

    test("does not call a conflict on this change's own path outside the change", async () => {
      const { status, stdout } = await peerScenario("newer", (lines) => ({
        subject: { files: { "a.txt": lines(1, 40).replace("\n5\n", "\nfive-s\n"), "q.txt": lines(100, 140) + "s\n" } },
        drift: { ref: "main", files: { "a.txt": lines(1, 40).replace("\n5\n", "\nfive-main\n") } },
        peer: { from: "drift", files: { "q.txt": lines(100, 140).replace("120\n", "p120\n") } },
      }), { peer: ["q.txt"], subject: ["a.txt", "q.txt"] }, "drift");
      expect(status).toBe(0);
      expect(stdout).toContain("> - #7 · `q.txt` · Text merge conflicts.");
      expect(stdout).not.toContain("only outside this change");
    });

    test("uses the explicitly tested target merge even when GitHub overlap is unavailable", async () => {
      const { dir, comparisonBase, partial, head } = await (fixture ??= targetHistory());
      const { status, stdout } = await cli([`${comparisonBase}..candidate`, "--target", "partial", "--no-fetch", "--human"], dir);
      expect(status).toBe(0);
      expect(stdout.trimStart()).toStartWith("# Footprint\n\n## 🥊 Conflicts\n\n");
      const opening = stdout.split("## Intersecting work")[0];
      expect(opening).toContain(partial);
      expect(opening).toContain(head);
      expect(opening).toContain("`b.txt`");
      expect(opening).not.toContain("target mergeability were unavailable");
    });

    test("names an unavailable path without promoting the partial match to a status", async () => {
      const { dir } = await (fixture ??= targetHistory());
      const { status, stdout } = await cli(["raw-distinct-target...raw-distinct-head", "--human", "--no-fetch"], dir);
      expect(status).toBe(0);
      expect(stdout).toContain("Unavailable added-line comparison paths");
      expect(stdout).toContain("x\uFFFD.txt");
      expect(stdout).not.toContain("🔁 Added lines found on target");
    });

    test("recognizes an empty tracked file deletion also present on the target", async () => {
      const { result } = await fromRange("missing...empty-deletion");
      expect(result?.target_containment).toMatchObject({
        status: "contained", contained_files: ["empty.txt"], unavailable_files: [],
      });
    });

    test("ambiguous decoded path names cannot produce whole-change containment", async () => {
      const { result } = await fromRange("raw-target...raw-head");
      expect(result?.target_containment).toMatchObject({
        status: "unavailable", contained_files: [], unavailable_files: ["x\uFFFD.txt"],
      });
    });

    test("keeps contained valid paths whose decoded name does not collide", async () => {
      const { result } = await fromRange("raw-distinct-target...raw-distinct-head");
      expect(result?.target_containment).toMatchObject({
        status: "unavailable", contained_files: ["distinct\uFFFD.txt"], unavailable_files: ["x\uFFFD.txt"],
      });
    });

    test("accepts a flag-first target whose branch is named comment", async () => {
      const repo = await (fixture ??= targetHistory());
      const run = await cli(["--target", "comment", "main...candidate", "--no-fetch"], repo.dir);
      expect(run.status).toBe(0);
      const results = validateAll(run.stdout, "stdout");
      expect(results.find((record) => record._schema.id === "footprint.composition")?.target_containment).toMatchObject({
        target_ref: "comment", target_commit: repo.target, status: "contained",
      });
    });

    test("keeps the default target selected at receipt resolution when a higher-priority ref appears", async () => {
      const repo = await targetHistory();
      const tools = mkdtempSync(join(OUTLINE_SCRATCH, "moving-default-"));
      symlinkSync(join(BIN, "node"), join(tools, "node"));
      writeFileSync(join(tools, "git"), [
        "#!/bin/sh",
        'if [ "$1" = rev-parse ] && [ "$5" = "origin/main^{commit}" ]; then',
        '  if [ -e "$REF_PROBE" ]; then',
        '    "$REAL_GIT" update-ref refs/remotes/origin/main "$LATE_REF"',
        '  else',
        '    : > "$REF_PROBE"',
        '  fi',
        'fi',
        'exec "$REAL_GIT" "$@"',
      ].join("\n") + "\n");
      chmodSync(join(tools, "git"), 0o755);
      const run = await cli(["--no-fetch"], repo.dir, {
        PATH: tools, REAL_GIT: join(BIN, "git"), REF_PROBE: join(tools, "first-probe"), LATE_REF: repo.comparisonBase,
      });
      expect(run.status).toBe(0);
      expect(existsSync(join(tools, "first-probe"))).toBe(true);
      const lines = validateAll(run.stdout, "stdout");
      expect(receiptOf(lines)[0]?.resolved).toMatchObject({ target_ref: "main", target_commit: repo.target });
      expect(lines.find((record) => record._schema.id === "footprint.composition")?.target_containment).toMatchObject({
        target_ref: "main", target_commit: repo.target,
      });
    });

    test.each([
      ["missing", ["a.txt"]],
      ["partial", ["a.txt"]],
      ["reordered", ["b.txt"]],
    ] as const)("lists only contained files for target %s", async (branch, paths) => {
      const { result, markdown } = await fromRange(`${branch}...candidate`);
      expect(result?.target_containment).toMatchObject({
        target_ref: branch, status: "not_contained", contained_files: paths,
      });
      expect(markdown).not.toContain("🔁 Added lines found on target");
      expect(markdown).toContain(paths[0]);
    });
  });

  test("composition and the receipt identify commits through annotated tag endpoints", async () => {
    const dir = join(mkdtempSync(join(OUTLINE_SCRATCH, "annotated-")), "repo");
    const clone = Bun.spawnSync(["git", "clone", "-q", REPO, dir]);
    expect(clone.success).toBe(true);
    function git(...args: string[]): string {
      const result = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", ...args]);
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    git("tag", "--annotate", "--no-sign", "-m", "before", "annotated-base", "signature~1");
    git("tag", "--annotate", "--no-sign", "-m", "after", "annotated-head", "signature");
    const base = git("rev-parse", "annotated-base^{commit}");
    const head = git("rev-parse", "annotated-head^{commit}");
    expect(git("rev-parse", "annotated-base")).not.toBe(base);
    const r = await cli(["annotated-base..annotated-head"], dir);
    expect(r.status).toBe(0);
    const lines = validateAll(r.stdout, "stdout");
    const result = lines.find((record) => record._schema.id === "footprint.composition");
    expect(result?.hunk_placements).toMatchObject({ base_commit: base, head_commit: head });
    expect(receiptOf(lines)[0]?.resolved).toMatchObject({ base_commit: base, head_commit: head });
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("call-site owners come from the pinned comparison base", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "codeowners-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { env: ISOLATED_GIT_ENV });
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    git("init", "-qb", "main");
    for (const folder of ["src", "apps", ".github"]) mkdirSync(join(dir, folder));
    writeFileSync(join(dir, "src/render.ts"), "export function render(text: string): string { return text; }\n");
    writeFileSync(join(dir, "apps/view.ts"), 'import { render } from "../src/render";\nexport const view = render("page");\n');
    writeFileSync(join(dir, ".github/CODEOWNERS"), "* @fork-point\n");
    git("add", "."); git("commit", "-qm", "initial");
    git("switch", "-qc", "candidate");
    writeFileSync(join(dir, "src/render.ts"), "export function render(text: string, width?: number): string { return text.slice(0, width); }\n");
    writeFileSync(join(dir, ".github/CODEOWNERS"), "* @candidate\n");
    git("add", "."); git("commit", "-qm", "candidate");
    git("switch", "-q", "main");
    writeFileSync(join(dir, "CODEOWNERS"), "* @root-copy\n");
    writeFileSync(join(dir, ".github/CODEOWNERS"), "# base rules\n\n* @default\napps/ @apps\n/apps/view.ts @web/team @reviewer # final match\n");
    git("add", "."); git("commit", "-qm", "target owner updates");
    const base = git("rev-parse", "HEAD");
    git("switch", "-q", "candidate");
    writeFileSync(join(dir, ".github/CODEOWNERS"), "* @worktree\n");

    const run = await cli(["main...candidate"], dir);
    expect(run.status).toBe(0);
    const blast = validateAll(run.stdout, "stdout").find((record) => record._schema.id === "footprint.blast_radius");
    expect(blast?.exports).toMatchObject({ available: true, call_site_scan: { available: true } });
    expect(blast?.codeowners).toMatchObject({
      status: "available", base_commit: base, source: ".github/CODEOWNERS",
      files: expect.arrayContaining([{ path: "apps/view.ts", owners: ["@web/team", "@reviewer"] }]),
    });
    const rendered = receiptOf(validateAll(run.stdout, "stdout")).find((record) => record._schema.id === "footprint.blast_radius")?.markdown;
    expect(rendered).toContain("`@\u200bweb/team`");
    expect(rendered).toContain("`@\u200breviewer`");
    expect(rendered).not.toContain("@root-copy");
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("call-site contribution history uses the relevant merge-base lines", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "call-site-contributions-"));
    function git(...args: string[]): string {
      const result = Bun.spawnSync(
        ["git", "-C", dir, "-c", "user.name=File Author", "-c", "user.email=author@example.invalid", ...args],
        { env: ISOLATED_GIT_ENV },
      );
      if (!result.success) throw Error(result.stderr.toString());
      return result.stdout.toString().trim();
    }
    function commit(author: string, description: string): void {
      git("add", ".");
      git("commit", "--no-gpg-sign", "--author", author, "-qm", description);
    }

    git("init", "-qb", "main");
    for (const folder of ["src", "apps", ".github"]) mkdirSync(join(dir, folder));
    const view = join(dir, "apps/view.ts");
    const oldPath = join(dir, "apps/rename.ts");
    const movedPath = join(dir, "apps/moved.ts");
    const hiddenPath = join(dir, "apps/hidden.ts");
    const renderer = join(dir, "src/render.ts");
    const importLine = 'import { render } from "../src/render";';
    function writeView(argument: string, prefix = ""): void {
      writeFileSync(view, `${importLine}\n${prefix}export const view = render("${argument}");\n`);
    }
    writeFileSync(renderer, "export function render(text: string): string { return text; }\n");
    writeFileSync(join(dir, ".github/CODEOWNERS"), "apps/ @declared-owner\n");
    writeView("original");
    writeFileSync(oldPath, importLine + '\nexport const relocated = render("original");\n');
    writeFileSync(hiddenPath, importLine + '\nexport const hidden = render("committed");\n');
    commit("File Author <author@example.invalid>", "introduce view");
    writeView("human edit");
    writeFileSync(oldPath, importLine + '\nexport const relocated = render("edited");\n');
    commit("Line Contributor @observer <human@example.invalid>", "change the view");
    writeView("automation edit");
    commit("automation[bot] <automation[bot]@users.noreply.github.com>", "automate the view edit");
    writeView("automation edit", "  ");
    commit("Formatter <formatter@example.invalid>", "format the view");
    writeFileSync(join(dir, ".git-blame-ignore-revs"), `${git("rev-parse", "HEAD")}\n`);
    commit("File Author <author@example.invalid>", "record the bulk formatter revision");
    const mergeBase = git("rev-parse", "HEAD");

    git("switch", "-qc", "candidate");
    git("mv", "apps/rename.ts", "apps/moved.ts");
    writeFileSync(renderer, "export function render(text: string, width?: number): string { return text.slice(0, width); }\n");
    writeFileSync(join(dir, "apps/new.ts"), `${importLine}\nexport const newer = render("new file");\n`);
    commit("Patch Author <patch@example.invalid>", "change the signature and add a file");
    git("switch", "-q", "main");
    writeView("target edit");
    commit("Target Author <target@example.invalid>", "edit target after the fork");
    git("switch", "-q", "candidate");
    writeFileSync(movedPath, "// Local line offset\n" + readFileSync(movedPath, "utf8"));
    git("update-index", "--assume-unchanged", "apps/hidden.ts");
    writeFileSync(hiddenPath, importLine + '\nexport const hidden = render("untracked edit");\n');
    const candidateView = readFileSync(view, "utf8");
    writeFileSync(view, `// Local line offset\n${candidateView}export const local = render("worktree only");\n`);

    const run = await cli(["main...candidate", "--no-fetch"], dir);
    expect(run.status).toBe(0);
    const records = validateAll(run.stdout, "stdout");
    const blast = records.find((record) => record._schema.id === "footprint.blast_radius");
    expect(blast?.exports).toMatchObject({ available: true, call_site_scan: { available: true } });
    expect(blast?.codeowners).toMatchObject({
      files: expect.arrayContaining([{ path: "apps/view.ts", owners: ["@declared-owner"] }]),
    });
    expect(blast?.contributions).toMatchObject({
      base_commit: mergeBase,
      files: expect.arrayContaining([
        { path: "apps/hidden.ts", file_author: "File Author", lines: [], unavailable: expect.objectContaining({ code: "git.contribution_index_hidden" }) },
        { path: "apps/moved.ts", previous_path: "apps/rename.ts", file_author: "File Author", lines: expect.arrayContaining([
          { line: 3, base_line: 2, contributor: "Line Contributor @\u200bobserver" },
        ]) },
        { path: "apps/new.ts", file_author: null, lines: expect.arrayContaining([{ line: 2, base_line: null, contributor: null }]) },
        { path: "apps/view.ts", file_author: "File Author", lines: expect.arrayContaining([
          { line: 2, base_line: 1, contributor: "File Author" },
          { line: 3, base_line: 2, contributor: "Line Contributor @\u200bobserver" },
          { line: 4, base_line: null, contributor: null },
        ]) },
      ]),
    });
    const markdown = receiptOf(records).find((record) => record._schema.id === "footprint.blast_radius")?.markdown;
    expect(markdown).toContain("Last line contributor");
    expect(markdown).toContain("Line Contributor @\u200bobserver");
    expect(markdown).not.toContain("@observer");
    expect(markdown).not.toContain("Target Author");
  });

  test("a base without CODEOWNERS reports the missing file once", async () => {
    const r = await shared([RANGE, "--human"]);
    expect(r.status).toBe(0);
    expect(r.stdout.match(/No CODEOWNERS file at the pinned base/g)).toHaveLength(1);
    expect(r.stdout).not.toContain("| Declared owners |");
  });

  test("the blast-radius result follows the composition result in the same run", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    validateAll(r.stderr, "stderr");
    const results = out.filter((o) => o.event === "result");
    expect(results.map((o) => o._schema.id)).toEqual(CHANGED_RANGE_RESULTS);
    const blast = results[2] as Line & { range: string; digest: string; exports: Record<string, unknown>; unanalysed_languages: Array<{ extension: string; count: number }> };
    expect(blast._schema).toEqual({ id: "footprint.blast_radius", version: "1.7.0" });
    expect(blast.range).toBe(RANGE);
    expect(blast.digest).toMatch(/^[0-9a-f]{64}$/);
    const ex = blast.exports as { available: boolean; reason?: { code: string; detail: string }; added?: unknown[]; removed?: unknown[]; signature_changed?: unknown[]; counts?: Record<string, number>; contract?: unknown };
    if (ex.available) {
      expect(ex.contract).toEqual({ id: "graft.cli.struct_exports", version: "1.0.0" });
      expect(ex.counts).toMatchObject({ added: ex.added!.length, removed: ex.removed!.length, signature_changed: ex.signature_changed!.length });
    } else {
      // graft is optional: an unavailable section is stated, never omitted.
      expect(typeof ex.reason!.code).toBe("string");
      expect(ex.reason!.detail.length).toBeGreaterThan(0);
    }
    // The fixture's changed files over this range are TypeScript: a supported language.
    expect(blast.unanalysed_languages).toEqual([]);
    const receipt = receiptOf(out);
    expect(resultsInBundle(receipt, receiptPathOf(out)).map((o) => o._schema.id)).toEqual(CHANGED_RANGE_RESULTS);
    const human = await shared([RANGE, "--human"]);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("## Blast radius");
    expect(human.stdout).toContain("# Footprint");
  });

  /**
   * RANGE is the fixture's commit where the exported `render` gained an optional parameter: a range
   * whose export surface is genuinely non-empty, so the live run exercises the scan rather than the
   * zero-symbol short circuit. The call sites are of the working tree as checked out.
   */
  test("the blast-radius result carries the call sites of every symbol it lists", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    const blast = out.filter((o) => o.event === "result")[2] as Line & { exports: Record<string, unknown> };
    const ex = blast.exports as {
      available: boolean;
      added?: Array<Record<string, unknown>>;
      removed?: Array<Record<string, unknown>>;
      signature_changed?: Array<Record<string, unknown>>;
      counts?: Record<string, number>;
      call_site_scan?: { available: boolean; method: string; files_scanned?: number; files_skipped?: Record<string, number>; reason?: { code: string; detail: string } };
    };
    if (!ex.available) {
      // graft is optional; with no surface there is nothing to look up and no scan is claimed.
      expect(ex.call_site_scan).toBeUndefined();
      return;
    }
    const scan = ex.call_site_scan!;
    expect(scan.method).toBe("identifier_scan");
    expect(scan.available).toBe(true);
    const symbols = [...ex.added!, ...ex.removed!, ...ex.signature_changed!];
    // No symbol moved means nothing to look up, and the scan says it read no file rather than
    // claiming it scanned the tree for nobody.
    expect(scan.files_scanned).toBeGreaterThan(symbols.length === 0 ? -1 : 10);
    if (symbols.length === 0) expect(scan.files_scanned).toBe(0);
    let total = 0;
    for (const s of symbols) {
      const sites = s.call_sites as Array<{ file: string; line: number }> | undefined;
      expect(Array.isArray(sites)).toBe(true);
      for (const site of sites!) {
        expect(typeof site.file).toBe("string");
        expect(Number.isInteger(site.line) && site.line > 0).toBe(true);
      }
      total += sites!.length;
    }
    expect(ex.counts!.call_sites).toBe(total);
    const receipt = receiptOf(out);
    expect(receipt.some((o) => o.event === "receipt.step" && /call site/i.test(String(o.decision)))).toBe(true);
  });

  /**
   * The Definition of Done of flyingrobots/footprint#11: the same range, grouped. The grouping is
   * a pure function of the surface and the scan, so what this adds over the cases in
   * `test/systems.test.ts` is that a real run emits it and a real `--human` renders it.
   */
  test("the blast-radius result groups the call sites by system, one --human table each", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    const blast = out.filter((o) => o.event === "result")[2] as Line & { exports: Record<string, unknown> };
    const ex = blast.exports as {
      available: boolean;
      added?: Array<Record<string, unknown>>;
      removed?: Array<Record<string, unknown>>;
      signature_changed?: Array<Record<string, unknown>>;
      counts?: Record<string, number>;
      call_site_systems?: { rule: string; rule_detail: string; mitigation_rule: string; unassigned: string; systems: Array<{ system: string; call_sites: number }> };
    };
    if (!ex.available) {
      // graft is optional; with no surface there is nothing to group and no grouping is claimed.
      expect(ex.call_site_systems).toBeUndefined();
      return;
    }
    const grouping = ex.call_site_systems!;
    expect(grouping.rule).toBe("path_prefix");
    expect(grouping.unassigned).toBe("(unassigned)");
    expect(grouping.systems.length).toBeGreaterThan(1);
    // The per-system counts account for every call site: none grouped twice, none lost.
    expect(grouping.systems.reduce((n, g) => n + g.call_sites, 0)).toBe(ex.counts!.call_sites!);
    for (const s of [...ex.added!, ...ex.removed!, ...ex.signature_changed!]) {
      for (const site of s.call_sites as Array<Record<string, unknown>>) {
        expect(grouping.systems.some((g) => g.system === site.system)).toBe(true);
        expect(String(site.mitigation).length).toBeGreaterThan(0);
      }
    }

    const human = await shared([RANGE, "--human"]);
    expect(human.status).toBe(0);
    for (const g of grouping.systems) expect(human.stdout).toContain(`**\`${g.system}\`**`);
    expect(human.stdout).toContain("| Symbol | Call site | Mitigation |");
  });

  test("the head carries the resolved range with both commit ids, and inv moves with them", async () => {
    const a = await shared([RANGE]);
    const b = await shared(["rename~1..rename"]);
    const headOf = (r: { stdout: string }) => receiptOf(validateAll(r.stdout, "stdout"))[0] as Line & { resolved: Record<string, unknown>; inv?: string };
    const ha = headOf(a), hb = headOf(b);
    expect(ha.resolved.range).toBe(RANGE);
    expect(ha.resolved.base_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(ha.resolved.head_commit).toMatch(/^[0-9a-f]{40}$/);
    expect(ha.resolved.base_commit).not.toBe(ha.resolved.head_commit);
    expect(ha.inv).toMatch(/^[0-9a-f]{64}$/);
    expect(ha.inv).not.toBe(hb.inv);
    const again = headOf(await cli([RANGE]));
    expect(again.inv).toBe(ha.inv);
  });

  test("a range with no changes is a result with zero files, not prose", async () => {
    const r = await cli(["HEAD..HEAD"]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    const result = out.find((o) => o.event === "result") as Line & { composition: { files: number }; gut_check: { flags: string[] } };
    expect(result.composition.files).toBe(0);
    expect(result.gut_check.flags).toEqual([]);
  });

  test("a base that does not exist is a structured error and exit 2", async () => {
    const r = await cli(["no-such-ref-9f8e7d..HEAD"]);
    expect(r.status).toBe(2);
    const err = validateAll(r.stderr, "stderr").find((o) => o.event === "error") as Line & { code: string };
    expect(err.code).toBe("git.diff_failed");
    const out = validateAll(r.stdout, "stdout");
    expect(out.at(-1)).toMatchObject({ event: "end", status: 2 });
    expect(out.some((o) => o.event === "result")).toBe(false);
  });

  test.skipIf(process.env.FOOTPRINT_REQUIRE_GRAFT !== "1")("an async generator change reports what the signature comparison measured", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "generator-"));
    function git(...args: string[]): void {
      const result = Bun.spawnSync(["git", "-C", dir, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { env: ISOLATED_GIT_ENV });
      if (!result.success) throw Error(result.stderr.toString());
    }
    git("init", "-qb", "main");
    const source = join(dir, "service.ts");
    writeFileSync(source, "export class Service { private async m(x: number) { return x; } }\n");
    git("add", "service.ts"); git("commit", "-qm", "ordinary method");
    writeFileSync(source, "export class Service { private async *m(x: number) { yield x; } }\n");
    git("add", "service.ts"); git("commit", "-qm", "async generator");
    const r = await cli(["HEAD^..HEAD", "--human", "--no-fetch"], dir);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("0 added, 0 removed, 0 changed symbols");
    expect(r.stdout).toContain("Graft compares method names and parameters.");
    expect(r.stdout).toContain("Bodies and modifiers are outside that signature comparison.");
    expect(r.stdout).toContain("1 labelled `formatting`");
    expect(r.stdout).not.toContain("Nothing's public shape moved");
    expect(r.stdout).toContain("0 added, 0 removed, 0 signature-changed exported symbols");
  });

  test("--human prints the Markdown comment", async () => {
    const r = await shared([RANGE, "--human"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("# Footprint");
    expect(r.stdout).toMatch(/^\| Table \d+ \| Changed lines and files by kind\. \| `git diff --numstat`/m);
  });


  test("shallow PR history keeps measured patch matches beside unavailable boundary rows", async () => {
    const source = mkdtempSync(join(OUTLINE_SCRATCH, "shallow-patch-source-"));
    const dir = join(mkdtempSync(join(OUTLINE_SCRATCH, "shallow-patch-repo-")), "checkout");
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "shallow-patch-tools-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const { main, heads } = await importHistory(source, { "example.ts": "old\n" }, {
      first: { files: { "example.ts": "new\n" } },
      sideRoot: { files: { "side.ts": "old\n" } },
      sideTip: { from: "sideRoot", files: { "side.ts": "new\n" } },
      subject: { from: "first", merges: ["sideTip"], files: { "joined.ts": "new\n" } },
      peer: { files: { "example.ts": "new\n" } },
    });
    const command = (cwd: string, ...argv: string[]) => {
      const result = Bun.spawnSync([join(BIN, "git"), ...argv], { cwd, env: ISOLATED_GIT_ENV });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
    };
    command(source, "clone", "--quiet", "--depth=3", "--branch=subject", `file://${source}`, dir);
    command(dir, "fetch", "--quiet", "--depth=2", "origin", "peer:refs/heads/peer");
    command(dir, "replace", "--graft", heads.peer!, heads.sideTip!);
    const listed = (number: number, branch: string, head: string) => ({
      number, title: branch, headRefName: branch, headRefOid: head,
      baseRefName: "main", baseRefOid: main, isDraft: false, isCrossRepository: false,
    });
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      repository: { nameWithOwner: "example/footprint", url: "https://github.com/example/footprint" },
      pulls: [listed(1, "subject", heads.subject!), listed(2, "peer", heads.peer!)],
      calls: [], files: { 1: ["example.ts", "joined.ts", "side.ts"], 2: ["example.ts"] },
    }));
    const env = { PATH: tools, FAKE_GH_STATE: state, FOOTPRINT_GRAFT: "/missing-graft" };
    const args = [`${main}...${heads.subject}`, "--no-fetch"];
    const wire = await cli(args, dir, env);
    expect(wire.status, wire.stderr).toBe(0);
    expect(validateAll(wire.stdout, "stdout").find((line) => line._schema.id === "footprint.patch_comparisons")).toMatchObject({
      comparisons: [{
        pull_request: 2,
        commits: {
          status: "partial",
          pairs: [{ subject: heads.first, peer: heads.peer }],
          subject: { unavailable: expect.arrayContaining([{
            commit: heads.sideRoot,
            reason: { code: "git.patch_history_shallow", reason: expect.any(String) },
          }]) },
        },
        complete: { status: "different" },
      }],
    });
    const human = await cli([...args, "--human"], dir, env);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain("matching commit patches");
    expect(human.stdout).toContain("Some commits have no visible parent in the shallow clone.");
  });

  test("the CLI reports historical matches and complete PR matches separately", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "patch-comparisons-"));
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "patch-tools-"));
    for (const executable of ["git", "node"]) {
      const found = Bun.which(executable);
      if (found !== null) symlinkSync(found, join(tools, executable));
    }
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const { main, heads } = await importHistory(dir, { "example.ts": 'value = "old"\n' }, {
      first: { files: { "example.ts": 'value = "a b"\n' } },
      subject: { from: "first", files: { "extra.ts": "true\n" } },
      unspaced: { files: { "example.ts": 'value = "ab"\n' } },
      reverted: { from: "unspaced", files: { "example.ts": 'value = "old"\n' } },
      regrouped: { files: { "example.ts": 'value = "a b"\n', "extra.ts": "true\n" } },
    });
    const { first, subject, unspaced, reverted, regrouped } = heads;
    if (first === undefined || subject === undefined || unspaced === undefined || reverted === undefined || regrouped === undefined) {
      throw new Error("Fixture commits were not created");
    }
    const listed = (number: number, branch: string, head: string) => ({
      number, title: branch, headRefName: branch, headRefOid: head,
      baseRefName: "main", baseRefOid: main, isDraft: false, isCrossRepository: false,
    });
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      repository: { nameWithOwner: "example/footprint", url: "https://github.com/example/footprint" },
      pulls: [listed(1, "subject", subject), listed(2, "reverted", reverted), listed(3, "regrouped", regrouped)],
      calls: [], files: { 1: ["example.ts", "extra.ts"], 2: [], 3: ["example.ts", "extra.ts"] },
    }));
    const range = main + "..." + subject;
    const args = [range, "--no-fetch"];
    const env = { PATH: tools, FAKE_GH_STATE: state, FOOTPRINT_GRAFT: "/missing-graft" };
    const wire = await cli(args, dir, env);
    expect(wire.status, wire.stderr).toBe(0);
    const output = validateAll(wire.stdout, "stdout");
    const result = output.find((line) => line._schema.id === "footprint.patch_comparisons");
    expect(result).toMatchObject({
      mode: "stable", subject: { base_commit: main, head_commit: subject },
      comparisons: [
        { pull_request: 2, commits: { status: "complete", pairs: [{ subject: first, peer: unspaced }] }, complete: { status: "empty" } },
        { pull_request: 3, commits: { status: "complete", pairs: [] }, complete: { status: "matched" } },
      ],
    });
    const history = output.find((line) => line._schema.id === "footprint.cochanges");
    expect(history).toMatchObject({ status: "available", target_commit: main });
    const receipt = resultsInBundle(receiptOf(output), receiptPathOf(output));
    expect(receipt.find((line) => line._schema.id === "footprint.patch_comparisons")?.markdown).toContain("#3 matching complete PR patches");
    expect(receipt.find((line) => line._schema.id === "footprint.cochanges")).toMatchObject({ status: "available" });
    const human = await cli([...args, "--human"], dir, env);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain("</details>\n\nGit stable patch IDs give whitespace-insensitive patch matches.");
    expect(human.stdout).toContain("#2 matching commit patches");
    expect(human.stdout).toContain("#3 matching complete PR patches");
    expect(human.stdout).not.toContain("## Often changed together");
  });

  test("board emits one validated snapshot from pinned heads and identifies skipped pairs", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "board-repo-"));
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "board-bin-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const { main, heads } = await importHistory(dir, { "shared.txt": "old\n", "distinct.txt": "old\n" }, {
      parent: { files: { "shared.txt": "parent\n" } },
      conflict: { files: { "shared.txt": "conflict\n" } },
      independent: { files: { "distinct.txt": "independent\n" } },
      child: { from: "parent", files: { "shared.txt": "child\n" } },
    });
    const { parent, conflict, independent, child } = heads;
    if (parent === undefined || conflict === undefined || independent === undefined || child === undefined) {
      throw new Error("Fixture commits were not created");
    }
    const listed = (number: number, branch: string, head: string, baseRefName = "main", baseRefOid = main) => ({
      number, title: branch, headRefName: branch, headRefOid: head,
      baseRefName, baseRefOid, isDraft: false, isCrossRepository: false,
    });
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      calls: [], repository: { nameWithOwner: "example/board", url: "https://github.com/example/board" },
      pulls: [listed(1, "parent", parent), listed(2, "conflict", conflict), listed(3, "independent", independent), listed(4, "child", child, "parent", parent)],
      files: { 1: ["shared.txt"], 2: ["shared.txt"], 3: ["distinct.txt"], 4: ["shared.txt"] },
    }));
    const args = ["board", "--no-fetch", "--pair-budget", "3"];
    const env = { PATH: tools, FAKE_GH_STATE: state, FOOTPRINT_GRAFT: "/missing-graft" };
    const wire = await cli(args, dir, env);
    expect(wire.status, wire.stderr).toBe(0);
    const results = validateAll(wire.stdout, "stdout").filter((line) => line.event === "result");
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({
      _schema: { id: "footprint.integration_board", version: "1.0.0" },
      repository: { name: "example/board", url: "https://github.com/example/board" },
      evaluated_at: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/),
      pair_budget: 3, comparisons_attempted: 3, groups: [[1, 3], [2], [4]],
      pulls: [
        { head_commit: parent, base_commit: main }, { head_commit: conflict, base_commit: main },
        { head_commit: independent, base_commit: main }, { head_commit: child, base_commit: parent, stack: { below: [1] } },
      ],
      pairs: [
        { left: 1, right: 2, paths: { shared: ["shared.txt"] }, merge: { result: "conflicted" } },
        { left: 1, right: 3, paths: { shared: [] }, merge: { result: "clean" } },
        { left: 1, right: 4, merge: { result: "clean" } },
        { left: 2, right: 3, paths: { code: "board.pair_budget" }, merge: { result: "unavailable" } },
        { left: 2, right: 4, paths: { code: "board.pair_budget" } },
        { left: 3, right: 4, paths: { code: "board.pair_budget" } },
      ],
    });
    const human = await cli([...args, "--human"], dir, env);
    expect(human.status, human.stderr).toBe(0);
    expect(human.stdout).toContain("[#4](<https://github.com/example/board/pull/4>)");
    expect(human.stdout).toContain("No observed path overlap");
    expect(human.stdout).toContain("3 of 6 pairs had at least one unknown observation");
    expect(human.stdout).toContain("## Appendix. Sources");
  });

  test("board reports a missing GitHub provider instead of an empty listing", async () => {
    const run = await cli(["board", "--no-fetch"], REPO);
    expect(run.status, run.stderr).toBe(0);
    const wire = validateAll(run.stdout, "stdout");
    expect(wire.find((line) => line._schema.id === "footprint.integration_board")).toMatchObject({
      repository: null, listing: { incomplete: true, unavailable: { code: "gh.not_found" } }, comparisons_attempted: 0,
    });
  });

  test("the documented qualified board ref selects a per-range comparison", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "board-base-ref-"));
    const branches = {
      board: { files: { "note.txt": "base\n" } },
      work: { from: "board", files: { "note.txt": "changed\n" } },
    };
    await importHistory(dir, { "note.txt": "main\n" }, branches, { checkout: "work" });
    const base = "refs/heads/board";
    const env = { FOOTPRINT_GRAFT: "/missing-graft" };
    const boardArgs = ["board", "--no-fetch"];
    const compareArgs = [base, "--no-fetch"];
    const board = await cli(boardArgs, dir, env);
    const comparison = await cli(compareArgs, dir, env);
    expect(board.status, board.stderr).toBe(0);
    expect(comparison.status, comparison.stderr).toBe(0);
    const boardResults = validateAll(board.stdout, "stdout").filter((record) => record.event === "result");
    expect(boardResults.map((record) => record._schema.id)).toEqual(["footprint.integration_board"]);
    const comparisonResults = validateAll(comparison.stdout, "stdout").filter((record) => record.event === "result");
    expect(comparisonResults.map((record) => record._schema.id)).toEqual(CHANGED_RANGE_RESULTS);
    expect(comparisonResults[0]).toMatchObject({ range: `${base}...HEAD`, composition: { files: 1, added: 1, removed: 1 } });
    const boardHuman = await cli([...boardArgs, "--human"], dir, env);
    const comparisonHuman = await cli([...compareArgs, "--human"], dir, env);
    expect(boardHuman.status, boardHuman.stderr).toBe(0);
    expect(comparisonHuman.status, comparisonHuman.stderr).toBe(0);
    expect(boardHuman.stdout.trimStart()).toStartWith("# Footprint integration board\n");
    expect(comparisonHuman.stdout.trimStart()).toStartWith("# Footprint\n");
    const reference = readFileSync(join(ROOT, "docs/topics/output/README.md"), "utf8");
    expect(reference.includes(`footprint ${base} --human`), "The output reference should show the qualified board ref").toBe(true);
  });

  test("the landing result follows the composition result in the same run", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    const results = out.filter((o) => o.event === "result");
    expect(results.map((o) => `${o._schema.id}@${o._schema.version}`)).toEqual(["footprint.composition@1.7.0", "footprint.landing@1.1.0", "footprint.blast_radius@1.7.0", "footprint.credential_evidence@1.0.0", "footprint.patch_comparisons@1.0.0", "footprint.overlap@2.10.0", "footprint.cochanges@1.0.0"]);
    const landing = results[1] as Line & {
      before_merge: { unguarded: boolean; guards: unknown[]; unguarded_because: string; items: unknown[] };
      after_merge: { read: { file: string; present: boolean }[]; steps: unknown[]; declared: boolean; nothing_to_do: boolean; statement: string };
      digest: string;
    };
    expect(typeof landing.before_merge.unguarded).toBe("boolean");
    expect(landing.before_merge.unguarded_because.length).toBeGreaterThan(0);
    expect(landing.after_merge.read.map((d) => d.file)).toEqual(["RELEASE.md", "AGENTS.md"]);
    expect(landing.after_merge.statement.length).toBeGreaterThan(0);
    expect(landing.digest).toMatch(/^[0-9a-f]{64}$/);
    const receipt = receiptOf(out);
    expect(resultsInBundle(receipt, receiptPathOf(out)).length).toBe(7);
  });

  test("--human puts the landing plan after the changed files", async () => {
    const r = await shared([RANGE, "--human"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("# Footprint");
    expect(r.stdout).toContain("## Landing");
    const summary = decodeSummary(r.stdout);
    expect(summary?.subject).toMatch(/^[a-f0-9]{40}$/);
    expect(summary?.base).toMatch(/^[a-f0-9]{40}$/);
    expect(summary?.receipt).toMatch(/^[0-9A-Z]{26}$/);
    expect(r.stdout).toContain("### After merge");
    expect(r.stdout.indexOf("## Where it changed")).toBeLessThan(r.stdout.indexOf("## Landing"));
    expect(r.stdout.indexOf("## Landing")).toBeLessThan(r.stdout.indexOf("### After merge"));
  });

  test("--help and --schema are runs that describe the tool", async () => {
    const help = await cli(["--help"]);
    expect(help.status).toBe(0);
    const h = validateAll(help.stdout, "stdout");
    expect(h[0]!.event).toBe("run"); expect(h.at(-1)!.event).toBe("end");
    expect(h.filter((o) => o.event === "command").map((o) => o.name)).toEqual(["footprint"]);
    expect(h.filter((o) => o.event === "schema").map((o) => `${o.id}@${o.version}`)).toEqual(["footprint.composition@1.7.0", "footprint.landing@1.1.0", "footprint.blast_radius@1.7.0", "footprint.overlap@2.10.0", "footprint.patch_comparisons@1.0.0", "footprint.dependency_registry@1.0.0", "footprint.configuration_names@1.0.0", "footprint.revert_scenarios@1.0.0", "footprint.persisted_formats@1.0.0", "footprint.credential_evidence@1.0.0", "footprint.test_results@1.0.0", "footprint.cochanges@1.0.0", "parley.error@2.0.0", "parley.startup.failed@1.0.0"]);
    const schema = await cli(["--schema"]);
    const s = validateAll(schema.stdout, "stdout");
    expect(s.filter((o) => o.event === "schema").length).toBeGreaterThan(2);
    receiptOf(s);
  });

  test("a failed local presence batch keeps a valid overlap result with its diagnostic", async () => {
    const repo = historyClone();
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "presence-gh-"));
    const realGit = Bun.which("git")!;
    const git = (...args: string[]) => {
      const run = Bun.spawnSync([realGit, ...args], { cwd: repo, env: ISOLATED_GIT_ENV, stdout: "pipe", stderr: "pipe" });
      if (run.exitCode !== 0) throw new Error(run.stderr.toString());
      return run.stdout.toString().trim();
    };
    const shim = join(tools, "git");
    writeFileSync(shim, `#!/bin/sh\ncase "$1 $2" in "cat-file --batch-check="*) echo 'fixture presence transport failed' >&2; exit 128;; esac\nexec "${realGit}" "$@"\n`);
    chmodSync(shim, 0o755);
    symlinkSync(join(BIN, "node"), join(tools, "node"));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const base = git("rev-parse", "signature~1");
    const head = git("rev-parse", "signature");
    const peer = git("rev-parse", "tests");
    const path = git("diff", "--name-only", base, head).split("\n").find((name) => name.endsWith(".ts"));
    if (path === undefined) throw new Error("The signature fixture must change a TypeScript file.");
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      login: "fixture", head, pr: 100, comments: [], calls: [],
      pulls: [{ number: 80, title: "peer", isDraft: false, headRefOid: peer, headRefName: "peer", baseRefName: "main", baseRefOid: base, isCrossRepository: false }],
      files: { 80: [path] }, repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
    }));
    // Symbol analysis needs a resolved outliner. The injected Git failure occurs before it calls Graft.
    const graft = join(tools, "graft");
    writeFileSync(graft, "#!/bin/sh\nexit 1\n");
    chmodSync(graft, 0o755);
    const run = await cli([RANGE, "--no-fetch"], repo, { PATH: tools, FAKE_GH_STATE: state, FOOTPRINT_GRAFT: graft });
    expect(run.status).toBe(0);
    const lines = validateAll(run.stdout, "stdout");
    expect(lines.find((line) => line._schema.id === "footprint.overlap")).toMatchObject({
      overlap: { overlapping: [{ number: 80, symbolLevel: { level: "undetermined", files: [{
        path, code: "git.show_failed", reason: expect.stringContaining("fixture presence transport failed"),
      }] } }] },
    });
  });

  test("an explicit target produces a baseline revert even when gh is unavailable", async () => {
    const result = await cli([RANGE, "--target", "signature~1", "--no-fetch"]);
    expect(result.status).toBe(0);
    const lines = validateAll(result.stdout, "stdout");
    expect(lines.find((record) => record._schema.id === "footprint.revert_scenarios")).toMatchObject({
      checkpoints: [{ wave: 0, pull_requests: [], result: "clean" }],
      excluded_pull_requests: [],
      waves_limitation: "gh is not installed or not on PATH",
    });
    const receipt = receiptOf(lines).find((record) => record._schema.id === "footprint.revert_scenarios");
    expect(receipt?.markdown).toContain("| Target alone | — | Clean text merge |");
    const report = await cli([RANGE, "--target", "signature~1", "--no-fetch", "--human"]);
    expect(report.stdout).toContain("| Target alone | — | Clean text merge |");
    expect(report.stdout).toContain("gh is not installed or not on PATH");
  });

  test("persisted-format signals carry exact hunk and decoder locations", async () => {
    const dir = mkdtempSync(join(OUTLINE_SCRATCH, "persisted-formats-"));
    function git(...args: string[]): string {
      const run = Bun.spawnSync(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV, stderr: "pipe" });
      if (run.exitCode !== 0) throw Error(run.stderr.toString());
      return run.stdout.toString().trim();
    }
    git("init", "-qb", "main");
    mkdirSync(join(dir, "src"));
    mkdirSync(join(dir, "schemas"));
    writeFileSync(join(dir, "src/codec.ts"), 'import type { Durable } from "./store.ts";\nexport const read = () => decode<Durable>();\n');
    writeFileSync(join(dir, "src/store.ts"), "export interface Durable { value: string }\n");
    writeFileSync(join(dir, "schemas/record.schema.json"), '{"type":"string"}\n');
    git("add", "-A");
    git("commit", "--no-gpg-sign", "-qm", "base");
    const base = git("rev-parse", "HEAD");
    writeFileSync(join(dir, "src/store.ts"), "export interface Durable { value: string; at: number }\n");
    writeFileSync(join(dir, "schemas/record.schema.json"), '{"type":"number"}\n');
    git("add", "-A");
    git("commit", "--no-gpg-sign", "-qm", "update format");
    const head = git("rev-parse", "HEAD");
    const run = await cli([`${base}..${head}`, "--no-fetch"], dir);
    expect(run.status).toBe(0);
    const wire = validateAll(run.stdout, "stdout");
    const evidence = wire.find((record) => record._schema.id === "footprint.persisted_formats");
    expect(evidence).toMatchObject({ base_commit: base, head_commit: head });
    expect(evidence?.hunks).toMatchObject([
      { path: "schemas/record.schema.json", path_evidence: ["schemas/record.schema.json"] },
      { path: "src/store.ts", lexical_types: [
        { name: "Durable", side: "base", decoder_mentions: [{ file: "src/codec.ts", line: 2 }] },
        { name: "Durable", side: "head", decoder_mentions: [{ file: "src/codec.ts", line: 2 }] },
      ] },
    ]);
    const receipt = receiptOf(wire).find((record) => record._schema.id === "footprint.persisted_formats");
    expect(receipt?.markdown).toContain("Decoder or recovery name match");
  });

  test("overlap follows patch comparisons and states its limitation when gh is unavailable", async () => {
    const r = await shared([RANGE]);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    expect(out.filter((o) => o.event === "result").map((o) => o._schema.id)).toEqual(CHANGED_RANGE_RESULTS);
    const overlap = out.find((o) => o.event === "result" && o._schema.id === "footprint.overlap") as (Line & {
      overlap: { available: boolean; code: string; reason: string; summary: string };
      digest: string;
    }) | undefined;
    if (overlap === undefined) throw new Error("Expected the overlap result");
    expect(overlap._schema).toEqual({ id: "footprint.overlap", version: "2.10.0" });
    expect(overlap.overlap.available).toBe(false);
    expect(overlap.overlap.code).toBe("gh.not_found");
    expect(overlap.overlap.reason).toContain("gh");
    expect(overlap.overlap.summary).toContain("unavailable");
    expect(overlap.digest).toMatch(/^[0-9a-f]{64}$/);
    const receipt = receiptOf(out);
    expect(receipt.some((o) => o.event === "result" && o._schema.id === "footprint.overlap")).toBe(true);
    expect(receipt.some((o) => o.event === "receipt.step" && /overlap/.test(String(o.decision)))).toBe(true);
  });

  test("co-change evidence uses the explicit target and reaches the receipt and report", async () => {
    const target = Bun.spawnSync(["git", "rev-parse", "docs"], { cwd: REPO, env: ISOLATED_GIT_ENV }).stdout.toString().trim();
    const args = [RANGE, "--target", target];
    const run = await shared(args);
    expect(run.status).toBe(0);
    const lines = validateAll(run.stdout, "stdout");
    const record = lines.find((line) => line.event === "result" && line._schema.id === "footprint.cochanges");
    expect(record).toMatchObject({
      status: "available", target_commit: target,
      window: { first_commit: target, history_capped: false },
    });
    const receipt = receiptOf(lines).find((line) => line._schema.id === "footprint.cochanges");
    expect(receipt?.markdown).toContain("## Often changed together");
    expect(receipt?.markdown).toMatch(/_Table \d+\. Co-change evidence by touched path\._/);
    const human = await shared([...args, "--human"]);
    expect(human.stdout).toContain("## Often changed together");
    expect(human.stdout).toContain("See the sampled co-changes.");
    expect(human.stdout.match(/^\| Table \d+ \| Co-change evidence by touched path\. \|/gm)).toHaveLength(1);
    expect(readEvaluation(human.stdout)?.head).toMatch(/^[0-9a-f]{40}$/);
  });

  test("--human carries the overlap section, including the stated limitation", async () => {
    const r = await shared([RANGE, "--human"]);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain("## Intersecting work");
    expect(r.stdout).toContain("Cross-pull-request overlap unavailable");
  });

  test("a renamed file is reported under its new path", async () => {
    const r = await shared(["rename~1..rename"]);
    expect(r.status).toBe(0);
    const files = receiptOf(validateAll(r.stdout, "stdout")).find((o) => o.event === "result" && Array.isArray(o.files))!.files as Array<{ path: string }>;
    expect(files.map((f) => f.path).sort()).toEqual(["src/cli.ts", "src/helpers.ts"]);
  });

  test("a README-only range is a docs result with no symbol to look up", async () => {
    const r = await shared(["docs~1..docs"]);
    expect(r.status).toBe(0);
    const results = validateAll(r.stdout, "stdout").filter((o) => o.event === "result");
    const composition = results[0] as Line & { composition: { files: number; byCategory: Array<{ category: string; files: number }> } };
    expect(composition.composition.files).toBe(1);
    expect(composition.composition.byCategory.map((c) => c.category)).toEqual(["docs"]);
    expect(composition.markdown_placements).toMatchObject({
      files: [{
        path: "README.md",
        hunks: [{
          base: { start: 3, count: 0 },
          head: { start: 4, count: 2 },
          locations: [{ kind: "heading", path: ["fixture"], line: 1, new: false }],
        }],
      }],
    });
    const ex = (results[2] as Line & { exports: { available: boolean; counts?: Record<string, number> } }).exports;
    if (ex.available) expect(ex.counts).toMatchObject({ added: 0, removed: 0, signature_changed: 0, call_sites: 0 });
  });

  /**
   * The one test that runs against this repository's own history, so the real-world path (a large
   * tree, real graft output on real source) still runs. It asserts only what holds of any commit.
   */
  test("smoke: this repository's last commit validates line by line and closes with end", async () => {
    const r = await cli(["HEAD~1..HEAD"], ROOT);
    expect(r.status).toBe(0);
    const out = validateAll(r.stdout, "stdout");
    validateAll(r.stderr, "stderr");
    expect(out.at(-1)).toMatchObject({ event: "end", status: 0 });
    const optional = new Set(["footprint.dependency_registry", "footprint.configuration_names", "footprint.persisted_formats", "footprint.cochanges"]);
    expect(out.filter((o) => o.event === "result" && !optional.has(o._schema.id)).map((o) => o._schema.id)).toEqual(STANDARD_RESULTS);
  });
});

describe("attributable CI test results", () => {
  test("a rate-limited base check reports one tests read even when search has no terms", async () => {
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "limited-ci-gh-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      login: "fixture", pr: 100, comments: [], calls: [], pulls: [],
      repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
      api: { "repos/example/project/check-runs/92": { err: "API rate limit exceeded", code: 1 } },
    }));
    const human = await cli([RANGE, "--no-fetch", "--ci-checks", "42:92:93", "--human"],
      historyClone(), { PATH: tools, FAKE_GH_STATE: state });
    expect(human.status).toBe(0);
    expect(human.stdout.match(/Remote reads/g)).toHaveLength(1);
    expect(human.stdout).toContain("tests 1, symbols 0, patches 0, merged 0, pulls 0, issues 0, search 0, registry 0");
  });

  test("emits an independent validated result for the selected revisions and reads the same finding in the report", async () => {
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "ci-check-gh-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const clone = historyClone();
    const pin = (ref: string) => {
      const git = Bun.spawnSync([join(BIN, "git"), "rev-parse", ref], { cwd: clone, env: ISOLATED_GIT_ENV });
      expect(git.exitCode).toBe(0);
      return git.stdout.toString().trim();
    };
    const base = pin("signature~1");
    const head = pin("signature");
    const check = (id: number, sha: string, outcome: string) => ({
      id, app: { id: 42 }, head_sha: sha, status: "completed",
      output: { summary: JSON.stringify({
        version: 1, checkedOutCommit: sha, run: `pipeline-${id}`,
        jobs: [{
          attempt: 1, job: `unit-${id}`, context: { target: "web", suite: "unit", shard: "only", options: [], matrix: [] },
          result: { state: "results", cases: [{ name: "renders", parameters: ["safe"], outcomes: [outcome] }] },
        }],
      }) },
    });
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      login: "fixture", head, pr: 100, comments: [], calls: [], pulls: [],
      repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
      api: {
        "repos/example/project/check-runs/92": { out: JSON.stringify(check(92, base, "passed")) },
        "repos/example/project/check-runs/93": { out: JSON.stringify(check(93, head, "failed")) },
      },
    }));
    const env = { PATH: tools, FAKE_GH_STATE: state };
    const args = [RANGE, "--no-fetch", "--ci-checks", "42:92:93"];
    const run = await cli(args, clone, env);
    expect(run.status).toBe(0);
    const lines = validateAll(run.stdout, "stdout");
    expect(lines.find((line) => line._schema.id === "footprint.test_results")).toMatchObject({
      repository: "example/project", base_commit: base, head_commit: head,
      sources: {
        base: { state: "observed", run: "pipeline-92", source: "https://github.com/example/project/runs/92" },
        head: { state: "observed", run: "pipeline-93", source: "https://github.com/example/project/runs/93" },
      },
      comparisons: [{ name: "renders", outcome: "passed-to-failed", base: [{ job: "unit-92" }], head: [{ job: "unit-93" }] }],
      limitations: [],
    });
    const sidecar = receiptOf(lines).find((line) => line._schema.id === "footprint.test_results")?.markdown;
    expect(sidecar).toContain("_Table 1. Observed CI test comparisons._");
    expect(sidecar).not.toContain("Table 0000");
    expect(sidecar).not.toContain("\u001f");
    const human = await cli([...args, "--human"], clone, env);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("CI test results");
    expect(human.stdout).toContain("Passed at base, failed at head");
    expect(human.stdout).toContain("💔 Breaks tests");
    expect(human.stdout).toContain(`CI reports that \`renders\` passed at the evaluated base \`${base}\` and failed at the evaluated head \`${head}\`.`);
    expect(human.stdout).toContain("https://github.com/example/project/runs/93");
  });

  test("preserves distinct CI identities and the unaffected source when a checkout is withheld", async () => {
    const tools = mkdtempSync(join(OUTLINE_SCRATCH, "ci-check-gh-"));
    for (const exe of ["git", "node"]) symlinkSync(join(BIN, exe), join(tools, exe));
    symlinkSync(process.execPath, join(tools, "bun"));
    symlinkSync(join(ROOT, "test", "fixtures", "fake-gh", "gh"), join(tools, "gh"));
    const clone = cloneHistoryTo(join(tools, "repo"));
    const pin = (ref: string) => {
      const git = Bun.spawnSync([join(BIN, "git"), "rev-parse", ref], { cwd: clone, env: ISOLATED_GIT_ENV });
      expect(git.exitCode).toBe(0);
      return git.stdout.toString().trim();
    };
    const base = pin("signature~1");
    const git = (...args: string[]) => {
      const result = Bun.spawnSync([join(BIN, "git"), ...args], { cwd: clone, env: ISOLATED_GIT_ENV });
      expect(result.exitCode).toBe(0);
    };
    git("switch", "--detach", "signature");
    const names = ["a", "b"].map((letter) => ["gh", "p", "_", letter.repeat(36)].join(""));
    const alias = ["gh", "p", "_", "c".repeat(36)].join("");
    writeFileSync(join(clone, "synthetic.txt"), [`Bearer ${base}`, ...names, alias, ""].join("\n"));
    git("add", "synthetic.txt");
    git("-c", "user.name=Test Fixture", "-c", "user.email=fixture@example.test", "commit", "-m", "CI redaction fixture");
    const head = pin("HEAD");
    git("branch", alias, head);
    const caseNames = [...names.map((name) => "case " + name), "case !withheld-1!"];
    const check = (id: number, sha: string, outcome: string) => ({
      id, app: { id: 42 }, head_sha: sha, status: "completed",
      output: { summary: JSON.stringify({
        version: 1, checkedOutCommit: sha, run: `pipeline-${id}`,
        jobs: [{
          attempt: 1, job: `unit-${id}`, context: { target: "web", suite: "unit", shard: "only", options: [], matrix: [] },
          result: { state: "results", cases: caseNames.map((name, index) => ({
            name, parameters: [], outcomes: [index === 0 ? outcome : index === 1 ? (outcome === "passed" ? "failed" : "passed") : "passed"],
          })) },
        }],
      }) },
    });
    const state = join(tools, "state.json");
    writeFileSync(state, JSON.stringify({
      login: "fixture", head, pr: 100, comments: [], calls: [], pulls: [],
      repository: { nameWithOwner: "example/project", url: "https://github.com/example/project" },
      api: {
        "repos/example/project/check-runs/92": { out: JSON.stringify(check(92, base, "passed")) },
        "repos/example/project/check-runs/93": { out: JSON.stringify(check(93, head, "failed")) },
      },
    }));
    const env = { PATH: tools, FAKE_GH_STATE: state };
    const args = [`signature~1..${alias}`, "--no-fetch", "--ci-checks", "42:92:93"];
    const result = await cli(args, clone, env);
    if (result.status !== 0) {
      const codes = validateAll(result.stderr, "stderr").map(({ event, code }) => ({ event, code }));
      throw new Error(JSON.stringify(codes));
    }
    expect(result.status).toBe(0);
    const lines = validateAll(result.stdout, "stdout");
    const evidence = lines.find((line) => line._schema.id === "footprint.test_results");
    expect(evidence).toMatchObject({
      base_commit: null, head_commit: head,
      sources: { base: { state: "observed", checked_out_commit: null }, head: { state: "observed", checked_out_commit: head } },
    });
    const { event, t, seq, run, _schema, digest, ...semantic } = evidence!;
    expect(digest === createHash("sha256").update(canonical(semantic)).digest("hex")).toBe(true);
    const comparisons = evidence?.comparisons as readonly { name: string; outcome: string }[];
    const labels = comparisons.map(({ name }) => name);
    expect(comparisons.map(({ outcome }) => outcome)).toEqual(["passed-to-failed", "failed-to-passed", "unchanged"]);
    expect(new Set(labels).size).toBe(3);
    expect(labels[0]).not.toBe(caseNames[0]!);
    expect(labels[1]).not.toBe(caseNames[1]!);
    expect(labels[2]).toBe(caseNames[2]!);
    const receipt = receiptOf(lines).find((line) => line._schema.id === "footprint.test_results");
    expect(receipt?.comparisons).toEqual(comparisons);
    const human = await cli([...args, "--human"], clone, env);
    expect(human.status).toBe(0);
    expect(human.stdout).toContain("Checkout ID withheld");
    expect(receipt?.markdown).toContain("Checkout ID withheld");
    expect(human.stdout).toContain(`| \`${labels[0]}\` |`);
    expect(human.stdout).toContain(`| \`${labels[1]}\` |`);
    const output = result.stdout + result.stderr + JSON.stringify(receipt) + human.stdout;
    for (const secret of [...names, base, alias]) expect(output.includes(secret)).toBe(false);
    const ciSection = human.stdout.split("### CI test results\n")[1]?.split("\n## ", 1)[0];
    expect(ciSection).toBeDefined();
    expect(human.stdout.includes(base.slice(0, 12))).toBe(false);
    expect(String(receipt?.markdown).includes(base.slice(0, 12))).toBe(false);
    const sharedHead = Bun.spawnSync([join(BIN, "git"), "rev-parse", "HEAD", "docs^{commit}"], {
      cwd: REPO, env: ISOLATED_GIT_ENV,
    });
    expect(sharedHead.exitCode).toBe(0);
    const docs = pin("docs^{commit}");
    expect(sharedHead.stdout.toString().trim().split("\n")).toEqual([docs, docs]);
  });

  test("keeps an explicitly requested comparison visible when GitHub is unavailable", async () => {
    const run = await cli([RANGE, "--no-fetch", "--ci-checks", "42:-:93"]);
    expect(run.status).toBe(0);
    expect(validateAll(run.stdout, "stdout").find((line) => line._schema.id === "footprint.test_results")).toMatchObject({
      comparisons: [],
      limitations: [
        { side: "base", reason: "provider-error" },
        { side: "head", reason: "provider-error" },
      ],
    });
  });
});
