import type { FileChange } from "./footprint.ts";
import type { DiffHunk, HunkRange } from "./hunks.ts";
import type { CommitId, FilesPort, HunkGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

type HeadingLocation =
  | { readonly kind: "heading"; readonly path: readonly string[]; readonly line: number; readonly newHeading: boolean }
  | { readonly kind: "outside" }
  | ({ readonly kind: "unplaced" } & Failure);

interface MarkdownHunk extends DiffHunk {
  readonly locations: readonly HeadingLocation[];
}

type MarkdownFile = {
  readonly path: string;
  readonly previousPath?: string;
} & (
  | { readonly hunks: readonly MarkdownHunk[] }
  | { readonly hunks: null; readonly reason: Failure }
);

export interface MarkdownHunkPlacements {
  readonly baseCommit: CommitId | null;
  readonly headCommit: CommitId | null;
  readonly files: readonly MarkdownFile[];
}

interface Heading {
  readonly level: number;
  readonly title: string;
  readonly line: number;
  readonly end: number;
  readonly path: readonly string[];
}

const FENCE = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;
const LIST_PREFIX = /^ {0,3}(?:[-+*]|[0-9]{1,9}[.)]) {1,4}(?=[^ ]|$)/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+([^\r\n]*)|$)/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const INTERRUPTS_PARAGRAPH = /^ {0,3}(?:>|<(?:[A-Za-z!?/]))/;
const HTML_COMMENT = /^ {0,3}<!--/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/** Remove indentation by columns, using Markdown's four-column tab stops. */
function withoutIndent(line: string, indent: number): string | null {
  let column = 0;
  let index = 0;
  while (column < indent) {
    const character = line[index];
    if (character === " ") column += 1;
    else if (character === "\t") column += 4 - (column % 4);
    else return null;
    index += 1;
  }
  return " ".repeat(column - indent) + line.slice(index);
}

/** Scan document headings, keeping the original Git line numbers. */
function headingsOf(text: string): readonly Heading[] {
  const headings: Heading[] = [];
  const stack: Heading[] = [];
  let fence: { readonly marker: string; readonly indent: number } | null = null;
  let listIndent = 0;
  let commentIndent: number | null = null;
  let paragraph: { readonly line: number; readonly lines: string[] } | null = null;

  function add(level: number, title: string, line: number, end: number): void {
    while ((stack.at(-1)?.level ?? 0) >= level) stack.pop();
    const parents = stack.filter((parent) => !(parent === headings[0] && parent.level === 1));
    const path = [...parents.map((parent) => parent.title), title];
    const heading = { level, title, line, end, path };
    headings.push(heading);
    stack.push(heading);
  }

  for (const [index, raw] of text.split("\n").entries()) {
    const line = raw.replace(/\r$/, "");
    const lineNo = index + 1;
    const blank = /^[ \t]*$/.test(line);
    if (fence !== null) {
      if (blank) continue;
      const body = withoutIndent(line, fence.indent);
      if (body !== null) {
        const close = FENCE.exec(body);
        const marker = close?.[1];
        if (marker !== undefined && marker[0] === fence.marker[0] && marker.length >= fence.marker.length &&
            /^[ \t]*$/.test(close?.[2] ?? "")) fence = null;
        continue;
      }
      // A fenced block in a list ends when the list item's indentation ends.
      fence = null;
    }
    if (commentIndent !== null) {
      if (blank) continue;
      const body = withoutIndent(line, commentIndent);
      if (body !== null) {
        if (body.includes("-->")) commentIndent = null;
        continue;
      }
      commentIndent = null;
    }

    if (!blank && withoutIndent(line, listIndent) === null) listIndent = 0;
    const underline = SETEXT.exec(line)?.[1];
    if (listIndent === 0 && underline !== undefined && paragraph !== null) {
      add(underline[0] === "=" ? 1 : 2, paragraph.lines.join(" "), paragraph.line, lineNo);
      paragraph = null;
      continue;
    }

    const thematicBreak = THEMATIC_BREAK.test(line);
    const listPrefix = thematicBreak ? undefined : LIST_PREFIX.exec(line)?.[0];
    if (listPrefix !== undefined) listIndent = listPrefix.length;
    const body = listPrefix === undefined ? withoutIndent(line, listIndent) ?? "" : line.slice(listPrefix.length);
    const fenceMatch = FENCE.exec(body);
    const marker = fenceMatch?.[1];
    if (marker !== undefined && (marker[0] === "~" || !(fenceMatch?.[2] ?? "").includes("`"))) {
      fence = { marker, indent: listIndent };
      paragraph = null;
      continue;
    }
    if (HTML_COMMENT.test(body)) {
      commentIndent = body.includes("-->") ? null : listIndent;
      paragraph = null;
      continue;
    }
    if (listIndent > 0) {
      paragraph = null;
      continue;
    }

    const atx = ATX.exec(line);
    const hashes = atx?.[1];
    if (hashes !== undefined) {
      const body = atx?.[2] ?? "";
      const title = /^#+[ \t]*$/.test(body) ? "" : body.replace(/[ \t]+#+[ \t]*$/, "").trim();
      add(hashes.length, title, lineNo, lineNo);
      paragraph = null;
      continue;
    }

    if (blank || underline !== undefined || INTERRUPTS_PARAGRAPH.test(line) || thematicBreak) {
      paragraph = null;
    } else if (paragraph !== null || withoutIndent(line, 4) === null) {
      paragraph ??= { line: lineNo, lines: [] };
      paragraph.lines.push(line.trim());
    }
  }
  return headings;
}

