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
const TEMPLATE_EXPRESSION_TOKEN = /\/\/|\/\*|["'`{}]|\//g;

function codeLines(lines: readonly string[], language: Language): string[] {
  const start = new RegExp(LEXICAL_START[language]);
  let delimiter: Delimiter | undefined;
  let depth = 0;
  const templates: { braces: number }[] = [];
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
      const template = templates.at(-1);
      if (template?.braces === 0) {
        const character = line[offset];
        const opensExpression = line.startsWith("${", offset);
        const length = character === "\\" || opensExpression ? Math.min(2, line.length - offset) : 1;
        if (opensExpression) template.braces = 1;
        if (character === "`") templates.pop();
        code += " ".repeat(length);
        offset += length;
        continue;
      }

      // Include braces when examining the code within a template interpolation.
      const tokens = template === undefined ? start : TEMPLATE_EXPRESSION_TOKEN;
      tokens.lastIndex = offset;
      const match = tokens.exec(line);
      if (match === null) return code + (template === undefined ? line.slice(offset) : " ".repeat(line.length - offset));
      const token = match[0];
      code += template === undefined ? line.slice(offset, match.index) : " ".repeat(match.index - offset);
      if (token === "//" || token === "#") return code + " ".repeat(line.length - match.index);
      if (token === "/") {
        const before = line.slice(0, match.index);
        const regex = EXPRESSION_START.test(before) ? REGEX_LITERAL.exec(line.slice(match.index)) : null;
        const length = regex?.[0].length ?? 1;
        code += regex === null && template === undefined ? token : " ".repeat(length);
        offset = match.index + length;
        continue;
      }
      if (token === "`" || token === "{" || token === "}") {
        if (token === "`") templates.push({ braces: 0 });
        else if (template !== undefined) template.braces += token === "{" ? 1 : -1;
        code += " ";
        offset = tokens.lastIndex;
        continue;
      }
      offset = tokens.lastIndex;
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
const RUST_ATTRIBUTES = /^(?:#\[[^\]]*\]\s*)*/;
const RUST_TEST = /#\[\s*test\s*\]/;
const RUST_PROPERTY_MACRO = /^proptest\s*!\s*$/;
const RUST_FUNCTION = /^(?:(?:pub(?:\([^)]*\))?|async|unsafe)\s+)*fn\s+((?:r#)?[\p{ID_Start}_][\p{ID_Continue}]*)\b/u;
const PYTHON_TEST = /^\s*(?:async\s+)?def\s+(test_[\p{ID_Continue}]*)\s*\(/u;

function literalArgument(
  original: readonly string[], code: readonly string[], index: number, offset: number,
): Declaration | undefined {
  for (let line = index; line < original.length; line += 1) {
    const start = line === index ? offset : 0;
    const text = original[line]?.slice(start) ?? "";
    const literal = JS_LITERAL.exec(text);
    const name = literal?.[1] ?? literal?.[2] ?? literal?.[3];
    if (name !== undefined) return { name, line: line + 1 };
    // A nonblank argument can span lines only where the scanner skips a comment.
    if (text.trim() !== "" && !/^\s*(?:\/\/|\/\*)/.test(text)) return;
    if (code[line]?.slice(start).trim()) return;
  }
}

function* declarations(text: string, language: Language): Iterable<Declaration> {
  const original = text.split("\n");
  const code = codeLines(original, language);
  let testAttribute = false;
  let braces = 0;
  let opensProptest = false;
  let proptestDepth: number | undefined;
  for (const [index, masked] of code.entries()) {
    const line = index + 1;
    if (language === "javascript") {
      for (const call of masked.matchAll(JS_CALL)) {
        const result = literalArgument(original, code, index, call.index + call[0].length);
        if (result !== undefined) yield result;
      }
      continue;
    }
    if (language === "python") {
      const name = PYTHON_TEST.exec(masked)?.[1];
      if (name !== undefined) yield { name, line };
      continue;
    }
    for (const part of masked.matchAll(/[^{};]+|[{};]/g)) {
      const token = part[0].trim();
      if (token === "") continue;
      if (token === "{") {
        braces += 1;
        if (opensProptest && proptestDepth === undefined) proptestDepth = braces;
      } else if (token === "}") {
        braces -= 1;
        if (proptestDepth !== undefined && braces < proptestDepth) proptestDepth = undefined;
      }
      opensProptest = RUST_PROPERTY_MACRO.test(token);
      const attributes = RUST_ATTRIBUTES.exec(token)?.[0] ?? "";
      testAttribute ||= RUST_TEST.test(attributes);
      const item = token.slice(attributes.length);
      const name = RUST_FUNCTION.exec(item)?.[1];
      if (name !== undefined && (testAttribute || proptestDepth === braces)) yield { name, line };
      if (item !== "") testAttribute = false;
    }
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
