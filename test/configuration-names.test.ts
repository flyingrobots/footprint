import { expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Ajv2020 from "ajv/dist/2020.js";
import { CONFIGURATION_SCHEMA, CONFIGURATION_TYPE } from "../src/adapters/output.ts";
import { ISOLATED_GIT_ENV } from "./history.ts";
import { readConfigurationEvidence } from "../src/configuration-evidence.ts";
import { configurationNames } from "../src/configuration-names.ts";

setDefaultTimeout(0);

test("names JS and Bun literal reads and recognized long flags", () => {
  const text = [
    "// process.env.COMMENT",
    "const primary = process.env.PRIMARY ?? 'fallback';",
    "const secondary = Bun.env.SECONDARY;",
    "process.env.SETUP = 'assigned';",
    "const sample = 'Bun.env.DOCUMENTED';",
    "program.option('--enabled <value>', 'configure it');",
    "console.log('--unrelated');",
    "/*",
    " * process.env.BLOCK_COMMENT",
    " */",
  ].join("\n");
  expect(configurationNames("src/main.ts", text)).toEqual([
    { name: "PRIMARY", kind: "environment", line: 2 },
    { name: "SECONDARY", kind: "environment", line: 3 },
    { name: "--enabled", kind: "flag", line: 6 },
  ]);
});

test("names Rust environment reads and Clap flags", () => {
  const text = [
    'let token = std::env::var("SESSION").unwrap_or_default();',
    '#[arg(long = "output-file")]',
    "output: String,",
    'std::env::set_var("SETUP", "value");',
    'let sample = r#"std::env::var("EXAMPLE")"#;',
  ].join("\n");
  expect(configurationNames("src/main.rs", text)).toEqual([
    { name: "SESSION", kind: "environment", line: 1 },
    { name: "--output-file", kind: "flag", line: 2 },
  ]);
});

test("names Python environment reads, default values, and argparse definitions", () => {
  const text = [
    'result = os.getenv("LIMIT", "0")',
    'other = os.environ["PORT"]',
    'os.environ["SETUP"] = "fixture"',
    '# os.getenv("COMMENT")',
    'parser.add_argument("--sample", action="store_true")',
    'doc = """',
    'os.getenv("EXAMPLE")',
    '"""',
  ].join("\n");
  expect(configurationNames("script.py", text)).toEqual([
    { name: "LIMIT", kind: "environment", line: 1 },
    { name: "PORT", kind: "environment", line: 2 },
    { name: "--sample", kind: "flag", line: 5 },
  ]);
});

test("excludes existing base reads and measures exact mentions outside each changed source file", async () => {
  const tree = new Map([
    ["base:src/old.ts", "const old = process.env.EXISTING;\n"],
    ["head:src/use.ts", "const again = process.env.EXISTING;\nconst fresh = process.env.FRESH;\nconst alone = process.env.ALONE;\n"],
    ["head:README.md", "Set FRESH to begin. ALONE_SUFFIX is unrelated.\n"],
    ["head:.env.example", "FRESH=example\n"],
  ]);
  const git = {
    async targetCandidatePaths(commit: string) {
      return commit === "base" ? ["src/old.ts"] : ["src/use.ts", "README.md", ".env.example"];
    },
    async readTargetText(commit: string, path: string) { return tree.get(commit + ":" + path) ?? ""; },
    async readFile() { return null; },
    async diffHunks() { return [{ base: { start: 0, count: 0 }, head: { start: 1, count: 3 } }]; },
  };
  const changes = [{ path: "src/use.ts", added: 3, removed: 0, binary: false }];
  const report = await readConfigurationEvidence(git, { base: "base", head: "head" }, changes, new Set());
  expect(report).toEqual({
    base: "base", head: "head", limitations: [],
    names: [
      { name: "FRESH", kind: "environment", novelty: "new", reads: [{ path: "src/use.ts", line: 2 }],
        mentions: { status: "available", files: ["README.md", ".env.example"] } },
      { name: "ALONE", kind: "environment", novelty: "new", reads: [{ path: "src/use.ts", line: 3 }],
        mentions: { status: "available", files: [] } },
    ],
  });
});

test("the CLI reports pinned configuration names, locations and mentions without emitting values", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-config-names-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: ISOLATED_GIT_ENV, encoding: "utf8" });
  const commit = (message: string) => {
    git("add", ".");
    git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message);
  };
  git("init", "-q");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "old.ts"), "const old = process.env.EXISTING;\n");
  commit("base");
  writeFileSync(join(dir, "src", "new.ts"), [
    "const existing = process.env.EXISTING;",
    "const a = process.env.FRESH;",
    "const b = Bun.env.ALONE;",
    "program.option('--output <file>', 'write a file');",
  ].join("\n") + "\n");
  writeFileSync(join(dir, ".env.example"), "FRESH=REDACTED_FIXTURE_FIELD_VALUE\n");
  writeFileSync(join(dir, "README.md"), "Use --output <file>. ALONE_SUFFIX is a separate name.\n");
  commit("new reads");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const gitPath = Bun.which("git");
  if (gitPath === null) throw Error("Git fixture needs git");
  symlinkSync(gitPath, join(bin, "git"));
  const invoke = (...flags: string[]) => execFileSync(process.execPath, [
    join(import.meta.dir, "../src/cli.ts"), "HEAD^..HEAD", "--no-fetch", ...flags,
  ], { cwd: dir, env: { ...ISOLATED_GIT_ENV, PATH: bin, FOOTPRINT_GRAFT: "/missing-graft" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const wire = invoke();
  const record = wire.trim().split("\n").map((line) => JSON.parse(line))
    .find((line) => line.event === "result" && line._schema.id === CONFIGURATION_TYPE.id);
  expect(new Ajv2020({ strict: false }).validate(CONFIGURATION_SCHEMA, record)).toBe(true);
  expect(record.names).toMatchObject([
    { name: "FRESH", novelty: "new", reads: [{ path: "src/new.ts", line: 2 }], mentions: { files: [".env.example"] } },
    { name: "ALONE", novelty: "new", reads: [{ path: "src/new.ts", line: 3 }], mentions: { files: [] } },
    { name: "--output", novelty: "new", reads: [{ path: "src/new.ts", line: 4 }], mentions: { files: ["README.md"] } },
  ]);
  expect(wire).not.toContain("REDACTED_FIXTURE_FIELD_VALUE");
  const report = invoke("--human");
  expect(report).toContain("Mentioned nowhere else");
  expect(report).toContain("Configuration names on added source lines.");
  expect(report).not.toContain("REDACTED_FIXTURE_FIELD_VALUE");
});

test("requires complete literal arguments rather than prefixes of dynamic names", () => {
  expect(configurationNames("src/app.ts", [
    "program.option('-p, --port <value>', 'Port');",
    "program.option('--dynamic-' + suffix, 'Port');",
    "const note = `outer ${`nested Bun.env.PROSE`} process.env.TEMPLATE_PROSE`;",
  ].join("\n"))).toEqual([{ name: "--port", kind: "flag", line: 1 }]);
  expect(configurationNames("src/app.tsx", "const page = <pre>process.env.JSX_PROSE</pre>;")).toEqual([]);
  expect(configurationNames("src/main.rs", [
    'let dynamic = std::env::var("DYNAMIC_RUST_".to_owned() + &suffix);',
    'let flagged = Arg::new("test").long("dynamic-" + suffix);',
  ].join("\n"))).toEqual([]);
  expect(configurationNames("script.py", [
    'value = os.getenv("DYNAMIC_PY_" + suffix())',
    'os.environ["PURE_PY_WRITE"], other = value',
    'parser.add_argument("--dynamic-" + suffix)',
  ].join("\n"))).toEqual([]);
});

test("recognizes reads beside multiline writes and masks regex and JSX text", () => {
  expect(configurationNames("src/app.tsx", [
    'const page = <pre title="minimum < maximum">process.env.JSX_ATTR_PROSE</pre>;',
    "if (valid) /process.env.REGEX_PROSE/.test(text);",
    "({ assigned: process.env.DESTRUCTURE_WRITE } = from);",
    "const value = process.env.REAL_JS_READ;",
  ].join("\n"))).toEqual([{ name: "REAL_JS_READ", kind: "environment", line: 4 }]);
  expect(configurationNames("settings.py", [
    "(",
    '    os.environ["PURE_MULTILINE_WRITE"],',
    "    already,",
    ') = ("first", "second")',
    'del already, os.environ["PURE_SECOND_DELETE"]',
    'consume(os.environ["REAL_PY_READ"], mode=True)',
  ].join("\n"))).toEqual([{ name: "REAL_PY_READ", kind: "environment", line: 6 }]);
});

test("recognizes destructuring defaults while masking conditional regex and JSX text", () => {
  const source = [
    "let account;",
    "({ account = process.env.REAL_DEFAULT_READ } = from);",
    "const regex = valid ? /process.env.TERNARY_REGEX_PROSE/ : null;",
    '<pre title={total < 5 ? "small" : "large"}>process.env.JSX_CONDITION_PROSE</pre>',
  ].join("\n");
  expect(configurationNames("src/view.tsx", source)).toEqual([{ name: "REAL_DEFAULT_READ", kind: "environment", line: 2 }]);
});

test("loop assignment targets exclude writes but retain key and iterable reads (#269)", () => {
  const source = [
    "for ({ nested: { [process.env.KEY]: process.env.OUT } } of rows) {}",
    "for ([{ value: Bun.env.DEST }] of process.env.ITEMS) {}",
    "for (process.env.NAME in entries) {}",
    "if (process.env.FIELD in entries) use(entries);",
  ].join("\n");
  expect(configurationNames("src/app.ts", source)).toEqual([
    { name: "KEY", kind: "environment", line: 1 },
    { name: "ITEMS", kind: "environment", line: 2 },
    { name: "FIELD", kind: "environment", line: 4 },
  ]);
});

test("nested destructuring writes do not count as environment reads (#269)", () => {
  const source = [
    "({ nested: { value: process.env.SETTING } } = input);",
    "[{ flags: [, [Bun.env.MODE]] }] = rows;",
    "({ defaults: [process.env.PORT = process.env.DEFAULT_PORT] } = input);",
    "({ nested: { [process.env.KEY]: Bun.env.VALUE } } = input);",
    "({ nested: { value = { mode: Bun.env.DEFAULT_MODE } } } = input);",
    "const current = process.env.SETTING;",
    "({ nested: { value: target[process.env.FIELD] = fallback } } = input);",
    "[{ label: name = Bun.env.LABEL, ...process.env.REST }] = input;",
    "const config = { nested: { field: Bun.env.VALUE } };",
    "if (enabled) [{ value: process.env.CONDITIONAL }] = rows;",
  ].join("\n");
  expect(configurationNames("src/app.ts", source)).toEqual([
    { name: "DEFAULT_PORT", kind: "environment", line: 3 },
    { name: "KEY", kind: "environment", line: 4 },
    { name: "DEFAULT_MODE", kind: "environment", line: 5 },
    { name: "SETTING", kind: "environment", line: 6 },
    { name: "FIELD", kind: "environment", line: 7 },
    { name: "LABEL", kind: "environment", line: 8 },
    { name: "VALUE", kind: "environment", line: 9 },
  ]);
});

test("a nested write at base does not hide the first added environment read (#269)", async () => {
  const git = {
    async targetCandidatePaths() { return ["src/app.ts"]; },
    async readTargetText(commit: string) {
      return commit === "base" ? "({ nested: { value: process.env.SETTING } } = input);" : "use(process.env.SETTING);";
    },
    async readFile() { return null; },
    async diffHunks() { return [{ base: { start: 1, count: 1 }, head: { start: 1, count: 1 } }]; },
  };
  const changes = [{ path: "src/app.ts", added: 1, removed: 1, binary: false }];
  const report = await readConfigurationEvidence(git, { base: "base", head: "head" }, changes, new Set());
  expect(report?.names).toMatchObject([
    { name: "SETTING", kind: "environment", novelty: "new", reads: [{ path: "src/app.ts", line: 1 }] },
  ]);
});

test("nested assignment keys can span several tokens while computed keys still read (#269)", () => {
  const source = [
    "({ 10: process.env.SETTING } = input);",
    "({ 21: { 0xFF: Bun.env.MODE }, 1_000: [process.env.PORT] } = input);",
    "({ 1.5: { [lookup(process.env.KEY, key)]: process.env.VALUE } } = input);",
    "({ 1e+4: { value = enabled ? 0 : process.env.FALLBACK } } = input);",
  ].join("\n");
  expect(configurationNames("src/app.ts", source)).toEqual([
    { name: "KEY", kind: "environment", line: 3 },
    { name: "FALLBACK", kind: "environment", line: 4 },
  ]);
});

test("TypeScript assertions preserve assignment targets and genuine reads (#269)", () => {
  const source = [
    "({ value: process.env.SETTING! } = input);",
    "[process.env.ARRAY as string] = input;",
    "({ nested: [Bun.env.MODE as string | undefined] } = input);",
    "[target[process.env.KEY as string], value = Bun.env.FALLBACK!] = input;",
    "const result = process.env.SETTING!;",
    "const mode = Bun.env.MODE as string;",
  ].join("\n");
  expect(configurationNames("src/app.ts", source)).toEqual([
    { name: "KEY", kind: "environment", line: 4 },
    { name: "FALLBACK", kind: "environment", line: 4 },
    { name: "SETTING", kind: "environment", line: 5 },
    { name: "MODE", kind: "environment", line: 6 },
  ]);
});

test("semicolon-free statements distinguish array writes from continued subscripts (#269)", () => {
  const source = [
    "let unused",
    "[process.env.SETTING] = input;",
    "debugger",
    "[Bun.env.MODE] = input;",
    "receiver",
    "[process.env.KEY] = input;",
    "const obj = receiver",
    "[Bun.env.OTHER] = input;",
  ].join("\n");
  expect(configurationNames("src/app.js", source)).toEqual([
    { name: "KEY", kind: "environment", line: 6 },
    { name: "OTHER", kind: "environment", line: 8 },
  ]);
});

test("a long source expression does not exhaust the assignment walk (#269)", () => {
  const source = "const result = process.env.SOURCE" + " + item".repeat(35000) + ";\n[process.env.DEST] = row;";
  expect(configurationNames("src/app.ts", source)).toEqual([{ name: "SOURCE", kind: "environment", line: 1 }]);
});

test("unparseable assignment depth marks added and base evidence incomplete (#269)", async () => {
  const deep = "[".repeat(35000) + "process.env.DEEP" + "]".repeat(35000) + " = input;";
  const git = {
    async targetCandidatePaths(commit: string) { return commit === "base" ? ["src/deep.ts"] : []; },
    async readTargetText(_commit: string, path: string) {
      return path === "src/deep.ts" ? deep : "use(process.env.READ);";
    },
    async readFile() { return null; },
    async diffHunks() { return [{ base: { start: 0, count: 0 }, head: { start: 1, count: 1 } }]; },
  };
  const changes = ["src/deep.ts", "src/app.ts"].map(path => ({ path, added: 1, removed: 0, binary: false }));
  const report = await readConfigurationEvidence(git, { base: "base", head: "head" }, changes, new Set());
  expect(report?.limitations).toMatchObject([
    { path: "src/deep.ts", stage: "added", reason: expect.stringContaining("depth") },
    { path: "src/deep.ts", stage: "base", reason: expect.stringContaining("depth") },
  ]);
  expect(report?.names).toMatchObject([{ name: "READ", novelty: "unconfirmed" }]);
});
