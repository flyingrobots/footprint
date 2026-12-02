import { configTree } from "./config-lockfiles.ts";
import type { FileChange } from "./footprint.ts";
import type { DiffHunk, HunkRange } from "./hunks.ts";
import type { ConfigDocument, ConfigDocumentsPort, ConfigFormat, ConfigNode, ConfigValue } from "./ports/config.ts";
import type { CommitId, HunkGitPort } from "./ports/git.ts";
import type { Failure } from "./symbols.ts";

type ValueSnapshot = { readonly kind: "absent" } | { readonly kind: "value"; readonly value: ConfigValue };

export interface ConfigKeyEdit {
  readonly path: readonly (string | number)[];
  readonly before: ValueSnapshot;
  readonly after: ValueSnapshot;
  readonly dependencyBump: boolean;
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

type ConfigPath = readonly (string | number)[];

interface PositionedEdit {
  readonly path: ConfigPath;
  readonly before: ConfigNode | undefined;
  readonly after: ConfigNode | undefined;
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

function nodeValue(node: ConfigNode): ConfigValue {
  if (node.kind === "scalar") return node.value;
  if (node.kind === "array") return node.items.map(nodeValue);
  return Object.fromEntries(Array.from(node.entries, ([key, value]) => [key, nodeValue(value)]));
}

function snapshot(node: ConfigNode | undefined): ValueSnapshot {
  return node === undefined ? { kind: "absent" } : { kind: "value", value: nodeValue(node) };
}

function keyEdits(before: ConfigNode | undefined, after: ConfigNode | undefined): readonly PositionedEdit[] {
  const edits: PositionedEdit[] = [];

  function compare(old: ConfigNode | undefined, next: ConfigNode | undefined, path: ConfigPath): void {
    if (old?.kind === "object" && next?.kind === "object") {
      const keys = new Set([...old.entries.keys(), ...next.entries.keys()]);
      for (const key of keys) compare(old.entries.get(key), next.entries.get(key), [...path, key]);
      return;
    }
    if (old?.kind === "array" && next?.kind === "array") {
      const size = Math.max(old.items.length, next.items.length);
      for (let index = 0; index < size; index += 1) compare(old.items[index], next.items[index], [...path, index]);
      return;
    }
    if (path.length === 0 && (old === undefined || next === undefined)) {
      const document = old ?? next;
      if (document?.kind === "object" && document.entries.size > 0) {
        for (const [key, node] of document.entries) compare(old === undefined ? undefined : node, next === undefined ? undefined : node, [key]);
        return;
      }
      if (document?.kind === "array" && document.items.length > 0) {
        document.items.forEach((node, index) => compare(old === undefined ? undefined : node, next === undefined ? undefined : node, [index]));
        return;
      }
    }
    if (old === undefined && next === undefined) return;
    if (old?.kind === "scalar" && next?.kind === "scalar" && old.value === next.value) return;
    edits.push({ path, before: old, after: next });
  }

  compare(before, after, []);
  return edits;
}

function touches(node: ConfigNode | undefined, range: HunkRange): boolean {
  return node !== undefined && range.count > 0 && node.start <= range.start + range.count - 1 && node.end >= range.start;
}

function dependencyBump(file: string, edit: PositionedEdit): boolean {
  const [section, key] = edit.path;
  const filename = file.split("/").at(-1) ?? "";
  return edit.path.length === 2 && typeof section === "string" && typeof key === "string" &&
    (DEPENDENCY_SECTIONS.get(filename)?.has(section) ?? false) &&
    edit.before?.kind === "scalar" && typeof edit.before.value === "string" &&
    edit.after?.kind === "scalar" && typeof edit.after.value === "string";
}

function parsedHunks(hunks: readonly DiffHunk[], edits: readonly PositionedEdit[], file: string): readonly ConfigHunk[] {
  return hunks.map((hunk) => ({
    ...hunk,
    edits: edits.filter((edit) => touches(edit.before, hunk.base) || touches(edit.after, hunk.head)).map((edit) => ({
      path: edit.path, before: snapshot(edit.before), after: snapshot(edit.after),
      dependencyBump: dependencyBump(file, edit),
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
    files.push({ ...file, status: "parsed", hunks: parsedHunks(hunks, edits, change.path) });
  }
  const commits = "code" in range
    ? { baseCommit: null, headCommit: null }
    : { baseCommit: range.base, headCommit: range.head };
  return { ...commits, files };
}
