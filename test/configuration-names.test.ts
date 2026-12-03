import { expect, setDefaultTimeout, test } from "bun:test";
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
