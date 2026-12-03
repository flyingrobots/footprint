import { configTree } from "./config-lockfiles.ts";
import { configKeyIdentity } from "./config-keys.ts";
import type { FileChange } from "./footprint.ts";
import type { DiffHunk, HunkRange } from "./hunks.ts";
import type { ConfigDocument, ConfigDocumentsPort, ConfigEntry, ConfigFormat, ConfigMapKey, ConfigNode, ConfigSpan, ConfigValue, ExactConfigNumber, YamlFloatKey } from "./ports/config.ts";
import type { CredentialDetector } from "./ports/credentials.ts";
import type { CommitId, HunkGitPort } from "./ports/git.ts";
import type { Failure } from "./symbols.ts";

type PresentValue =
  | { readonly kind: "value"; readonly value: ConfigValue }
  | ExactConfigNumber
  | { readonly kind: "mapping"; readonly entries: readonly { readonly key: ConfigMapKey; readonly value: PresentValue }[] }
  | { readonly kind: "sequence"; readonly items: readonly PresentValue[] };
type ValueSnapshot = { readonly kind: "absent" } | PresentValue;

export interface ConfigKeyEdit {
  readonly path: ConfigPath;
  readonly before: ValueSnapshot;
  readonly after: ValueSnapshot;
  readonly dependencyBump: boolean;
  readonly historicalCredential?: true;
}

interface ConfigHunk extends DiffHunk {
  readonly edits: readonly ConfigKeyEdit[];
}

type ConfigHunkFile = {
  readonly path: string;
  readonly previousPath?: string;
  readonly format: ConfigFormat;
} & (
  | { readonly status: "parsed"; readonly hunks: readonly ConfigHunk[] }
  | { readonly status: "unparsed"; readonly hunks: readonly DiffHunk[]; readonly issues: readonly (Failure & { readonly side: "base" | "head" })[] }
  | { readonly status: "unavailable"; readonly hunks: null; readonly reason: Failure }
);

export interface ConfigHunkPlacements {
  readonly baseCommit: CommitId | null;
  readonly headCommit: CommitId | null;
  readonly files: readonly ConfigHunkFile[];
}

export function hasDependencyBump(placements: ConfigHunkPlacements): boolean {
  return placements.files.some((file) => file.status === "parsed" &&
    file.hunks.some((hunk) => hunk.edits.some((edit) => edit.dependencyBump)));
}

type ConfigRange = { readonly base: CommitId; readonly head: CommitId } | Failure;
type DocumentSides = { readonly base: ConfigDocumentsPort; readonly head: ConfigDocumentsPort };

type ConfigPath = readonly (string | number | {
  readonly kind: "yaml_key";
  readonly value: Exclude<ConfigMapKey, string | YamlFloatKey>;
  readonly yaml_type?: "float";
})[];

interface PositionedEdit {
  readonly path: ConfigPath;
  readonly before: ConfigNode | undefined;
  readonly after: ConfigNode | undefined;
  readonly aliasSelectionMayHaveChanged: boolean;
}

const DEPENDENCY_SECTIONS = new Map<string, ReadonlySet<string>>([
  ["package.json", new Set(["dependencies", "devDependencies", "optionalDependencies", "peerDependencies"])],
  ["composer.json", new Set(["require", "require-dev"])],
  ["pubspec.yaml", new Set(["dependencies", "dev_dependencies"])],
]);

function fileFormat(path: string): ConfigFormat | null {
  if (/\.json$/i.test(path)) return "json";
  return /\.ya?ml$/i.test(path) ? "yaml" : null;
}

function pathKey(key: ConfigMapKey): ConfigPath[number] {
  if (key !== null && typeof key === "object" && key.kind === "yaml_float") {
    return { kind: "yaml_key", value: key.value, yaml_type: "float" };
  }
  return typeof key === "string" ? key : { kind: "yaml_key", value: key };
}

function nodeValue(node: ConfigNode): PresentValue {
  if (node.kind === "scalar") return { kind: "value", value: node.value };
  if (node.kind === "number") return { kind: "number", decimal: node.decimal };
  if (node.kind === "array") {
    const items = node.items.map(nodeValue);
    return items.every((item) => item.kind === "value")
      ? { kind: "value", value: items.map((item) => item.value) }
      : { kind: "sequence", items };
  }
  const entries = Array.from(node.entries.values(), ({ key, node: value }) => ({ key, value: nodeValue(value) }));
  const object: [string, ConfigValue][] = [];
  for (const entry of entries) {
    if (typeof entry.key !== "string" || entry.value.kind !== "value") return { kind: "mapping", entries };
    object.push([entry.key, entry.value.value]);
  }
  return { kind: "value", value: Object.fromEntries(object) };
}

