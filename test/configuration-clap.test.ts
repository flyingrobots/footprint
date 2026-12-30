import { expect, setDefaultTimeout, test } from "bun:test";
import { readConfigurationEvidence } from "../src/configuration-evidence.ts";

setDefaultTimeout(0);

for (const declaration of [
  'Arg::new("output").long("output-file");',
  '#[arg(long = "output-file")]',
  'Arg::new("output").long(r#"output-file"#);',
]) {
  test("excludes a flag already defined at base by " + declaration, async () => {
    const tree = new Map<string, string>();
    // Incidental text must not exhaust the 128-file base scan before the definition.
    for (let i = 0; i < 129; i++) tree.set("base:src/file" + i + ".rs", "// output-file");
    tree.set("base:src/options.rs", declaration);
    tree.set("base:src/sample.rs", 'let sample = "fresh";');
    tree.set("head:src/new.rs", 'arg.long("output-file");\narg.long("fresh");');
    const git = {
      async targetCandidatePaths(commit: string, literals: readonly string[]) {
        // Like git grep -F, only return files with a literal match.
        return [...tree].filter(([key, text]) => key.startsWith(commit + ":") && literals.some((s) => text.includes(s)))
          .map(([key]) => key.slice(commit.length + 1));
      },
      async readTargetText(commit: string, path: string) { return tree.get(commit + ":" + path) ?? ""; },
      async readFile() { return null; },
      async diffHunks() { return [{ base: { start: 0, count: 0 }, head: { start: 1, count: 2 } }]; },
    };
    const changes = [{ path: "src/new.rs", added: 2, removed: 0, binary: false }];
    const report = await readConfigurationEvidence(git, { base: "base", head: "head" }, changes, new Set());
    expect(report?.names.map(({ name, novelty }) => [name, novelty])).toEqual([["--fresh", "new"]]);
    expect(report?.limitations).toEqual([]);
  });
}
