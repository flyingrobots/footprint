import { parseTree, printParseErrorCode, type Node as JsonNode, type ParseError } from "jsonc-parser";
import { CST, isAlias, isMap, isNode, isScalar, isSeq, parseDocument, type Node as YamlNode } from "yaml";
import { configKeyIdentity } from "../config-keys.ts";
import type { ConfigDocument, ConfigDocumentsPort, ConfigEntry, ConfigMapKey, ConfigNode, ConfigSpan } from "../ports/config.ts";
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

type Source = Pick<ConfigNode, "start" | "end" | "keySpan" | "aliasSpans">;

function property(entries: Map<string, ConfigEntry>, key: ConfigMapKey, node: ConfigNode, ambiguousKeys?: Set<string>): void {
  const identity = configKeyIdentity(key);
  if (ambiguousKeys?.has(identity)) return;
  if (entries.has(identity)) {
    if (ambiguousKeys === undefined) throw new Error(`Duplicate mapping key at line ${node.keySpan?.start ?? node.start}.`);
    ambiguousKeys.add(identity);
    entries.delete(identity);
    return;
  }
  entries.set(identity, { key, node });
}

/** A decimal coefficient and exponent are exact even when JavaScript's Number rounds. */
function decimal(raw: string): string | undefined {
  const parts = /^([+-]?)([0-9]*)(?:\.([0-9]*))?(?:e([+-]?[0-9]+))?$/i.exec(raw);
  if (parts === null) return undefined;
  const fraction = parts[3] ?? "";
  const digits = ((parts[2] ?? "") + fraction).replace(/^0+/, "");
  if (digits === "") return "0";

  const coefficient = digits.replace(/0+$/, "");
  const exponent = BigInt(parts[4] ?? "0") - BigInt(fraction.length) + BigInt(digits.length - coefficient.length);
  const sign = parts[1] === "-" ? "-" : "";
  const point = BigInt(coefficient.length) + exponent;
  if (point >= -6n && point <= 32n) {
    const offset = Number(point);
    if (offset <= 0) return sign + "0." + "0".repeat(-offset) + coefficient;
    if (offset >= coefficient.length) return sign + coefficient + "0".repeat(offset - coefficient.length);
    return sign + coefficient.slice(0, offset) + "." + coefficient.slice(offset);
  }
  return `${sign}${coefficient}e${exponent}`;
}

function scalar(value: unknown, source: Source, raw?: string): ConfigNode {
  if (value === null || typeof value === "string" || typeof value === "boolean") {
    return { kind: "scalar", value, ...source };
  }
  if (typeof value === "number" || typeof value === "bigint") {
    const number = Number(value);
    const exact = decimal(typeof value === "bigint" ? value.toString() : raw ?? String(value));
    const safe = Number.isFinite(number) && (!Number.isInteger(number) || Number.isSafeInteger(number));
    if (safe && (exact === undefined || decimal(String(number)) === exact)) {
      return { kind: "scalar", value: number, ...source };
    }
    if (exact !== undefined) return { kind: "number", decimal: exact, ...source };
  }
  throw new Error(`Value at line ${source.start} cannot be represented as a configuration value.`);
}

function readJson(text: string, line: (offset: number) => number): ConfigNode {
  const errors: ParseError[] = [];
  const root = parseTree(text, errors, { disallowComments: true, allowTrailingComma: false });
  const parseError = errors[0];
  if (parseError !== undefined) {
    throw new Error(`${printParseErrorCode(parseError.error)} at line ${line(parseError.offset)}.`);
  }
  if (root === undefined) throw new Error("The document has no JSON value.");

  function convert(node: JsonNode, key?: JsonNode): ConfigNode {
    const span = {
      start: line(node.offset), end: line(node.offset + Math.max(0, node.length - 1)),
      ...(key === undefined ? {} : { keySpan: { start: line(key.offset), end: line(key.offset + key.length - 1) } }),
    };
    if (node.type === "array") {
      return { kind: "array", items: (node.children ?? []).map((child) => convert(child)), ...span };
    }
    if (node.type === "object") {
      const entries = new Map<string, ConfigEntry>();
      for (const child of node.children ?? []) {
        const [key, value] = child.children ?? [];
        if (key === undefined || typeof key.value !== "string" || value === undefined) {
          throw new Error(`Invalid object property at line ${line(child.offset)}.`);
        }
        property(entries, key.value, convert(value, key));
      }
      return { kind: "object", entries, ...span };
    }
    return scalar(node.value, span, node.type === "number" ? text.slice(node.offset, node.offset + node.length) : undefined);
  }

  return convert(root);
}

