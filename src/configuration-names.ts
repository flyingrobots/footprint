import type { Node } from "typescript";

export interface ConfigurationName {
  readonly name: string;
  readonly kind: "environment" | "flag";
  readonly line: number;
}

type Language = "javascript" | "rust" | "python";
type Token = {
  readonly text: string;
  readonly line: number;
} & (
  | { readonly kind: "word"; readonly end: number }
  | { readonly kind: "literal" | "punctuation" }
);

function languageAt(path: string): Language | null {
  if (/\.[cm]?[jt]sx?$/i.test(path)) return "javascript";
  if (/\.rs$/i.test(path)) return "rust";
  if (/\.py$/i.test(path)) return "python";
  return null;
}

function blockEnd(text: string, start: number, nested: boolean): number {
  let depth = 1;
  let index = start + 2;
  while (index < text.length) {
    if (nested && text.startsWith("/*", index)) {
      depth += 1;
      index += 2;
    } else if (text.startsWith("*/", index)) {
      depth -= 1;
      index += 2;
      if (depth === 0) return index;
    } else {
      index += 1;
    }
  }
  return text.length;
}

function literalEnd(text: string, start: number, delimiter: string): number {
  let index = start;
  while (index < text.length) {
    if (text.startsWith(delimiter, index)) return index;
    index += text[index] === "\\" ? 2 : 1;
  }
  return text.length;
}

function templateEnd(text: string, start: number): number {
  const expressions: number[] = [];
  let index = start + 1;
  while (index < text.length) {
    const character = text[index];
    const depth = expressions.at(-1);
    if (character === "\\") {
      index += 2;
      continue;
    }
    if (depth === undefined || depth === 0) {
      if (character === "`") {
        if (depth === undefined) return index + 1;
        expressions.pop();
      } else if (text.startsWith("${", index)) {
        expressions.push(1);
        index += 2;
        continue;
      }
    } else if (character === "`") {
      expressions.push(0);
    } else if (character === '"' || character === "'") {
      index = literalEnd(text, index + 1, character) + 1;
      continue;
    } else if (character === "{") {
      expressions[expressions.length - 1] = depth + 1;
    } else if (character === "}") {
      if (depth === 1) expressions.pop();
      else expressions[expressions.length - 1] = depth - 1;
    } else if (text.startsWith("/*", index)) {
      index = blockEnd(text, index, false);
      continue;
    } else if (text.startsWith("//", index)) {
      const end = text.indexOf("\n", index);
      index = end === -1 ? text.length : end;
      continue;
    }
    index += 1;
  }
  return text.length;
}

function jsxExpressionEnd(text: string, start: number): number {
  let depth = 1;
  let index = start + 1;
  while (index < text.length) {
    const character = text[index];
    if (character === '"' || character === "'") index = literalEnd(text, index + 1, character) + 1;
    else if (character === "`") index = templateEnd(text, index);
    else if (text.startsWith("/*", index)) index = blockEnd(text, index, false);
    else {
      if (character === "{") depth += 1;
      if (character === "}" && --depth === 0) return index + 1;
      index += 1;
    }
  }
  return text.length;
}

function jsxTag(text: string, start: number) {
  const opener = /<(\/?)([A-Za-z][\w.:-]*|(?=>))(?=[\s/>])/y;
  opener.lastIndex = start;
  const match = opener.exec(text);
  if (match === null) return null;
  let index = opener.lastIndex;
  while (index < text.length) {
    const character = text[index];
    if (character === '"' || character === "'") index = literalEnd(text, index + 1, character) + 1;
    else if (character === "{") index = jsxExpressionEnd(text, index);
    else if (character === ">") {
      return { name: match[2] ?? "", closing: match[1] === "/", empty: text[index - 1] === "/", end: index + 1 };
    } else if (character === "<") return null;
    else index += 1;
  }
  return null;
}

