import { createHash } from "node:crypto";
import type { ChangedLines, Span } from "../../src/symbols.ts";
import { fakeGitReads } from "./git-reads.ts";
import { memoryGraft } from "./graft.ts";

export interface SymbolBranch {
  readonly from?: string;
  readonly files: Readonly<Record<string, string>>;
  readonly changes?: Readonly<Record<string, ChangedLines>>;
}

export function changedAt(old: number[], next = old, blank: number[] = []): ChangedLines {
  return { binary: false, hunks: 1, old, new: next, blank: { old: [], new: blank } };
}

// Fixture outlines cover only the simple declarations used in these tests. The native adapter
// suite holds the symbol logic to a real graft answer, including its production span boundaries.
export function fixtureSpans(content: string): Span[] {
  const lines = content.split("\n");
  return lines.flatMap((line, i) => {
    const declaration = /^export function (\w+)/.exec(line);
    if (declaration === null) return [];
    let end = i;
    while (end < lines.length - 1 && !lines[end]!.startsWith("}")) end += 1;
    return [{ symbol: declaration[1]!, start: i + 1, end: end + 1 }];
  });
}

const id = (name: string) => createHash("sha1").update(name).digest("hex");

export function symbolHistory(
  base: Readonly<Record<string, string>>, branches: Readonly<Record<string, SymbolBranch>>,
  hidden: readonly string[] = [],
) {
  const main = id("main");
  const heads = Object.fromEntries(Object.keys(branches).map((name) => [name, id(name)]));
  const commits = new Set([main, ...Object.entries(heads).filter(([name]) => !hidden.includes(name)).map(([, commit]) => commit)]);
  const mergeBases = new Map<string, string>();
  const paths = new Map<string, string>();
  const blobs = new Map<string, string>();
  const changes = new Map<string, ChangedLines>();
  const outlines: Record<string, Record<string, Span[]>> = {};
  const trees: Record<string, Readonly<Record<string, string>>> = { main: base };
  function remember(commit: string, files: Readonly<Record<string, string>>) {
    for (const [path, content] of Object.entries(files)) {
      if (commits.has(commit)) {
        const blob = id(content);
        paths.set(`${commit}:${path}`, blob);
        blobs.set(blob, content);
      }
      (outlines[path] ??= {})[content] = fixtureSpans(content);
    }
  }
  remember(main, base);
  for (const [name, branch] of Object.entries(branches)) {
    const head = heads[name]!;
    const parent = trees[branch.from ?? "main"];
    if (parent === undefined) throw new Error(`The symbol fixture has no parent for ${name}`);
    const files = { ...parent, ...branch.files };
    trees[name] = files;
    remember(head, files);
    if (commits.has(head)) {
      mergeBases.set(`${main} ${head}`, main);
      for (const [path, edit] of Object.entries(branch.changes ?? {})) changes.set(`${main} ${head} ${path}`, edit);
    }
  }
  return { main, heads, git: fakeGitReads({ tracked: Object.keys(base), commits, mergeBases, paths, blobs, changes }), outliner: memoryGraft({ outlines }).outline };
}