function snapshot(node: ConfigNode | undefined): ValueSnapshot {
  return node === undefined ? { kind: "absent" } : nodeValue(node);
}

function keyEdits(before: ConfigNode | undefined, after: ConfigNode | undefined): readonly PositionedEdit[] {
  const edits: PositionedEdit[] = [];

  function compare(old: ConfigNode | undefined, next: ConfigNode | undefined, path: ConfigPath, ancestorChanged = false): void {
    const originMayHaveChanged = old?.aliasOrigin === null || next?.aliasOrigin === null ||
      (old?.aliasOrigin !== undefined && next?.aliasOrigin !== undefined && old.aliasOrigin !== next.aliasOrigin);
    const aliasSelectionMayHaveChanged = ancestorChanged || (old?.aliasTarget !== undefined && next?.aliasTarget !== undefined &&
      (old.aliasTarget !== next.aliasTarget || originMayHaveChanged));
    if (old?.kind === "object" && next?.kind === "object") {
      const keys = new Set([...old.entries.keys(), ...next.entries.keys()]);
      for (const identity of keys) {
        const before = old.entries.get(identity);
        const after = next.entries.get(identity);
        const entry = before ?? after;
        if (entry !== undefined) compare(before?.node, after?.node, [...path, pathKey(entry.key)], aliasSelectionMayHaveChanged);
      }
      return;
    }
    if (old?.kind === "array" && next?.kind === "array" && old.items.length === next.items.length) {
      for (let index = 0; index < old.items.length; index += 1) compare(old.items[index], next.items[index], [...path, index], aliasSelectionMayHaveChanged);
      return;
    }
    if (path.length === 0 && (old === undefined || next === undefined)) {
      const document = old ?? next;
      if (document?.kind === "object" && document.entries.size > 0) {
        for (const { key, node } of document.entries.values()) {
          compare(old === undefined ? undefined : node, next === undefined ? undefined : node, [pathKey(key)]);
        }
        return;
      }
      if (document?.kind === "array" && document.items.length > 0) {
        document.items.forEach((node, index) => compare(old === undefined ? undefined : node, next === undefined ? undefined : node, [index]));
        return;
      }
    }
    if (old === undefined && next === undefined) return;
    if (old?.kind === "scalar" && next?.kind === "scalar" && old.value === next.value) return;
    if (old?.kind === "number" && next?.kind === "number" && old.decimal === next.decimal) return;
    edits.push({ path, before: old, after: next, aliasSelectionMayHaveChanged });
  }

  compare(before, after, []);
  return edits;
}

function intersects(source: ConfigSpan, range: HunkRange): boolean {
  return range.count > 0 && source.start <= range.start + range.count - 1 && source.end >= range.start;
}

function touches(node: ConfigNode | undefined, range: HunkRange): boolean {
  return node !== undefined && (intersects(node, range) ||
    (node.keySpan !== undefined && intersects(node.keySpan, range)) ||
    (node.aliasSpans?.some((source) => intersects(source, range)) ?? false));
}

function sameValue(left: ConfigNode, right: ConfigNode): boolean {
  if (left.kind === "scalar" && right.kind === "scalar") return left.value === right.value;
  if (left.kind === "number" && right.kind === "number") return left.decimal === right.decimal;
  if (left.kind === "array" && right.kind === "array") return sameItems(left.items, right.items);
  if (left.kind === "object" && right.kind === "object") {
    if (left.entries.size !== right.entries.size) return false;
    return Array.from(left.entries).every(([identity, entry]) => {
      const other = right.entries.get(identity);
      return other !== undefined && sameValue(entry.node, other.node);
    });
  }
  return false;
}

function sameItems(left: readonly ConfigNode[], right: readonly ConfigNode[]): boolean {
  return left.length === right.length && left.every((item, index) => {
    const other = right[index];
    return other !== undefined && sameValue(item, other);
  });
}

/** Compare just the resolved values whose own source appears in the hunk. */
function overlappingValue(node: ConfigNode, range: HunkRange): ConfigNode | undefined {
  if (!touches(node, range)) return undefined;
  const keyTouches = node.keySpan !== undefined && intersects(node.keySpan, range);
  if (node.kind === "array" && node.items.length > 0) {
    const items = overlappingItems(node.items, range);
    return items.length > 0 || keyTouches ? { ...node, items } : undefined;
  }
  if (node.kind === "object" && node.entries.size > 0) {
    const entries = new Map<string, ConfigEntry>();
    for (const [identity, entry] of node.entries) {
      const value = overlappingValue(entry.node, range);
      if (value !== undefined) entries.set(identity, { key: entry.key, node: value });
    }
    // Keep a touched collection key even when its children are on other lines.
    return entries.size > 0 || keyTouches ? { ...node, entries } : undefined;
  }
  return node;
}