function jsxEnd(text: string, start: number): number {
  const first = jsxTag(text, start);
  if (first === null || first.closing) return start;
  if (first.empty) return first.end;
  const open = [first.name];
  let index = first.end;
  while (index < text.length) {
    if (text[index] === "{") {
      index = jsxExpressionEnd(text, index);
      continue;
    }
    const tag = text[index] === "<" ? jsxTag(text, index) : null;
    if (tag === null) {
      index += 1;
      continue;
    }
    if (tag.closing) {
      if (open.pop() !== tag.name) return start;
      if (open.length === 0) return tag.end;
    } else if (!tag.empty) {
      open.push(tag.name);
    }
    index = tag.end;
  }
  return start;
}

function regexCanStart(tokens: readonly Token[]): boolean {
  const previous = tokens.at(-1);
  if (previous === undefined || ["=", "(", "[", ",", ":", ";", "?", "&", "|", "!", "return", "=>"].includes(previous.text)) return true;
  if (previous.kind !== "punctuation" || previous.text !== ")") return false;
  let depth = 0;
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token?.kind !== "punctuation") continue;
    if (token.text === ")") depth += 1;
    if (token.text === "(" && --depth === 0) {
      const lead = tokens[index - 1];
      return lead?.kind === "word" && ["if", "while", "for", "with"].includes(lead.text);
    }
  }
  return false;
}

function lex(text: string, language: Language, jsx: boolean): readonly Token[] {
  const tokens: Token[] = [];
  const word = /[A-Za-z_$][A-Za-z0-9_$]*/y;
  const raw = /r(#*)"/y;
  let index = 0;
  let line = 1;

  function consume(end: number): void {
    for (; index < end; index += 1) if (text[index] === "\n") line += 1;
  }

  while (index < text.length) {
    const startingLine = line;
    const first = text[index];
    if (first === undefined) break;
    if (/\s/.test(first)) {
      consume(index + 1);
      continue;
    }
    if ((language === "python" && first === "#") || (language !== "python" && text.startsWith("//", index))) {
      const ending = text.indexOf("\n", index);
      consume(ending === -1 ? text.length : ending);
      continue;
    }
    if (language !== "python" && text.startsWith("/*", index)) {
      consume(blockEnd(text, index, language === "rust"));
      continue;
    }
    if (language === "rust" && first === "r") {
      raw.lastIndex = index;
      const pattern = raw.exec(text);
      if (pattern !== null) {
        const delimiter = '"' + (pattern[1] ?? "");
        const start = raw.lastIndex;
        const close = text.indexOf(delimiter, start);
        if (close !== -1) tokens.push({ kind: "literal", text: text.slice(start, close), line: startingLine });
        consume(close === -1 ? text.length : close + delimiter.length);
        continue;
      }
    }
    if (language === "javascript" && first === "`") {
      tokens.push({ kind: "punctuation", text: "quoted", line: startingLine });
      consume(templateEnd(text, index));
      continue;
    }
    if (jsx && first === "<") {
      const end = jsxEnd(text, index);
      if (end > index) {
        tokens.push({ kind: "punctuation", text: "markup", line: startingLine });
        consume(end);
        continue;
      }
    }
    if (first === '"' || first === "'") {
      // A Rust lifetime starts with an apostrophe and has no matching single quote.
      if (language === "rust" && first === "'" && /^'[A-Za-z_][\w]*(?![\w'])/.test(text.slice(index, index + 96))) {
        consume(index + 1);
        continue;
      }
      const delimiter = language === "python" && text.startsWith(first.repeat(3), index) ? first.repeat(3) : first;
      const start = index + delimiter.length;
      const close = literalEnd(text, start, delimiter);
      if (close < text.length && delimiter.length === 1) {
        tokens.push({ kind: "literal", text: text.slice(start, close), line: startingLine });
      } else {
        tokens.push({ kind: "punctuation", text: "quoted", line: startingLine });
      }
      consume(Math.min(text.length, close + delimiter.length));
      continue;
    }
    if (language === "javascript" && first === "/" && regexCanStart(tokens)) {
      const pattern = /^\/(?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+\/[dgimsuvy]*/.exec(text.slice(index));
      if (pattern !== null) {
        tokens.push({ kind: "punctuation", text: "regex", line: startingLine });
        consume(index + pattern[0].length);
        continue;
      }
    }
    word.lastIndex = index;
    const match = word.exec(text);
    if (match !== null) {
      tokens.push({ kind: "word", text: match[0], line: startingLine, end: word.lastIndex });
      consume(word.lastIndex);
      continue;
    }
    const operator = /^(?:::|===|==|=>|\?\.|\+=|-=|\+\+|--)/.exec(text.slice(index, index + 3))?.[0] ?? first;
    tokens.push({ kind: "punctuation", text: operator, line: startingLine });
    consume(index + operator.length);
  }
  return tokens;
}

