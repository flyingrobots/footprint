import { expect, setDefaultTimeout, test } from "bun:test";
import { collectTestDeclarations } from "../src/test-declarations.ts";
import { memoryHunkGit } from "./fakes/git-hunks.ts";

setDefaultTimeout(0);

const path = "src/lib.rs";
const source = [
  "fn value() -> u32 { 1 }",
  "// #[test] fn line_comment() {}",
  'const SAMPLE: &str = r#"#[test] fn example() {}"#;',
  "/* #[cfg(test)] mod tests { #[test] fn block_comment() {} } */",
  "#[cfg(test)]",
  "mod tests {",
  "    #[test]",
  "    fn returns_one() {",
  "        assert_eq!(super::value(), 1);",
  "    }",
  "}",
  "#[test] fn standalone() {}",
  "fn unrelated() {}",
];

for (const side of ["base", "head"] as const) {
  test(`Rust inline tests count only changed test lines on the ${side} side`, async () => {
    const observed = [];
    for (const [index] of source.entries()) {
      const line = index + 1;
      const base = { start: line, count: side === "base" ? 1 : 0 };
      const head = { start: line, count: side === "head" ? 1 : 0 };
      const range = { base: "base", head: "head" };
      const git = memoryHunkGit({
        ...range,
        files: new Map([[`${side}\0${path}`, source.join("\n")]]),
        hunks: new Map([[path, [{ base, head }]]]),
      });
      const { testDeclarations, rustTestsChanged } = await collectTestDeclarations(
        [{ path, added: head.count, removed: base.count, binary: false }], range, git, new Set(),
      );
      if (rustTestsChanged) observed.push(line);
      const names = line === 8 ? [{ path, line, name: "returns_one" }]
        : line === 12 ? [{ path, line, name: "standalone" }] : [];
      expect(testDeclarations).toEqual({
        added: side === "head" ? names : [],
        removed: side === "base" ? names : [],
        unavailable: [],
      });
    }
    // Lines 5–11 are the test-only module. Line 12 is a separate test.
    expect(observed).toEqual([5, 6, 7, 8, 9, 10, 11, 12]);
  });
}