function headingAt(headings: readonly Heading[], line: number): number {
  let first = 0;
  let last = headings.length;
  while (first < last) {
    const middle = first + Math.floor((last - first) / 2);
    const heading = headings[middle];
    if (heading !== undefined && heading.line <= line) first = middle + 1;
    else last = middle;
  }
  return first - 1;
}

function locate(headings: readonly Heading[], hunk: HunkRange): readonly HeadingLocation[] {
  const end = hunk.start + Math.max(0, hunk.count - 1);
  const first = headingAt(headings, hunk.start);
  const locations: HeadingLocation[] = first === -1 ? [{ kind: "outside" }] : [];
  for (let index = Math.max(0, first); index < headings.length; index += 1) {
    const heading = headings[index];
    if (heading === undefined || heading.line > end) break;
    locations.push({
      kind: "heading",
      path: heading.path,
      line: heading.line,
      newHeading: hunk.count > 0 && heading.end >= hunk.start,
    });
  }
  return locations;
}

export async function markdownHunkPlacements(
  changes: readonly FileChange[],
  range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  git: Pick<HunkGitPort, "diffHunks">,
  files: Pick<FilesPort, "readText"> | null,
): Promise<MarkdownHunkPlacements> {
  const placements: MarkdownFile[] = [];
  for (const change of changes) {
    if (!/\.(?:md|markdown)$/i.test(change.path)) continue;
    const file = { path: change.path, ...(change.previousPath === undefined ? {} : { previousPath: change.previousPath }) };
    if (change.binary) {
      placements.push({ ...file, hunks: null, reason: { code: "git.hunks_binary", reason: "Git reports a binary file without text hunks." } });
      continue;
    }
    if (change.added === 0 && change.removed === 0) {
      placements.push({ ...file, hunks: [] });
      continue;
    }
    if ("code" in range) {
      placements.push({ ...file, hunks: null, reason: range });
      continue;
    }

    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      placements.push({ ...file, hunks: null, reason: hunks });
      continue;
    }
    const text = files === null
      ? { code: "file.unreadable", reason: "The head document reader is unavailable." }
      : await files.readText(change.path);
    placements.push({
      ...file,
      hunks: typeof text === "string"
        ? locateHunks(hunks, headingsOf(text))
        : hunks.map((hunk) => ({ ...hunk, locations: [{ kind: "unplaced", ...text }] })),
    });
  }
  const commits = "code" in range
    ? { baseCommit: null, headCommit: null }
    : { baseCommit: range.base, headCommit: range.head };
  return { ...commits, files: placements };
}

function locateHunks(hunks: readonly DiffHunk[], headings: readonly Heading[]): readonly MarkdownHunk[] {
  return hunks.map((hunk) => ({ ...hunk, locations: locate(headings, hunk.head) }));
}
