import type { Node } from "typescript";
import { classify } from "./classify.ts";
import type { FileChange } from "./footprint.ts";
import type { HunkRange } from "./hunks.ts";
import type { CommitId, HunkGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

type Language = "javascript" | "rust" | "python";
type Declaration = { readonly name: string; readonly line: number; readonly endLine?: number };
type LocatedDeclaration = { readonly path: string; readonly name: string; readonly line: number };

export type RustTestScan = "changed" | "unchanged" | "unavailable";

export interface TestDeclarations {
  readonly added: readonly LocatedDeclaration[];
  readonly removed: readonly LocatedDeclaration[];
  readonly unavailable: readonly (Failure & { readonly path: string; readonly side: "base" | "head" | "both" })[];
}

function languageOf(path: string): Language | undefined {
  const category = classify(path);
  if ((category === "test" || category === "source") && /\.rs$/i.test(path)) return "rust";
  if (category !== "test") return;
  if (/\.[cm]?[jt]sx?$/i.test(path)) return "javascript";
  if (/\.py$/i.test(path)) return "python";
}

async function javascriptDeclarations(text: string, path: string): Promise<readonly Declaration[]> {
  const { default: ts } = await import("typescript");
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest);
  const found: Declaration[] = [];
  // Git counts LF. TypeScript also recognizes other Unicode line separators.
  let nextLf = text.indexOf("\n");
  let line = 1;
  function gitLine(offset: number): number {
    while (nextLf !== -1 && nextLf < offset) {
      line += 1;
      nextLf = text.indexOf("\n", nextLf + 1);
    }
    return line;
  }

  const testCalls = new Set(["it", "test", "describe"]);
  function visit(node: Node): void {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && testCalls.has(node.expression.text)) {
      const literal = node.arguments[0];
      if (literal !== undefined && (ts.isStringLiteral(literal) || ts.isNoSubstitutionTemplateLiteral(literal))) {
        const start = literal.getStart(source);
        const end = literal.getEnd();
        const delimiter = text[start];
        if (end > start + 1 && text[end - 1] === delimiter) {
          // Each visited literal precedes the literals in any later arguments and calls.
          found.push({ name: text.slice(start + 1, end - 1), line: gitLine(start), endLine: gitLine(end - 1) });
        }
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return found;
}

type Delimiter = { readonly end: string; readonly escaped: boolean; readonly block: boolean };
const LEXICAL_START = {
  rust: /\/\/|\/\*|\b[bc]?r(#*)"|"|'(?:\\.|[^'\\])'/g,
  python: /#|"""|'''|"|'/g,
} as const;

/** Keep positions while blanking strings and comments before looking for declaration syntax. */
function codeLines(text: string, language: Exclude<Language, "javascript">, literalMarker: " " | "0" = " "): string[] {
  const start = new RegExp(LEXICAL_START[language]);
  let delimiter: Delimiter | undefined;
  let depth = 0;
  return text.split("\n").map((line) => {
    let code = "";
    let offset = 0;
    while (offset < line.length) {
      if (delimiter !== undefined) {
        if (delimiter.escaped && line[offset] === "\\") {
          const length = Math.min(2, line.length - offset);
          code += " ".repeat(length);
          offset += length;
          continue;
        }
        if (delimiter.block && line.startsWith("/*", offset)) {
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
      offset = start.lastIndex;
      code += (token === "/*" ? " " : literalMarker).repeat(token.length);
      if (language === "rust" && token.startsWith("'")) continue;
      depth = 1;
      delimiter = token === "/*"
        ? { end: "*/", escaped: false, block: true }
        : { end: match[1] === undefined ? token : `"${match[1]}`, escaped: match[1] === undefined, block: false };
    }
    return code;
  });
}

/** Follow enclosing declarations once, in attribute order. A colon alone cannot
 * distinguish a field type from a struct literal's initializer expression. */
function rustFieldContext(code: string) {
  const tokens = /\b(struct|enum|union)\s+(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*|\bwhere\b|[<>{}()[\];#]/gu;
  const scopes: ("fields" | "variants" | "other")[] = [];
  let declaration: "fields" | "variants" | undefined;
  let parameters = 0;
  let whereClause = false;
  let boundGroups = 0;
  return (attribute: number): boolean => {
    while (tokens.lastIndex < attribute) {
      const match = tokens.exec(code);
      if (!match) break;
      const token = match[0];
      // Ignore delimiters in bounds such as State<F: Fn() -> u8>.
      if (declaration && token === "<") {
        parameters += 1;
      } else if (parameters > 0) {
        if (token === ">" && code[match.index - 1] !== "-") parameters -= 1;
      } else if (declaration && token === "where") {
        whereClause = true;
      } else if (declaration && whereClause && (token === "(" || token === "[")) {
        // A tuple struct's fields precede its where clause. These groups belong to bounds.
        boundGroups += 1;
      } else if (boundGroups > 0) {
        if (token === ")" || token === "]") boundGroups -= 1;
      } else if (match[1]) {
        declaration = match[1] === "enum" ? "variants" : "fields";
        whereClause = false;
      } else if (token === "(" || token === "{") {
        scopes.push(declaration ?? (scopes.at(-1) === "variants" ? "fields" : "other"));
        declaration = undefined;
      } else if (token === "[") {
        scopes.push("other");
      } else if (token === ")" || token === "}" || token === "]") {
        scopes.pop();
      } else if (token === ";") {
        declaration = undefined;
      }
    }
    return scopes.at(-1) === "fields";
  };
}

/** Line ranges of Rust items or modules explicitly guarded by a test attribute. */
export function rustTestItemLines(text: string): readonly { readonly start: number; readonly end: number }[] {
  if (!text.includes("test")) return [];
  // Preserve a token for literal operands so a following body does not look like the operand.
  const code = codeLines(text, "rust", "0").join("\n");
  const marker = /#\s*(!?)\s*\[/g;
  const nextAttribute = /\s*#\s*\[/y;
  const terminated = /\s*(?:pub(?:\s*\([^)]*\))?\s+)?(?:const\s+(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*\s*:|let\b|static\b|type\b)/uy;
  const inFields = rustFieldContext(code);
  // A closing brace can belong to a struct pattern before the loop or branch body.
  const controlFlow = /^(?:'[\p{XID_Start}_]\p{XID_Continue}*\s*:\s*)?(if|while|for)(?!\p{XID_Continue})/u;
  // A block directly after one of these tokens supplies an operand.
  const operandPrefix = /(?:(?<![#\p{XID_Continue}])(?:if|while|in)|=|&&|\|\|)$/u;
  const forContinuation = /\s*in(?!\p{XID_Continue})/uy;
  const conditionalContinuation = /\s*(?:else(?!\p{XID_Continue})|=(?![=>])|\|(?!\|))/uy;
  // Before the arrow a struct pattern may have alternatives or a guard.
  // After it, a leading pipe can instead begin the next arm.
  const blockExpression = /^(?:async|const|loop|try|unsafe)(?!\p{XID_Continue})/u;
  const armPattern = /^\|?\s*&?\s*(?:(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*\s*::\s*)*(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*\s*\{/u;
  const patternContinuation = /\s*(?:=>|if(?!\p{XID_Continue})|\|(?!\|))/uy;
  const arrow = /\s*=>/y;
  const attachedElse = /\s*else(?!\p{XID_Continue})/uy;
  const letKeyword = /(?<!\p{XID_Continue})let(?!\p{XID_Continue})/uy;
  function controlContinuation(expression: string): RegExp | undefined {
    const control = controlFlow.exec(expression)?.[1];
    if (control === "for") return forContinuation;
    if (control) return conditionalContinuation;
    return undefined;
  }
  const genericDeclaration = /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:unsafe\s+)?(?:impl(?!\p{XID_Continue})|(?:struct|enum|trait|union)\s+[\p{XID_Start}_])/u;
  const closureField = /\s*(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*\s*:\s*(?:async\s+)?(?:move\s+)?\|/uy;
  const member = /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:r#)?[\p{XID_Start}_]\p{XID_Continue}*\s*(?::(?!:)|[,=(])/u;
  const starts = [0, ...Array.from(code.matchAll(/\n/g), ({ index }) => index + 1)];
  function lineAt(position: number): number {
    let left = 0;
    let right = starts.length;
    while (left + 1 < right) {
      const middle = Math.floor((left + right) / 2);
      if ((starts[middle] ?? code.length) <= position) left = middle;
      else right = middle;
    }
    return left + 1;
  }
  // A final field can omit its comma. Leave the enclosing delimiter outside the range.
  function beforeDelimiter(position: number): number {
    do { position -= 1; } while (position > 0 && /\s/.test(code[position] ?? ""));
    return position;
  }
  const excluded: { start: number; end: number }[] = [];
  for (let match = marker.exec(code); match !== null; match = marker.exec(code)) {
    // Outer attributes belong to the same item regardless of their order.
    const inner = match[1] === "!";
    let testOnly = false;
    let index = marker.lastIndex;
    do {
      const start = index;
      let depth = 1;
      while (index < code.length && depth > 0) {
        if (code[index] === "[") depth += 1;
        if (code[index] === "]") depth -= 1;
        index += 1;
      }
      testOnly ||= /^(?:test|cfg\s*\(\s*test\s*\))$/.test(code.slice(start, index - 1).trim());
      nextAttribute.lastIndex = index;
      if (inner || !nextAttribute.test(code)) break;
      index = nextAttribute.lastIndex;
    } while (index < code.length);
    marker.lastIndex = index;
    if (!testOnly) continue;

    // Initializers can have several top-level blocks before the final semicolon.
    terminated.lastIndex = index;
    const needsSemicolon = !inner && terminated.test(code);
    const item = code.slice(index).trimStart();
    let continuation = controlContinuation(item)
      ?? (!blockExpression.test(item) && armPattern.test(item) ? patternContinuation : arrow);
    let armBody = false;
    let bindingPattern = false;
    let operandBlock = false;
    // A function's where clause can also contain commas.
    const field = !inner && inFields(match.index);
    const header = !inner && (RUST_FUNCTION.test(item) || genericDeclaration.test(item));
    const memberPrefix = inner || needsSemicolon || header ? undefined : member.exec(item)?.[0];
    const commaTerminated = field || memberPrefix !== undefined;
    const initializer = !field && memberPrefix?.endsWith(":");
    const trackGenerics = field || header;
    // Only a closure at the start of the initializer opens a parameter list.
    // Pipes in a normal expression can be bitwise or logical operators.
    closureField.lastIndex = index;
    let closureParameters = initializer && closureField.test(code);
    if (closureParameters) index = closureField.lastIndex;
    let groups = 0;
    let typeArguments = 0;
    // An inner attribute guards the enclosing scope, ending at its closing brace or the file end.
    let braces = inner ? 1 : 0;
    for (; index < code.length; index += 1) {
      const token = code[index];
      if (token === "[" || token === "(") { groups += 1; continue; }
      if (token === "]" || token === ")") {
        if (groups === 0) {
          index = beforeDelimiter(index);
          break;
        }
        groups -= 1;
        continue;
      }
      if (groups > 0) continue;
      // A braced const argument can close inside a field type or declaration header.
      // In a guarded expression such as `if x < 0`, the comparison opens no type arguments.
      if (braces === 0) {
        if (token === "|") closureParameters = false;
        if (token === "=" && code[index + 1] === ">") {
          armBody = true;
          continuation = controlContinuation(code.slice(index + 2).trimStart()) ?? attachedElse;
        } else if (armBody && continuation === conditionalContinuation) {
          // Only a pending let pattern can continue across a pipe inside an arm.
          if (token === "l") {
            letKeyword.lastIndex = index;
            if (letKeyword.test(code)) bindingPattern = true;
          } else if (token === "=") bindingPattern = false;
        }
        if (token === "<" && (trackGenerics || typeArguments > 0 || code.slice(index - 2, index) === "::")) {
          typeArguments += 1;
        }
        if (token === ">" && typeArguments > 0 && code[index - 1] !== "-") typeArguments -= 1;
      }
      const canEnd = !closureParameters && typeArguments === 0;
      if (token === "{") {
        if (braces === 0) {
          operandBlock = (continuation === conditionalContinuation || continuation === forContinuation)
            && operandPrefix.test(code.slice(0, index).trimEnd());
        }
        braces += 1;
      } else if (token === "}") {
        braces -= 1;
        if (braces < 0) {
          if (initializer) index = beforeDelimiter(index);
          break;
        }
        if (braces === 0 && canEnd && !needsSemicolon && !initializer && !operandBlock) {
          const next = armBody && continuation === conditionalContinuation && !bindingPattern
            ? attachedElse : continuation;
          next.lastIndex = index + 1;
          if (inner || !next.test(code)) break;
        }
      } else if (token === "," && (commaTerminated || armBody) && braces === 0 && canEnd) {
        break;
      } else if (token === ";" && braces === 0) break;
    }
    excluded.push({ start: lineAt(match.index), end: lineAt(index) });
    marker.lastIndex = index + 1;
  }
  return excluded;
}

const RUST_TEST_MARKERS = /^(?:#\[test\]\s*)+/;
const RUST_PROPERTY_MACRO = /^proptest\s*!\s*$/;
const RUST_FUNCTION = /^(?:(?:pub(?:\([^)]*\))?|async|unsafe)\s+)*fn\s+((?:r#)?[\p{XID_Start}_][\p{XID_Continue}]*)(?![\p{XID_Continue}])/u;
const PYTHON_TEST = /^\s*(?:async\s+)?def\s+(test_[\p{ID_Continue}]*)\s*\(/u;

/** Keep Git line numbers and collapse each Rust attribute to a test marker or whitespace. */
function normalizeRustAttributes(lines: readonly string[]): string[] {
  const code = lines.join("\n");
  let normalized = "";
  let copiedThrough = 0;
  let attributeStart: number | undefined;
  let depth = 0;
  for (const { 0: token, index } of code.matchAll(/#\[|\[|\]/g)) {
    if (attributeStart === undefined) {
      if (token === "#[") {
        attributeStart = index;
        depth = 1;
      }
      continue;
    }
    depth += token === "]" ? -1 : 1;
    if (depth !== 0) continue;

    const content = code.slice(attributeStart + 2, index);
    normalized += code.slice(copiedThrough, attributeStart);
    normalized += content.replace(/[^\n]/g, "");
    normalized += content.trim() === "test" ? "#[test] " : " ";
    copiedThrough = index + 1;
    attributeStart = undefined;
  }
  return (normalized + code.slice(copiedThrough, attributeStart)).split("\n");
}

function* declarations(
  text: string,
  language: Exclude<Language, "javascript">,
  onPropertyBody: (start: number, end: number) => void,
): Iterable<Declaration> {
  let testAttribute = false;
  let braces = 0;
  let opensProptest = false;
  let proptestDepth: number | undefined;
  let propertyStart: number | undefined;
  let propertyParameters = 0;
  const lines = codeLines(text, language);
  const declarationLines = language === "rust" ? normalizeRustAttributes(lines) : lines;
  for (const [index, masked] of declarationLines.entries()) {
    const line = index + 1;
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
        if (propertyStart !== undefined && braces === proptestDepth && propertyParameters === 0) {
          onPropertyBody(propertyStart, line);
          propertyStart = undefined;
        }
        if (proptestDepth !== undefined && braces < proptestDepth) {
          proptestDepth = undefined;
          propertyStart = undefined;
        }
      }
      opensProptest = RUST_PROPERTY_MACRO.test(token);
      const markers = RUST_TEST_MARKERS.exec(token)?.[0] ?? "";
      testAttribute ||= markers !== "";
      const item = token.slice(markers.length);
      const name = RUST_FUNCTION.exec(item)?.[1];
      if (name !== undefined && (testAttribute || proptestDepth === braces)) {
        if (proptestDepth === braces) {
          propertyStart = line;
          propertyParameters = 0;
        }
        yield { name, line };
      }
      // A strategy can contain its own block inside the parameter list.
      if (propertyStart !== undefined && braces === proptestDepth) {
        for (const [paren] of item.matchAll(/[()]/g)) propertyParameters += paren === "(" ? 1 : -1;
      }
      if (item !== "") testAttribute = false;
    }
  }
}

function overlapsLines(ranges: readonly HunkRange[], line: number, end: number): boolean {
  return ranges.some(({ start, count }) => end >= start && line < start + count);
}

export async function collectTestDeclarations(
  changes: readonly FileChange[],
  range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  git: HunkGitPort,
  ambiguous: ReadonlySet<string>,
): Promise<{ readonly testDeclarations: TestDeclarations; readonly rustTestScan: RustTestScan }> {
  let rustTestsChanged = false;
  let rustUnavailable = false;
  const added: LocatedDeclaration[] = [];
  const removed: LocatedDeclaration[] = [];
  const unavailable: TestDeclarations["unavailable"][number][] = [];

  for (const change of changes) {
    const { path } = change;
    const previousPath = change.previousPath ?? path;
    const baseLanguage = languageOf(previousPath);
    const headLanguage = languageOf(path);
    if (baseLanguage === undefined && headLanguage === undefined) continue;
    const rust = baseLanguage === "rust" || headLanguage === "rust";
    if (change.binary) {
      if (rust) {
        rustUnavailable = true;
        unavailable.push({ path, side: "both", code: "git.hunks_binary", reason: "Git reports a binary file without text hunks." });
      }
      continue;
    }
    if (change.added === 0 && change.removed === 0) continue;
    if (ambiguous.has(path)) {
      rustUnavailable ||= rust;
      unavailable.push({ path, side: "both", code: "git.hunk_path_ambiguous", reason: "The changed path cannot be read without losing pathname bytes." });
      continue;
    }
    const hunks = "code" in range ? range : await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      rustUnavailable ||= rust;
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
        rustUnavailable ||= language === "rust";
        unavailable.push({ path: sidePath, side, ...(text ?? { code: "git.hunk_content_missing", reason: "The selected commit does not contain the file." }) });
        continue;
      }
      // A body edit can touch a test without changing the declaration line.
      if (language === "rust" && !rustTestsChanged) {
        rustTestsChanged = rustTestItemLines(text).some(({ start, end }) => overlapsLines(ranges, start, end));
      }
      const output = side === "base" ? removed : added;
      // Property bodies affect the scan, while only declaration lines add or remove names.
      const candidates = language === "javascript" ? await javascriptDeclarations(text, sidePath)
        : declarations(text, language, (start, end) => {
          rustTestsChanged ||= overlapsLines(ranges, start, end);
        });
      for (const { name, line, endLine = line } of candidates) {
        if (overlapsLines(ranges, line, endLine)) {
          if (language === "rust") rustTestsChanged = true;
          output.push({ path: sidePath, name, line });
        }
      }
    }
  }

  const rustTestScan = rustTestsChanged ? "changed" : rustUnavailable ? "unavailable" : "unchanged";
  return { testDeclarations: { added, removed, unavailable }, rustTestScan };
}