function overlappingItems(items: readonly ConfigNode[], range: HunkRange): ConfigNode[] {
  const matching: ConfigNode[] = [];
  for (const item of items) {
    const value = overlappingValue(item, range);
    if (value !== undefined) matching.push(value);
  }
  return matching;
}

function editTouches(edit: PositionedEdit, hunk: DiffHunk): boolean {
  const { before, after } = edit;
  if (before?.kind === "array" && after?.kind === "array" && before.items.length !== after.items.length) {
    // Report a whole-array snapshot at each hunk that actually changes its overlapping items.
    const oldItems = overlappingItems(before.items, hunk.base);
    const newItems = overlappingItems(after.items, hunk.head);
    return !sameItems(oldItems, newItems);
  }
  return touches(before, hunk.base) || touches(after, hunk.head);
}

function dependencyBump(file: string, edit: PositionedEdit): boolean {
  const [section, key] = edit.path;
  const filename = file.split("/").at(-1) ?? "";
  return edit.path.length === 2 && typeof section === "string" && typeof key === "string" &&
    (DEPENDENCY_SECTIONS.get(filename)?.has(section) ?? false) &&
    edit.before?.kind === "scalar" && typeof edit.before.value === "string" &&
    edit.after?.kind === "scalar" && typeof edit.after.value === "string";
}

interface DirectiveEdits {
  readonly span: ConfigSpan;
  readonly paths: readonly string[];
}

function pathIdentity(path: ConfigPath): string {
  return path.map((segment) => {
    const identity = typeof segment === "object"
      ? `key:${segment.yaml_type ?? ""}:${configKeyIdentity(segment.value)}`
      : typeof segment === "number" ? `index:${segment}` : `key:${configKeyIdentity(segment)}`;
    return `${identity.length}:${identity}`;
  }).join("");
}

function directiveEdits(document: ConfigDocument, other: ConfigDocument, file: string): DirectiveEdits | undefined {
  if (document.kind !== "parsed" || other.kind !== "parsed") return undefined;
  const directive = document.yamlDirective;
  if (directive?.alternate === undefined || directive.version === (other.yamlDirective?.version ?? "1.2")) return undefined;
  const edits = keyEdits(configTree(file, document.root), configTree(file, directive.alternate));
  return { span: directive.span, paths: edits.map((edit) => pathIdentity(edit.path)) };
}

function directiveTouches(directive: DirectiveEdits | undefined, range: HunkRange, path: ConfigPath): boolean {
  if (directive === undefined || !intersects(directive.span, range)) return false;
  const identity = pathIdentity(path);
  return directive.paths.some((candidate) => candidate.startsWith(identity) || identity.startsWith(candidate));
}

function visitConfigStrings(node: ConfigNode, visit: (value: string, viaAlias: boolean, source: "key" | "value") => void): void {
  if (node.kind === "scalar" && typeof node.value === "string") visit(node.value, node.aliasSpans !== undefined, "value");
  if (node.kind === "array") node.items.forEach((child) => visitConfigStrings(child, visit));
  if (node.kind === "object") {
    for (const { key, node: child } of node.entries.values()) {
      if (typeof key === "string") visit(key, child.aliasSpans !== undefined, "key");
      visitConfigStrings(child, visit);
    }
  }
}

function captureHistoricalEdit(
  edit: PositionedEdit, detector: Pick<CredentialDetector, "onHistoricalConfig">, inBase: (value: string, source?: "key") => boolean,
): boolean {
  let matched = false;
  function capture(value: string) {
    if (detector.onHistoricalConfig(value)) matched = true;
  }
  // A newly added leaf can still name an existing parent. A changed or
  // uncertain alias binding can also select a historical final key.
  const historicalPath = edit.before === undefined ? edit.path.slice(0, -1) : edit.path;
  for (const part of historicalPath) if (typeof part === "string") capture(part);
  const finalKey = edit.path.at(-1);
  if (edit.before === undefined && edit.aliasSelectionMayHaveChanged && typeof finalKey === "string" && inBase(finalKey, "key")) {
    capture(finalKey);
  }
  if (edit.before !== undefined) visitConfigStrings(edit.before, capture);
  // An alias can select historical text on a line whose other content changed.
  // Confirm the decoded string against the pinned base document.
  if (edit.after !== undefined) {
    visitConfigStrings(edit.after, (value, viaAlias) => {
      if (viaAlias && inBase(value)) capture(value);
    });
  }
  return matched;
}

