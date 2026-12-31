import { expect, setDefaultTimeout, test } from "bun:test";
import { compose } from "../src/footprint.ts";
import { compositionSections } from "../src/render.ts";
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
      const { testDeclarations, rustTestScan } = await collectTestDeclarations(
        [{ path, added: head.count, removed: base.count, binary: false }], range, git, new Set(),
      );
      if (rustTestScan === "changed") observed.push(line);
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

async function changedLine(text: string | null, line: number) {
  const range = { base: "base", head: "head" };
  const git = memoryHunkGit({
    ...range,
    files: new Map(text === null ? [] : [[`head\0${path}`, text]]),
    hunks: new Map([[path, [{ base: { start: line - 1, count: 0 }, head: { start: line, count: 1 } }]]]),
  });
  const changes = [{ path, added: 1, removed: 0, binary: false }];
  const { testDeclarations, rustTestScan } = await collectTestDeclarations(changes, range, git, new Set());
  const { opening } = compositionSections(compose(changes), changes, "base..head", null,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    0, undefined, rustTestScan);
  return { opening, testDeclarations };
}

test("an unreadable Rust file leaves a visible limitation instead of a negative observation", async () => {
  const { opening, testDeclarations } = await changedLine(null, 1);
  expect(testDeclarations.unavailable).toMatchObject([{ path, side: "head", code: "git.hunk_content_missing" }]);
  expect(opening).not.toContain("No test files changed");
  expect(opening).toContain("🦶 Treads lightly");
  expect(opening).toContain("The Rust test scan was incomplete.");
});

test("Rust test ranges include leading attributes in either order", async () => {
  for (const attrs of [["#[ignore]", "#[test]"], ["#[test]", "#[ignore]"]]) {
    const text = ["fn production() {}", "#[allow(dead_code)]", ...attrs, "fn slow() {}"].join("\n");
    for (const line of [3, 2, 4]) {
      expect((await changedLine(text, line)).opening).not.toContain("No test files changed");
    }
    expect((await changedLine(text, 1)).opening).toContain("No test files changed");
  }
});

test("Rust test-only initializers extend through their terminating semicolon", async () => {
  const text = [
    "#[cfg(test)]",
    "pub(crate) const VALUE: i32 = if true { 1 } else {",
    "    let value = 2;",
    "    value",
    "};",
    "const OTHER: i32 = 3;",
  ].join("\n");
  for (const line of [3, 4, 5]) {
    expect((await changedLine(text, line)).opening).not.toContain("No test files changed");
  }
  expect((await changedLine(text, 6)).opening).toContain("No test files changed");
});

test("a missing scan cannot establish that Rust test items stayed unchanged", () => {
  const changes = [{ path, added: 1, removed: 0, binary: false }];
  const { opening } = compositionSections(compose(changes), changes, "base..head");
  expect(opening).not.toContain("No test files changed");
  expect(opening).toContain("The Rust test scan was incomplete.");
});

test("Rust test ranges reach the body after braced const arguments in return types", async () => {
  for (const error of [
    "std::array::IntoIter<u8, { 1 + 1 }>",
    "Wrapper<fn() -> Value<{ if 2 > 1 { 2 } else { 1 } }>>",
  ]) {
    const text = [
      "#[test]",
      `fn example() -> Result<(), ${error}> {`,
      "    Ok(())",
      "}",
      "fn production() {}",
    ].join("\n");
    expect((await changedLine(text, 3)).opening).not.toContain("No test files changed");
    expect((await changedLine(text, 5)).opening).toContain("No test files changed");
  }
});

test("a test-only Rust comparison ends before the production return expression", async () => {
  const text = [
    "fn f(x: i32) -> i32 {",
    "    #[cfg(test)]",
    "    if x < 0 { panic!() }",
    "    x + 2",
    "}",
  ].join("\n");
  expect((await changedLine(text, 4)).opening).toContain("No test files changed");
  expect((await changedLine(text, 3)).opening).not.toContain("No test files changed");
});

