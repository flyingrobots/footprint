import { parseTree, printParseErrorCode, type Node as JsonNode, type ParseError } from "jsonc-parser";
import { isAlias, isMap, isNode, isScalar, isSeq, parseDocument, type Node as YamlNode } from "yaml";
import type { ConfigDocument, ConfigDocumentsPort, ConfigNode, ConfigSpan } from "../ports/config.ts";
import type { FilesPort } from "../ports/files.ts";

function sourceLines(text: string): (offset: number) => number {
  const starts = [0];
  for (let index = text.indexOf("\n"); index !== -1; index = text.indexOf("\n", index + 1)) {
    starts.push(index + 1);
  }
  return (offset) => {
    let low = 0;
    let high = starts.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if ((starts[middle] ?? Infinity) <= offset) low = middle + 1;
      else high = middle;
    }
    return Math.max(1, low);
  };
}

function property(entries: Map<string, ConfigNode>, key: string, node: ConfigNode): void {
  if (entries.has(key)) throw new Error(`Duplicate mapping key at line ${node.start}.`);
  entries.set(key, node);
}

function scalar(value: unknown, span: ConfigSpan): ConfigNode {
  if (value === null || typeof value === "string" || typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))) return { kind: "scalar", value, ...span };
  throw new Error(`Value at line ${span.start} cannot be represented as a JSON value.`);
}

function readJson(text: string, line: (offset: number) => number): ConfigNode {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  const parseError = errors[0];
  if (parseError !== undefined) {
    throw new Error(`${printParseErrorCode(parseError.error)} at line ${line(parseError.offset)}.`);
  }
  if (root === undefined) throw new Error("The document has no JSON value.");

  function convert(node: JsonNode, start = node.offset): ConfigNode {
    const span = { start: line(start), end: line(node.offset + Math.max(0, node.length - 1)) };
    if (node.type === "array") {
      return { kind: "array", items: (node.children ?? []).map((child) => convert(child)), ...span };
    }
    if (node.type === "object") {
      const entries = new Map<string, ConfigNode>();
      for (const child of node.children ?? []) {
        const [key, value] = child.children ?? [];
        if (key === undefined || typeof key.value !== "string" || value === undefined) {
          throw new Error(`Invalid object property at line ${line(child.offset)}.`);
        }
        property(entries, key.value, convert(value, key.offset));
      }
      return { kind: "object", entries, ...span };
    }
    return scalar(node.value, span);
  }

  return convert(root);
}

function readYaml(text: string, line: (offset: number) => number): ConfigNode {
  const document = parseDocument(text, { prettyErrors: false, uniqueKeys: true, merge: false });
  const error = document.errors[0] ?? document.warnings[0];
  if (error !== undefined) throw new Error(`${error.code} at line ${line(error.pos[0])}.`);

  const active = new Set<YamlNode>();
  let expansions = 0;

  function convert(node: YamlNode | null, keyOffset?: number, aliasSpan?: ConfigSpan): ConfigNode {
    const start = keyOffset ?? node?.range?.[0] ?? 0;
    const end = Math.max(start, (node?.range?.[1] ?? start) - 1);
    const span = aliasSpan ?? { start: line(start), end: line(end) };
    if ((node !== null && active.has(node)) || (aliasSpan !== undefined && ++expansions > 100_000)) {
      throw new Error(`Alias expansion could not be resolved at line ${span.start}.`);
    }
    if (node === null) return scalar(null, span);
    active.add(node);
    try {
      if (isAlias(node)) {
        const target = node.resolve(document);
        if (target === undefined) throw new Error(`Alias has no target at line ${span.start}.`);
        return convert(target, undefined, span);
      }
      if (isScalar(node)) return scalar(node.value, span);
      if (isSeq(node)) {
        const items = node.items.map((item) => convert(isNode(item) ? item : null, undefined, aliasSpan));
        return { kind: "array", items, ...span };
      }
      if (isMap(node)) {
        const entries = new Map<string, ConfigNode>();
        for (const { key, value } of node.items) {
          if (!isScalar(key) || typeof key.value !== "string") {
            throw new Error(`Mapping keys must be strings near line ${span.start}.`);
          }
          property(entries, key.value, convert(isNode(value) ? value : null, key.range?.[0], aliasSpan));
        }
        return { kind: "object", entries, ...span };
      }
      throw new Error(`Unrecognised YAML node at line ${span.start}.`);
    } finally {
      active.delete(node);
    }
  }

  return convert(document.contents);
}

export function configDocuments(files: Pick<FilesPort, "readText">): ConfigDocumentsPort {
  return {
    async read(path, format): Promise<ConfigDocument> {
      const input = await files.readText(path);
      if (typeof input !== "string") {
        if (input.code === "file.missing") return { kind: "absent" };
        return { kind: "unparsed", ...input };
      }

      const text = input.replace(/^\uFEFF/, "");
      const line = sourceLines(text);
      try {
        const root = format === "json" ? readJson(text, line) : readYaml(text, line);
        return { kind: "parsed", root };
      } catch (error) {
        const code = format === "json" ? "config.invalid_json" : "config.invalid_yaml";
        const reason = error instanceof Error ? error.message : "The document could not be decoded.";
        return { kind: "unparsed", code, reason };
      }
    },
  };
}
