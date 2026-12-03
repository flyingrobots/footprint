export interface ConfigurationName {
  readonly name: string;
  readonly kind: "environment" | "flag";
  readonly line: number;
}

type Language = "javascript" | "rust" | "python";
type TokenKind = "word" | "literal" | "punctuation";

interface Token {
  readonly kind: TokenKind;
  readonly text: string;
  readonly line: number;
}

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

function lex(text: string, language: Language): readonly Token[] {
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
    if (first === '"' || first === "'" || (first === "`" && language === "javascript")) {
      // A Rust lifetime starts with an apostrophe and has no matching single quote.
      if (language === "rust" && first === "'" && /^'[A-Za-z_][\w]*(?![\w'])/.test(text.slice(index, index + 96))) {
        consume(index + 1);
        continue;
      }
      const delimiter = language === "python" && text.startsWith(first.repeat(3), index) ? first.repeat(3) : first;
      const start = index + delimiter.length;
      const close = literalEnd(text, start, delimiter);
      if (close < text.length && first !== "`" && delimiter.length === 1) {
        tokens.push({ kind: "literal", text: text.slice(start, close), line: startingLine });
      } else {
        tokens.push({ kind: "punctuation", text: "quoted", line: startingLine });
      }
      consume(Math.min(text.length, close + delimiter.length));
      continue;
    }
    if (language === "javascript" && first === "/" &&
      ["=", "(", "[", ",", ":", "return", "=>"].includes(tokens.at(-1)?.text ?? "")) {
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
      tokens.push({ kind: "word", text: match[0], line: startingLine });
      consume(word.lastIndex);
      continue;
    }
    const operator = /^(?:::|===|==|=>|\?\.|\+=|-=|\+\+|--)/.exec(text.slice(index, index + 3))?.[0] ?? first;
    tokens.push({ kind: "punctuation", text: operator, line: startingLine });
    consume(index + operator.length);
  }
  return tokens;
}

export function configurationNames(path: string, text: string): readonly ConfigurationName[] {
  const language = languageAt(path);
  if (language === null) return [];
  const tokens = lex(text, language);
  const found: ConfigurationName[] = [];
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
  function flag(index: number, prefix = "--"): void {
    const token = tokens[index];
    if (token?.kind !== "literal") return;
    const name = (prefix === "" ? "--" + token.text : token.text).match(/^--[a-zA-Z][a-zA-Z0-9-]*(?=\s|,|$)/)?.[0];
    if (name !== undefined) found.push({ name, kind: "flag", line: token.line });
  }
  for (const [index, token] of tokens.entries()) {
    if (token.kind !== "word") continue;
    const before = tokens[index - 1]?.text;
    if (language === "javascript") {
      if (["process", "Bun"].includes(token.text) && before !== "." && before !== "?." && before !== "delete" &&
        matches(index + 1, [".", "env", "."]) && !matches(index + 5, ["="])) environment(index + 4, "word");
      if (before === "." && ["option", "requiredOption"].includes(token.text) && matches(index + 1, ["("])) flag(index + 2);
      if (before === "new" && matches(index, ["Option", "("])) flag(index + 2);
    } else if (language === "rust") {
      if (matches(index, ["std", "::", "env", "::", "var", "("])) environment(index + 6, "literal");
      if (before === "." && matches(index, ["long", "("])) flag(index + 2, "");
      if (matches(index - 2, ["#", "[", "arg", "("])) {
        for (let attribute = index + 2; attribute < tokens.length && !matches(attribute, ["]"]); attribute += 1) {
          if (matches(attribute, ["long", "="])) flag(attribute + 2, "");
        }
      }
    } else {
      if (before !== "." && matches(index, ["os", ".", "getenv", "("])) environment(index + 4, "literal");
      if (before !== "." && before !== "del" && matches(index, ["os", ".", "environ", "["]) &&
        matches(index + 5, ["]"]) && !matches(index + 6, ["="])) environment(index + 4, "literal");
      if (before === "." && matches(index, ["add_argument", "("])) {
        for (let argument = index + 2; tokens[argument]?.kind === "literal"; argument += 2) {
          flag(argument);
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
