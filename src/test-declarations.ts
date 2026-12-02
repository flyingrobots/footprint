import { classify } from "./classify.ts";
import type { FileChange } from "./footprint.ts";
import type { HunkRange } from "./hunks.ts";
import type { CommitId, HunkGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

type Language = "javascript" | "rust" | "python";
type Declaration = { readonly name: string; readonly line: number };
type LocatedDeclaration = { readonly path: string; readonly name: string; readonly line: number };

export interface TestDeclarations {
  readonly added: readonly LocatedDeclaration[];
  readonly removed: readonly LocatedDeclaration[];
  readonly unavailable: readonly (Failure & { readonly path: string; readonly side: "base" | "head" | "both" })[];
}

function languageOf(path: string): Language | undefined {
  if (classify(path) !== "test") return;
  if (/\.[cm]?[jt]sx?$/i.test(path)) return "javascript";
  if (/\.rs$/i.test(path)) return "rust";
  if (/\.py$/i.test(path)) return "python";
}

type Delimiter = { readonly end: string; readonly escaped: boolean; readonly block: boolean };
const LEXICAL_START = {
  javascript: /\/\/|\/\*|["'`]|\//g,
  rust: /\/\/|\/\*|\b(?:br|r)(#*)"|"|'(?:\\.|[^'\\])'/g,
  python: /#|"""|'''|"|'/g,
} as const;

/** Keep positions while blanking strings and comments before looking for declaration syntax. */
const REGEX_LITERAL = /^\/(?:\\.|\[(?:\\.|[^\]\\])*\]|[^/\[\\])+\/[a-z]*/i;
const EXPRESSION_START = /(?:^|[=(:,!;?{}\[]|\breturn)\s*$/;

function codeLines(lines: readonly string[], language: Language): string[] {
  const start = new RegExp(LEXICAL_START[language]);
  let delimiter: Delimiter | undefined;
  let depth = 0;
  return lines.map((line) => {
    let code = "";
    let offset = 0;
    start.lastIndex = 0;
    while (offset < line.length) {
      if (delimiter !== undefined) {
        const character = line[offset];
        if (delimiter.escaped && character === "\\") {
          const length = Math.min(2, line.length - offset);
          code += " ".repeat(length);
          offset += length;
          continue;
        }
        if (delimiter.block && language === "rust" && line.startsWith("/*", offset)) {
          depth += 1;
          code += "  ";
          offset += 2;
          continue;
        }
        if (line.startsWith(delimiter.end, offset)) {
          code += " ".repeat(delimiter.end.length);
          offset += delimiter.end.length;
          depth -= 1;
          if (depth === 0) delimiter = undefined;
          continue;
        }
        code += " ";
        offset += 1;
        continue;
      }
      start.lastIndex = offset;
      const match = start.exec(line);
      if (match === null) return code + line.slice(offset);
      const token = match[0];
      code += line.slice(offset, match.index);
      if (token === "//" || token === "#") return code + " ".repeat(line.length - match.index);
      if (token === "/") {
        const regex = EXPRESSION_START.test(code) ? REGEX_LITERAL.exec(line.slice(match.index)) : null;
        code += regex === null ? token : " ".repeat(regex[0].length);
        offset = match.index + (regex?.[0].length ?? 1);
        continue;
      }
      offset = start.lastIndex;
      code += " ".repeat(token.length);
      if (token.startsWith("'") && token.length > 1 && language === "rust") continue;
      depth = 1;
      delimiter = token === "/*"
        ? { end: "*/", escaped: false, block: true }
        : { end: match[1] === undefined ? token : `"${match[1]}`, escaped: match[1] === undefined, block: false };
    }
    return code;
  });
}

const JS_CALL = /(?:^|[;{}])\s*(?:it|test|describe)\s*\(/g;
const JS_LITERAL = /^[ \t]*(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|`((?:\\.|[^\\`$]|\$(?!\{))*)`)[ \t]*(?:,|\))/;
const RUST_FUNCTION = /^(?:(?:pub(?:\([^)]*\))?|async|unsafe)\s+)*fn\s+((?:r#)?[\p{ID_Start}_][\p{ID_Continue}]*)\b/u;
const PYTHON_TEST = /^\s*(?:async\s+)?def\s+(test_[\p{ID_Continue}]*)\s*\(/u;

function* declarations(text: string, language: Language): Iterable<Declaration> {
  const original = text.split("\n");
  let testAttribute = false;
  let braces = 0;
  let proptestDepth: number | undefined;
  for (const [index, code] of codeLines(original, language).entries()) {
    const line = index + 1;
    if (language === "javascript") {
      for (const call of code.matchAll(JS_CALL)) {
        const literal = JS_LITERAL.exec(original[index]?.slice(call.index + call[0].length) ?? "");
        const name = literal?.[1] ?? literal?.[2] ?? literal?.[3];
        if (name !== undefined) yield { name, line };
      }
      continue;
    }
    if (language === "python") {
      const name = PYTHON_TEST.exec(code)?.[1];
      if (name !== undefined) yield { name, line };
      continue;
    }
    const trimmed = code.trim();
    const attribute = /^#\[\s*test\s*\]/.exec(trimmed);
    if (attribute !== null) testAttribute = true;
    const item = trimmed.slice(attribute?.[0].length ?? 0).trimStart();
    const name = RUST_FUNCTION.exec(item)?.[1];
    if (name !== undefined && (testAttribute || proptestDepth === braces)) {
      yield { name, line };
    }
    if (item !== "" && !item.startsWith("#[")) testAttribute = false;
    if (/^proptest\s*!\s*\{/.test(item) && proptestDepth === undefined) proptestDepth = braces + 1;
    for (const brace of code.matchAll(/[{}]/g)) braces += brace[0] === "{" ? 1 : -1;
    if (proptestDepth !== undefined && braces < proptestDepth) proptestDepth = undefined;
  }
}

function includesLine(ranges: readonly HunkRange[], line: number): boolean {
  return ranges.some(({ start, count }) => line >= start && line < start + count);
}

export async function collectTestDeclarations(
  changes: readonly FileChange[],
  range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  git: HunkGitPort,
  ambiguous: ReadonlySet<string>,
): Promise<TestDeclarations> {
  const added: LocatedDeclaration[] = [];
  const removed: LocatedDeclaration[] = [];
  const unavailable: TestDeclarations["unavailable"][number][] = [];

  for (const change of changes) {
    const { path } = change;
    const previousPath = change.previousPath ?? path;
    const baseLanguage = languageOf(previousPath);
    const headLanguage = languageOf(path);
    if (baseLanguage === undefined && headLanguage === undefined) continue;
    if (change.binary || (change.added === 0 && change.removed === 0)) continue;
    if (ambiguous.has(path)) {
      unavailable.push({ path, side: "both", code: "git.hunk_path_ambiguous", reason: "The changed path cannot be read without losing pathname bytes." });
      continue;
    }
    const hunks = "code" in range ? range : await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      unavailable.push({ path, side: "both", ...hunks });
      continue;
    }
    if ("code" in range) continue;
    for (const side of ["base", "head"] as const) {
      const language = side === "base" ? baseLanguage : headLanguage;
      const ranges = hunks.map((hunk) => hunk[side]).filter(({ count }) => count > 0);
      if (language === undefined || ranges.length === 0) continue;
      const sidePath = side === "base" ? previousPath : path;
      const text = await git.readFile(range[side], sidePath);
      if (typeof text !== "string") {
        unavailable.push({ path: sidePath, side, ...(text ?? { code: "git.hunk_content_missing", reason: "The selected commit does not contain the file." }) });
        continue;
      }
      const output = side === "base" ? removed : added;
      for (const { name, line } of declarations(text, language)) {
        if (includesLine(ranges, line)) {
          output.push({ path: sidePath, name, line });
        }
      }
    }
  }

  return { added, removed, unavailable };
}