function parsedHunks(
  hunks: readonly DiffHunk[], edits: readonly PositionedEdit[], file: string,
  directives: { readonly base?: DirectiveEdits; readonly head?: DirectiveEdits },
  credentials?: Pick<CredentialDetector, "onHistoricalConfig">,
  baseDocument?: ConfigNode,
): readonly ConfigHunk[] {
  let baseText: { strings: Set<string>; keys: Set<string> } | undefined;
  function inBase(value: string, source?: "key"): boolean {
    if (baseDocument === undefined) return false;
    if (baseText === undefined) {
      const strings = new Set<string>();
      const keys = new Set<string>();
      visitConfigStrings(baseDocument, (text, _viaAlias, origin) => {
        strings.add(text);
        if (origin === "key") keys.add(text);
      });
      baseText = { strings, keys };
    }
    return (source === "key" ? baseText.keys : baseText.strings).has(value);
  }
  return hunks.map((hunk) => ({
    ...hunk,
    edits: edits.filter((edit) => editTouches(edit, hunk) || directiveTouches(directives.base, hunk.base, edit.path) ||
      directiveTouches(directives.head, hunk.head, edit.path)).map((edit) => ({
      path: edit.path, before: snapshot(edit.before), after: snapshot(edit.after),
      dependencyBump: dependencyBump(file, edit),
      ...(credentials !== undefined && captureHistoricalEdit(edit, credentials, inBase) ? { historicalCredential: true } : {}),
    })),
  }));
}

function documentIssue(document: ConfigDocument, expectedMissing: boolean): Failure | null {
  if (document.kind === "unparsed") return { code: document.code, reason: document.reason };
  if (document.kind === "absent" && !expectedMissing) {
    return { code: "config.missing_content", reason: "Git could not supply the changed document at this commit." };
  }
  return null;
}

export async function configHunkPlacements(
  changes: readonly FileChange[],
  range: ConfigRange,
  git: Pick<HunkGitPort, "diffHunks">,
  documents: DocumentSides | null,
  credentials?: Pick<CredentialDetector, "onHistoricalConfig">,
): Promise<ConfigHunkPlacements> {
  const files: ConfigHunkFile[] = [];
  for (const change of changes) {
    const format = fileFormat(change.path);
    if (format === null) continue;
    const file = { path: change.path, format, ...(change.previousPath === undefined ? {} : { previousPath: change.previousPath }) };

    if (change.binary) {
      files.push({ ...file, status: "unavailable", hunks: null, reason: { code: "git.hunks_binary", reason: "Git reports a binary file without text hunks." } });
      continue;
    }
    if ("code" in range) {
      files.push({ ...file, status: "unavailable", hunks: null, reason: range });
      continue;
    }
    if (documents === null) {
      files.push({ ...file, status: "unavailable", hunks: null, reason: { code: "config.reader_unavailable", reason: "The committed document reader is unavailable." } });
      continue;
    }

    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      files.push({ ...file, status: "unavailable", hunks: null, reason: hunks });
      continue;
    }

    const previousPath = change.previousPath ?? change.path;
    const [base, head] = await Promise.all([
      documents.base.read(previousPath, fileFormat(previousPath) ?? format),
      documents.head.read(change.path, format),
    ]);
    const allowsMissingBase = change.previousPath === undefined && change.removed === 0 && hunks.length === 1 && hunks[0]?.base.start === 0;
    const allowsMissingHead = change.previousPath === undefined && change.added === 0 && hunks.length === 1 && hunks[0]?.head.start === 0;
    const baseIssue = documentIssue(base, allowsMissingBase);
    const headIssue = documentIssue(head, allowsMissingHead);
    if (baseIssue !== null || headIssue !== null) {
      const issues: (Failure & { readonly side: "base" | "head" })[] = [];
      if (baseIssue !== null) issues.push({ side: "base", ...baseIssue });
      if (headIssue !== null) issues.push({ side: "head", ...headIssue });
      files.push({ ...file, status: "unparsed", hunks, issues });
      continue;
    }

    const before = base.kind === "parsed" ? configTree(previousPath, base.root) : undefined;
    const after = head.kind === "parsed" ? configTree(change.path, head.root) : undefined;
    const edits = keyEdits(before, after);
    const directives = { base: directiveEdits(base, head, previousPath), head: directiveEdits(head, base, change.path) };
    files.push({ ...file, status: "parsed", hunks: parsedHunks(hunks, edits, change.path, directives, credentials,
      base.kind === "parsed" ? base.root : undefined) });
  }
  const commits = "code" in range
    ? { baseCommit: null, headCommit: null }
    : { baseCommit: range.base, headCommit: range.head };
  return { ...commits, files };
}
