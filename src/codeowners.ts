import type { CommitId, GitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

const FILES = [".github/CODEOWNERS", "CODEOWNERS", "docs/CODEOWNERS"] as const;
const MAX_BYTES = 3 * 1024 * 1024;

export type Codeowners =
  | { readonly status: "available"; readonly base: CommitId; readonly source: typeof FILES[number]; readonly files: ReadonlyMap<string, readonly string[]> }
  | { readonly status: "missing"; readonly base: CommitId }
  | { readonly status: "unavailable"; readonly base: CommitId | null; readonly reason: Failure };

type Token = { readonly kind: "literal"; readonly text: string } | { readonly kind: "star" | "single" };
type Segment = "globstar" | readonly Token[];
interface Rule {
  readonly segments: readonly Segment[];
  readonly rooted: boolean;
  readonly directoryOnly: boolean;
  readonly matchesSubtree: boolean;
  readonly owners: readonly string[];
}

function segment(raw: string): Segment | null {
  if (raw === "**") return "globstar";
  const matches = raw.match(/\\[\s\S]|[\s\S]/gu) ?? [];
  const tokens: Token[] = [];
  let starRun = 0;
  for (const token of matches) {
    starRun = token === "*" ? starRun + 1 : 0;
    if (starRun >= 3) return null;
    if (token === "[" || token === "\\" || token === "\0") return null;
    if (token === "*") {
      if (tokens.at(-1)?.kind !== "star") tokens.push({ kind: "star" });
    } else if (token === "?") tokens.push({ kind: "single" });
    else tokens.push({ kind: "literal", text: token.startsWith("\\") ? token.slice(1) : token });
  }
  return tokens;
}

function ruleOf(line: string): Rule | null {
  const fields = line.trimStart().match(/(?:\\[^\r\n]|[^\s\\]|\\)+/gu) ?? [];
  const [path, ...remaining] = fields;
  if (path === undefined || path.startsWith("#") || path.startsWith("!") || path.startsWith("\\#")) return null;
  const comment = remaining.findIndex((field) => field.startsWith("#"));
  const owners = comment === -1 ? remaining : remaining.slice(0, comment);
  if (!owners.every((owner) => /^@[\w-]+(?:\/[\w.-]+)?$|^[^\s@/]+@[^\s@/]+\.[^\s@/]+$/u.test(owner))) return null;

  const directoryOnly = path.endsWith("/");
  // The root directory has zero components. Empty components in other patterns remain invalid.
  const parts = path === "/" ? [] : path.replace(/^\//, "").replace(/\/$/, "").split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) return null;
  const segments = parts.map(segment).filter((part) => part !== null);
  if (segments.length !== parts.length) return null;
  const final = segments.at(-1);
  return {
    segments,
    rooted: path.startsWith("/") || parts.length > 1 && parts[0] !== "**",
    directoryOnly,
    matchesSubtree: directoryOnly || final !== undefined && final !== null && final !== "globstar" && final.every((token) => token.kind === "literal"),
    owners: [...new Set(owners)],
  };
}

/** Match a single path component. A star can retry from a later character without backtracking other tokens. */
function matchesComponent(tokens: readonly Token[], part: string): boolean {
  const chars = [...part];
  let tokenIndex = 0;
  let charIndex = 0;
  let lastStar = -1;
  let consumedByStar = 0;
  while (charIndex < chars.length) {
    const token = tokens[tokenIndex];
    if (token?.kind === "single" || token?.kind === "literal" && token.text === chars[charIndex]) {
      tokenIndex++;
      charIndex++;
    } else if (token?.kind === "star") {
      lastStar = tokenIndex++;
      consumedByStar = charIndex;
    } else if (lastStar !== -1) {
      tokenIndex = lastStar + 1;
      charIndex = ++consumedByStar;
    } else return false;
  }
  while (tokens[tokenIndex]?.kind === "star") tokenIndex++;
  return tokenIndex === tokens.length;
}

/** Evaluate against path components so a single star never consumes a slash. */
function matches(rule: Rule, parts: readonly string[]): boolean {
  let positions = rule.rooted ? [0] : parts.map((_, index) => index);
  for (const [index, part] of rule.segments.entries()) {
    if (positions.length === 0) return false;
    if (part === "globstar") {
      if (index === rule.segments.length - 1) {
        return positions.some((position) => position < parts.length - Number(rule.directoryOnly));
      }
      const first = positions[0] ?? parts.length;
      positions = Array.from({ length: parts.length - first + 1 }, (_, offset) => first + offset);
    } else {
      positions = positions.flatMap((position) => {
        const input = parts[position];
        return input !== undefined && matchesComponent(part, input) ? [position + 1] : [];
      });
    }
  }
  return positions.some((end) => rule.directoryOnly ? end < parts.length : rule.matchesSubtree || end === parts.length);
}

export function declaredOwners(text: string, paths: readonly string[]): ReadonlyMap<string, readonly string[]> {
  const rules = text.split(/\r?\n/).map(ruleOf).filter((rule) => rule !== null).reverse();
  return new Map([...new Set(paths)].sort().map((path) => {
    const parts = path.split("/");
    return [path, rules.find((rule) => matches(rule, parts))?.owners ?? []];
  }));
}

export async function readCodeowners(
  git: Pick<GitPort, "readFile">, base: CommitId | null, paths: readonly string[],
): Promise<Codeowners> {
  if (base === null) {
    return { status: "unavailable", base, reason: { code: "codeowners.base_unresolved", reason: "The comparison base could not be pinned." } };
  }
  for (const source of FILES) {
    const content = await git.readFile(base, source, MAX_BYTES - 1);
    if (content === null) continue;
    if (typeof content !== "string") return { status: "unavailable", base, reason: content };
    return { status: "available", base, source, files: declaredOwners(content, paths) };
  }
  return { status: "missing", base };
}