export class AssignmentDepthError extends Error {}

// The lexer owns candidate names and Git line numbers. Use syntax only to
// identify assignment targets, where a newline can change the meaning of "[".
function javascriptWriteEnds(path: string, text: string): ReadonlySet<number> {
  const ts: typeof import("typescript") = require("typescript");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const ends = new Set<number>();
  function target(node: Node): void {
    if (ts.isPropertyAccessExpression(node)) ends.add(node.end);
    else if (ts.isArrayLiteralExpression(node)) node.elements.forEach(target);
    else if (ts.isObjectLiteralExpression(node)) node.properties.forEach(target);
    else if (ts.isPropertyAssignment(node)) target(node.initializer);
    else if (ts.isSpreadAssignment(node) || ts.isSpreadElement(node) ||
      ts.isParenthesizedExpression(node) || ts.isNonNullExpression(node) ||
      ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) ||
      ts.isSatisfiesExpression(node)) target(node.expression);
  }
  const pending: Node[] = [source];
  for (let node = pending.pop(); node !== undefined; node = pending.pop()) {
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) target(node.left);
    if (ts.isForOfStatement(node) || ts.isForInStatement(node)) target(node.initializer);
    ts.forEachChild(node, child => { pending.push(child); });
  }
  return ends;
}

export function configurationNames(path: string, text: string): readonly ConfigurationName[] {
  const language = languageAt(path);
  if (language === null) return [];
  const tokens = lex(text, language, /\.[jt]sx$/i.test(path));
  const parents: (number | undefined)[] = [];
  const groups = new Map<number, number>();
  const open: number[] = [];
  const found: ConfigurationName[] = [];
  for (const [index, token] of tokens.entries()) {
    parents.push(open.at(-1));
    if (token.kind !== "punctuation") continue;
    if (["(", "[", "{"].includes(token.text)) open.push(index);
    if ([")", "]", "}"].includes(token.text)) {
      const parent = open.pop();
      if (parent !== undefined) groups.set(parent, index);
    }
  }
  function matches(index: number, pattern: readonly string[]): boolean {
    return pattern.every((part, offset) => {
      const token = tokens[index + offset];
      return token !== undefined && token.kind !== "literal" && token.text === part;
    });
  }
  function environment(index: number, kind: "word" | "literal"): void {
    const token = tokens[index];
    if (token?.kind === kind && /^[A-Za-z_][A-Za-z0-9_]*$/.test(token.text)) {
      found.push({ name: token.text, kind: "environment", line: token.line });
    }
  }
  function endsArgument(index: number): boolean {
    return matches(index, [","]) || matches(index, [")"]);
  }
  function flag(index: number, form: "commander" | "clap" | "argparse"): void {
    const token = tokens[index];
    if (token?.kind !== "literal") return;
    if (form === "commander") {
      for (const match of token.text.matchAll(/(?:^|[\s,|])(--[a-zA-Z][a-zA-Z0-9-]*)(?=\s|,|\||$)/g)) {
        const name = match[1];
        if (name !== undefined) found.push({ name, kind: "flag", line: token.line });
      }
      return;
    }
    const name = form === "clap" ? "--" + token.text : token.text;
    if (/^--[a-zA-Z][a-zA-Z0-9-]*$/.test(name)) found.push({ name, kind: "flag", line: token.line });
  }
  function pythonWrite(index: number): boolean {
    if (matches(index + 6, ["="])) return true;
    let statement = index;
    for (let parent = parents[index]; parent !== undefined; parent = parents[parent]) {
      const before = tokens[parent - 1];
      if (matches(parent, ["("]) && before?.kind === "word" && before.text !== "del") break;
      statement = parent;
    }
    const startLine = tokens[statement]?.line;
    for (let cursor = statement - 1; cursor >= 0 && tokens[cursor]?.line === startLine; cursor -= 1) {
      if (matches(cursor, [";"]) || matches(cursor, ["="])) break;
      if (matches(cursor, ["del"])) return true;
    }
    if (!matches(index + 6, [","]) && !matches(index + 6, [")"])) return false;
    if (statement < index) {
      const close = groups.get(statement);
      if (close !== undefined && matches(close + 1, ["="])) return true;
    }
    const line = tokens[index]?.line;
    for (let cursor = index - 1; cursor >= 0 && tokens[cursor]?.line === line; cursor -= 1) {
      if (matches(cursor, [";"])) break;
      if (["=", "return", "if", "for", "in", "lambda"].some((word) => matches(cursor, [word]))) return false;
      if (matches(cursor, ["("]) && tokens[cursor - 1]?.kind === "word") return false;
    }
    for (let cursor = index + 6; cursor < tokens.length && tokens[cursor]?.line === line; cursor += 1) {
      if (matches(cursor, [";"])) break;
      if (matches(cursor, ["="])) return true;
    }
    return false;
  }
  function assignmentTargets(): ReadonlySet<number> {
    const hasPattern = tokens.some((token, i) =>
      (token.kind === "word" && token.text === "for") ||
      (token.kind === "punctuation" && ["]", "}", ")", "!"].includes(token.text) && matches(i + 1, ["="])));
    if (!hasPattern) return new Set();
    try {
      return javascriptWriteEnds(path, text);
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      throw new AssignmentDepthError("Assignment syntax exceeded the parser depth limit.");
    }
  }
  let writeEnds: ReadonlySet<number> | undefined;
  function javascriptWrite(index: number): boolean {
    const name = tokens[index + 4];
    if (name?.kind !== "word") return false;
    if (matches(index + 5, ["="])) return true;
    writeEnds ??= assignmentTargets();
    return writeEnds.has(name.end);
  }
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== "word") continue;
    const before = tokens[index - 1]?.text;
    if (language === "javascript") {
      if (["process", "Bun"].includes(token.text) && before !== "." && before !== "?." && before !== "delete" &&
        matches(index + 1, [".", "env", "."]) && !javascriptWrite(index)) environment(index + 4, "word");
      if (before === "." && ["option", "requiredOption"].includes(token.text) && matches(index + 1, ["("]) &&
        endsArgument(index + 3)) flag(index + 2, "commander");
      if (before === "new" && matches(index, ["Option", "("]) && endsArgument(index + 3)) flag(index + 2, "commander");
    } else if (language === "rust") {
      if (matches(index, ["std", "::", "env", "::", "var", "("]) && endsArgument(index + 7)) environment(index + 6, "literal");
      if (before === "." && matches(index, ["long", "("]) && endsArgument(index + 3)) flag(index + 2, "clap");
      if (matches(index - 2, ["#", "[", "arg", "("])) {
        for (let attribute = index + 2; attribute < tokens.length && !matches(attribute, ["]"]); attribute += 1) {
          if (matches(attribute, ["long", "="]) && endsArgument(attribute + 3)) flag(attribute + 2, "clap");
        }
      }
    } else {
      if (before !== "." && matches(index, ["os", ".", "getenv", "("]) && endsArgument(index + 5)) {
        environment(index + 4, "literal");
      }
      if (before !== "." && before !== "del" && matches(index, ["os", ".", "environ", "["]) &&
        matches(index + 5, ["]"]) && !pythonWrite(index)) environment(index + 4, "literal");
      if (before === "." && matches(index, ["add_argument", "("])) {
        for (let argument = index + 2; tokens[argument]?.kind === "literal"; argument += 2) {
          if (endsArgument(argument + 1)) flag(argument, "argparse");
          if (!matches(argument + 1, [","])) break;
        }
      }
    }
  }
  return found;
}

export function supportsConfigurationNames(path: string): boolean {
  return languageAt(path) !== null;
}