test.each([
  ["let initializer", "fn f(x: bool) {", "let value = if x { 1 } else {\n2\n};", "production();", "}"],
  ["let with a separate semicolon", "fn f() {", "let value = { 1 }\n+ 2\n;", "production();", "}"],
  ["let pattern", "fn f() {", "let (value): Result<u8,\nu32> = Ok(1);", "production();", "}"],
  ["literal comparison", "fn f(mode: &str) {", "if mode == \"debug\" {\ncheck();\n}", "{ production(); }", "}"],
  ["block condition", "fn f() {", "if { let ready = true; ready } {\nassert!(ready());\n}", "{ production(); }", "}"],
  ["else if block condition", "fn f() {", "if false {} else if /* gap */ {\nready()\n} {\ncheck();\n} else {\nother();\n}", "{ production(); }", "}"],
  ["while block condition", "fn f() {", "'outer: while { ready() } {\nbreak 'outer;\n}", "{ production(); }", "}"],
  ["let block scrutinee", "fn f() {", "if let E::X { x } = { next() } {\ncheck(x);\n}", "{ production(); }", "}"],
  ["for block iterator", "fn f() {", "for S { x } in { items() } {\ncheck(x);\n}", "{ production(); }", "}"],
  ["arm block condition", "fn f() { match flag() {", "true => if { ready() } {\ncheck();\n}", "_ => production(),", "} }"],
  ["direct else", "fn f(x: bool) {", "if x { first(); } else {\nsecond();\n}", "production();", "}"],
  ["else if chain", "fn f(x: i32) {", "if x < 0 {}\n/* branch */ else if x > 0 {\nfirst();\n} else {\nsecond();\n}", "production();", "}"],
  ["comparison after a group", "fn f(x: i32) {", "if (x > 0) && x < 5 { first(); } else {\nsecond();\n}", "production();", "}"],
  ["field", "struct State {", "test_only: bool,", "production: u32,", "}"],
  ["field after a where bound", "struct State<T> where T: Fn() {", "callback: Result<T,\n()>,", "production: T,", "}"],
  ["field after nested bounds", "struct State<T> where T: FnMut([u8; 2], (u8, u8)) -> bool {", "callback: Result<T,\nOption<u8>>,", "production: T,", "}"],
  ["tuple variant field after a where bound", "enum State<T> where T: FnOnce() { Test(", "Result<T,\n()>,", "T,", "), }"],
  ["impl const argument", "struct Helper<const N: usize>;", "impl Helper<{ 1 + 1 }> {\nfn check() {\nassert!(ready());\n}\n}", "fn production() {}", ""],
  ["struct const default", "mod m {", "pub(crate) struct State<const N: usize = { 1 + 1 }> {\nvalues: [u8; N],\n}", "fn production() {}", "}"],
  ["tuple struct const default", "mod m {", "pub struct State<const N: usize = { 2 }>(\n[u8; N],\n);", "fn production() {}", "}"],
  ["closure field", "fn make() -> State { State {", "callback: |left,\nright| left + right,", "value: 1,", "} }"],
  ["move closure field", "fn make() -> State { State {", "callback: move |left: u8,\nright: u8| {\nleft + right\n},", "value: 1,", "} }"],
  ["closure pattern field", "fn make() -> State { State {", "callback: |S { x },\ny| x < y,", "value: 1,", "} }"],
  ["generic field", "struct State {", "pub(crate) callback: Result<fn(u8,\nu8) -> bool,\nOption<u32>>,", "production: u32,", "}"],
  ["unit variant", "enum State {", "TestOnly,", "Production,", "}"],
  ["tuple variant", "enum State {", "TestOnly(u32,\nbool),", "Production,", "}"],
  ["tuple field", "struct State(", "Option<u8>,", "u32,", ");"],
  ["tuple field after a bound", "struct State<F: Fn() -> u8>(", "Result<u8,\nF>,", "u32,", ");"],
  ["nested tuple field", "struct State(", "pub Result<Option<u8>,\nVec<u32>>,", "u32,", ");"],
  ["final tuple field", "struct State(", "Option<u8>", ");", ""],
  ["conditional initializer", "fn make(flag: bool) -> State { State {", "value: if flag { 1 } else {\n2\n},", "production: 1,", "} }"],
  ["continued initializer", "fn make() -> State { State {", "value: { 1 }\n+ 2,", "production: 1,", "} }"],
  ["last initializer", "fn make(flag: bool) -> State { State {", "value: if flag { 1 } else {\n2\n}", "}", "}"],
  ["initializer", "fn make(x: i32) -> State { State {", "debug: x < 0,", "value: 1,", "} }"],
  ["initializer with another comparison", "fn make(x: i32) -> State { State {", "debug: x<limit,", "ok: x > 0,", "} }"],
  ["for pattern", "fn f(xs: Vec<S>) {", "for S { x } in xs {\nassert!(x > 0);\n}", "production();", "}"],
  ["labelled for pattern", "fn f(xs: Vec<S>) {", "'outer: for S { inner: V { x } }\n/* gap */ in xs {\nbreak 'outer;\n}", "inspect();", "}"],
  ["while let pattern", "fn f(mut e: E) {", "while let E::X { x } = e {\nassert!(x > 0);\ne = next();\n}", "production();", "}"],
  ["while let alternatives", "fn f(e: E) {", "'scan: while let E::X { x } | E::Y { x }\n= e {\nbreak 'scan;\n}", "production();", "}"],
  ["loop before if", "fn f(x: bool) {", "loop { break; }", "if x { production(); }", "}"],
  ["match arm", "fn f(e: E) { match e {", "E::X { x } => {\nassert!(x > 0);\n}", "_ => production(),", "} }"],
  ["match guard", "fn f(e: E) { match e {", "E::X { x } if x < 0 =>\ncheck(x),", "_ => production(),", "} }"],
  ["alternative patterns", "fn f(e: E) { match e {", "| E::X { x }\n| E::Y { x } => {\ncheck(x);\n}", "| _ => production(),", "} }"],
  ["arm before a pipe", "fn f(x: i32) { match flag() {", "true => if x > 0 {\ncheck(x);\n}", "| _ => production(),", "} }"],
  ["arm if let", "fn f(flag: bool, e: E) { match flag {", "true => if let E::X { x } = e {\nassert!(x > 0);\n},", "_ => production(),", "} }"],
  ["arm if let alternatives", "fn f(e: E) { match flag() {", "true => if let E::X { x } | E::Y { x } = e {\ncheck(x);\n} else {\nother();\n}", "| _ => production(),", "} }"],
  ["arm while let", "fn f(mut e: E) { match flag() {", "true =>\nwhile let E::X { x } = e {\ncheck(x);\ne = next();\n}", "_ => production(),", "} }"],
  ["arm for", "fn f(xs: Vec<S>) { match flag() {", "true => 'outer: for S { x } in xs {\ncheck(x);\nbreak 'outer;\n}", "_ => production(),", "} }"],
  ["arm expression", "fn f(e: E) { match e {", "E::X { x } => if x > 0 {\ncheck(x);\n} else {\nother();\n},", "_ => production(),", "} }"],
  ["qualified unit arm", "fn f(e: E) { match e {", "E::Y =>\ncheck(),", "_ => production(),", "} }"],
  ["struct pattern", "fn check(x: E) {", "if let E::X { value } = x {\nassert!(value > 0)\n} else {\npanic!()\n}", "production();", "}"],
  ["nested struct pattern", "fn check(x: E) {", "if false {} else if let E::X { value: V { n } }\n= x {\nassert!(n > 0)\n}", "production();", "}"],
])("Rust guarded %s includes only the attributed element", async (_, scope, guarded, sibling, end) => {
  const guardedLines = ["#[cfg(test)]", ...guarded.split("\n")];
  const text = [scope, ...guardedLines, sibling, end].join("\n");
  // Only the sibling or the enclosing tuple's closing delimiter lies outside the guard.
  const observations = await Promise.all([...guardedLines, sibling].map(async (_, index) =>
    (await changedLine(text, index + 2)).opening.includes("No test files changed")));
  expect(observations).toEqual([...guardedLines.map(() => false), true]);
});