function readYaml(text: string, line: (offset: number) => number, alternate = false): ConfigNode {
  // Compare decoded key identities after preserving the exact numeric lexemes.
  const document = parseDocument(text, {
    prettyErrors: false, uniqueKeys: false, merge: false, intAsBigInt: true, keepSourceTokens: true,
  });
  const error = document.errors[0] ?? document.warnings[0];
  if (error !== undefined) throw new Error(`${error.code} at line ${line(error.pos[0])}.`);

  const anchorLines = new Map<number, number>();
  function indexAnchor(token: CST.Token | null | undefined, properties: readonly CST.SourceToken[]): void {
    const anchor = properties.find((property) => property.type === "anchor");
    if (token !== null && token !== undefined && anchor !== undefined) anchorLines.set(token.offset, line(anchor.offset));
  }
  const rootToken = document.contents?.srcToken;
  if (rootToken !== undefined) {
    CST.visit({ start: [], value: rootToken }, (item) => {
      indexAnchor(item.key, item.start);
      indexAnchor(item.value, item.sep ?? (item.key === undefined ? item.start : []));
    });
  }

  const active = new Set<YamlNode>();
  let expansions = 0;

  function nodeSpan(node: YamlNode | null, fallback = 0): ConfigSpan {
    const start = node?.range?.[0] ?? fallback;
    const end = Math.max(start, (node?.range?.[1] ?? start) - 1);
    return { start: line(start), end: line(end) };
  }

  function mappingKey(node: YamlNode | null): ConfigMapKey {
    if (node === null) return null;
    if (!isScalar(node)) throw new Error(`Complex mapping key at line ${nodeSpan(node).start}.`);
    const value = scalar(node.value, nodeSpan(node), node.source?.replaceAll("_", ""));
    if (value.kind === "scalar") {
      if (typeof node.value === "number" && typeof value.value === "number") return { kind: "yaml_float", value: value.value };
      return value.value;
    }
    if (value.kind === "number") {
      const exact = { kind: "number", decimal: value.decimal } as const;
      return typeof node.value === "number" ? { kind: "yaml_float", value: exact } : exact;
    }
    throw new Error(`Nonrepresentable mapping key at line ${value.start}.`);
  }

  const anchorOrigins = new Map<YamlNode, string | null>();
  function convert(
    node: YamlNode | null, key?: YamlNode, aliasSpans?: readonly ConfigSpan[], sourcePath?: readonly string[] | null,
  ): ConfigNode {
    const keySpan = key === undefined ? undefined : nodeSpan(key);
    const span = {
      ...nodeSpan(node, key?.range?.[0]),
      ...(keySpan === undefined ? {} : { keySpan }),
      ...(aliasSpans === undefined ? {} : { aliasSpans }),
    };
    if ((node !== null && active.has(node)) || (aliasSpans !== undefined && ++expansions > 100_000)) {
      throw new Error(`Alias expansion could not be resolved at line ${span.start}.`);
    }
    if (node === null) return scalar(null, span);
    if (sourcePath !== undefined && !isAlias(node) && node.anchor !== undefined) {
      anchorOrigins.set(node, sourcePath === null ? null : JSON.stringify(sourcePath));
    }
    active.add(node);
    try {
      if (isAlias(node)) {
        const target = node.resolve(document);
        if (target === undefined) throw new Error(`Alias has no target at line ${span.start}.`);
        const references = [...(aliasSpans ?? []), nodeSpan(node)];
        if (keySpan !== undefined) references.push(keySpan);
        const anchor = target.srcToken === undefined ? undefined : anchorLines.get(target.srcToken.offset);
        if (anchor !== undefined) references.push({ start: anchor, end: anchor });
        const aliasOrigin = anchorOrigins.get(target);
        return { ...convert(target, undefined, references), aliasTarget: node.source,
          ...(aliasOrigin === undefined ? {} : { aliasOrigin }) };
      }
      if (isScalar(node)) return scalar(node.value, span, node.source?.replaceAll("_", ""));
      if (isSeq(node)) {
        // A sequence slot can be reused between commits, so its origin is positional.
        const items = node.items.map((item) => convert(isNode(item) ? item : null, undefined, aliasSpans,
          sourcePath === undefined ? undefined : null));
        return { kind: "array", items, ...span };
      }
      if (isMap(node)) {
        const entries = new Map<string, ConfigEntry>();
        // Collisions under an alternate schema leave the unaffected entries comparable.
        const ambiguousKeys = alternate ? new Set<string>() : undefined;
        for (const { key, value } of node.items) {
          const keyNode = isNode(key) ? key : null;
          const decodedKey = mappingKey(keyNode);
          const childPath = sourcePath == null ? sourcePath : [...sourcePath, configKeyIdentity(decodedKey)];
          property(entries, decodedKey, convert(isNode(value) ? value : null, keyNode ?? undefined, aliasSpans, childPath), ambiguousKeys);
        }
        return { kind: "object", entries, ...span };
      }
      throw new Error(`Unrecognised YAML node at line ${span.start}.`);
    } finally {
      active.delete(node);
    }
  }

  return convert(document.contents, undefined, undefined, []);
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
        if (format === "json") return { kind: "parsed", root: readJson(text, line) };
        const root = readYaml(text, line);
        const directive = /^%YAML[ \t]+(1\.[12])(?=[ \t\r\n]|$)/m.exec(text);
        const version = directive?.[1];
        if (directive === null || (version !== "1.1" && version !== "1.2")) return { kind: "parsed", root };

        // The same document under the other schema isolates the edits caused by the directive.
        const directiveLine = line(directive.index);
        const span = { start: directiveLine, end: directiveLine };
        const start = directive.index + directive[0].length - version.length;
        const alternateVersion = version === "1.1" ? "1.2" : "1.1";
        try {
          const alternate = readYaml(text.slice(0, start) + alternateVersion + text.slice(start + version.length), line, true);
          return { kind: "parsed", root, yamlDirective: { version, span, alternate } };
        } catch {
          return { kind: "parsed", root, yamlDirective: { version, span } };
        }
      } catch (error) {
        const code = format === "json" ? "config.invalid_json" : "config.invalid_yaml";
        const reason = error instanceof Error ? error.message : "The document could not be decoded.";
        return { kind: "unparsed", code, reason };
      }
    },
  };
}