test.each(["base", "head"] as const)("Rust proptest bodies count without changing declarations on %s", async (side) => {
  const lines = [
    "proptest! {",
    "    fn generated(n in 0u8..=9) {",
    '        if n > 0 { prop_assert!(n <= 9, "}"); }',
    "        prop_assert!(n < 10);",
    "    }",
    "    fn another(n in { 0u8..=9 }) {",
    "        prop_assert!(n <= 9);",
    "    }",
    "}",
    "fn production() {}",
  ];
  const range = { base: "base", head: "head" };
  const observed = await Promise.all([3, 4, 5, 7, 10].map(async (line) => {
    const base = { start: line, count: Number(side === "base") };
    const head = { start: line, count: Number(side === "head") };
    const git = memoryHunkGit({
      ...range,
      files: new Map([[`${side}\0${path}`, lines.join("\n")]]),
      hunks: new Map([[path, [{ base, head }]]]),
    });
    const { rustTestScan, testDeclarations } = await collectTestDeclarations(
      [{ path, added: head.count, removed: base.count, binary: false }], range, git, new Set(),
    );
    return [rustTestScan, testDeclarations.added, testDeclarations.removed];
  }));
  // Body edits affect the observation alone. The final line is outside the macro.
  expect(observed).toEqual([
    ["changed", [], []], ["changed", [], []], ["changed", [], []], ["changed", [], []], ["unchanged", [], []],
  ]);
});
