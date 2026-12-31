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
const LIST_MARKER = /^ {0,3}([-+*]|[0-9]{1,9}[.)])(?=[ \t]|$)/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+([^\r\n]*)|$)/;
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
const QUOTE_MARKER = /^ {0,3}>[ \t]?/;
const BLANK = /^[ \t]*$/;
const YAML_FIELD = /^[\w"'-][^:]*:(?:[ \t]|$)/;
const TOML_KEY_SEGMENT = /(?:[A-Za-z0-9_-]+|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*')/;
const TOML_KEY = String.raw`${TOML_KEY_SEGMENT.source}(?:[ \t]*\.[ \t]*${TOML_KEY_SEGMENT.source})*`;
const TOML_FIELD = new RegExp(String.raw`^(?:${TOML_KEY}[ \t]*=[ \t]*[^# \t]|\[[ \t]*${TOML_KEY}[ \t]*\][ \t]*(?:#.*)?$|\[\[[ \t]*${TOML_KEY}[ \t]*\]\][ \t]*(?:#.*)?$)`);
const LINK_REFERENCE = /^ {0,3}\[(?:\\[^\r\n]|[^\[\]\\\r\n])+\]:[ \t]*(?:\n[ \t]*)?(<(?:\\[^\r\n]|[^<>\\\r\n])*>|(?!<)[^\u0000-\u0020\u007f]+)(?:(?:[ \t]+|[ \t]*\n[ \t]*)(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|\((?:\\.|[^()\\\r\n])*\)))?[ \t]*$/;
const THEMATIC_BREAK = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;
const RAW_HTML_OPEN = /^ {0,3}<(?:pre|script|style|textarea)(?=[ \t>]|$)/i;
const RAW_HTML_END = /<\/(?:pre|script|style|textarea)>/i;
const HTML_NAME = /^ {0,3}<\/?([A-Za-z][A-Za-z0-9-]*)(?=[ \t]|\/?>|$)/;
const HTML_BLOCK_TAGS = new Set([
  "address", "article", "aside", "base", "basefont", "blockquote", "body", "caption",
  "center", "col", "colgroup", "dd", "details", "dialog", "dir", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "frame", "frameset", "h1", "h2",
  "h3", "h4", "h5", "h6", "head", "header", "hr", "html", "iframe", "legend", "li",
  "link", "main", "menu", "menuitem", "nav", "noframes", "ol", "optgroup", "option",
  "p", "param", "search", "section", "summary", "table", "tbody", "td", "tfoot", "th",
  "thead", "title", "tr", "track", "ul",
]);
const HTML_TAG_LINE = /^ {0,3}(?:<\/[A-Za-z][A-Za-z0-9-]*[ \t]*>|<(?!pre(?=[ \t/>])|script(?=[ \t/>])|style(?=[ \t/>])|textarea(?=[ \t/>]))[A-Za-z][A-Za-z0-9-]*(?:[ \t]+[A-Za-z_:][A-Za-z0-9_.:-]*(?:[ \t]*=[ \t]*(?:"[^"]*"|'[^']*'|[^ \t"'=`<>]+))?)*[ \t]*\/?>)[ \t]*$/i;
const HTML_DELIMITERS = [
  [/^ {0,3}<!--/, /-->/],
  [/^ {0,3}<\?/, /\?>/],
  [/^ {0,3}<![A-Za-z]/, />/],
  [/^ {0,3}<!\[CDATA\[/, /\]\]>/],
] as const;

type HtmlEnd = RegExp | "blank";

function htmlEnd(line: string, inParagraph: boolean): HtmlEnd | null {
  if (RAW_HTML_OPEN.test(line)) return RAW_HTML_END;
  const delimited = HTML_DELIMITERS.find(([start]) => start.test(line));
  if (delimited !== undefined) return delimited[1];
  const name = HTML_NAME.exec(line)?.[1]?.toLowerCase();
  if (name !== undefined && HTML_BLOCK_TAGS.has(name)) return "blank";
  return !inParagraph && HTML_TAG_LINE.test(line) ? "blank" : null;
}

function advanceColumn(column: number, character: string): number {
  return character === "\t" ? column + 4 - (column % 4) : column + 1;
}

function listItem(line: string, inParagraph: boolean, parentIndent = 0): { readonly indent: number; readonly body: string } | null {
  const match = LIST_MARKER.exec(line);
  const marker = match?.[1];
  if (match === null || marker === undefined) return null;

  let index = match[0].length;
  const prefix = parentIndent + index;
  let column = prefix;
  for (let character = line[index]; character === " " || character === "\t"; character = line[index]) {
    column = advanceColumn(column, character);
    index += 1;
  }
  const empty = index === line.length;
  const ordered = marker.length > 1;
  if (inParagraph && (empty || (ordered && Number(marker.slice(0, -1)) !== 1))) return null;

  const padding = column - prefix;
  if (empty || padding > 4) return { indent: prefix + 1, body: " ".repeat(Math.max(0, padding - 1)) + line.slice(index) };
  return { indent: column, body: line.slice(index) };
}

/** Remove indentation by columns, using Markdown's four-column tab stops. */
function withoutIndent(line: string, indent: number, column = 0): string | null {
  let index = 0;
  while (column < indent) {
    const character = line[index];
    if (character !== " " && character !== "\t") return null;
    column = advanceColumn(column, character);
    index += 1;
  }
  return " ".repeat(column - indent) + line.slice(index);
}

function linkReference(text: string): boolean {
  const match = LINK_REFERENCE.exec(text);
  const destination = match?.[1];
  if (destination === undefined || match?.[0].length !== text.length) return false;
  if (destination.startsWith("<")) return true;

  let depth = 0;
  for (let index = 0; index < destination.length; index += 1) {
    const character = destination[index];
    if (character === "\\" && /[\\()]/.test(destination[index + 1] ?? "")) {
      index += 1;
    } else if (character === "(") {
      depth += 1;
    } else if (character === ")") {
      if (depth === 0) return false;
      depth -= 1;
    }
  }
  return depth === 0;
}

/** The destination and title may each start on the next physical line. */
function referenceLines(lines: readonly string[], index: number, line: string): number {
  if (!/^ {0,3}\[/.test(line)) return 0;
  let count = 1;
  while (count < 3) {
    const next = lines[index + count];
    if (next === undefined || SETEXT.test(next) || QUOTE_MARKER.test(next) || interruptsParagraph(next)) break;
    count += 1;
  }
  for (; count > 0; count -= 1) {
    if (linkReference(lines.slice(index, index + count).join("\n"))) return count;
  }
  return 0;
}

function openingFence(line: string): string | null {
  const match = FENCE.exec(line);
  const marker = match?.[1];
  if (marker === undefined || (marker[0] === "`" && (match?.[2] ?? "").includes("`"))) return null;
  return marker;
}

function closesFence(line: string, opener: string): boolean {
  const match = FENCE.exec(line);
  const marker = match?.[1];
  return marker !== undefined && marker[0] === opener[0] && marker.length >= opener.length && BLANK.test(match?.[2] ?? "");
}

function closesHtml(line: string, end: HtmlEnd): boolean {
  return end === "blank" ? BLANK.test(line) : end.test(line);
}

type QuoteLeaf =
  | { readonly kind: "paragraph" }
  | { readonly kind: "fence"; readonly marker: string }
  | { readonly kind: "html"; readonly end: HtmlEnd };

function quoteLine(line: string): { readonly depth: number; readonly body: string } {
  let depth = 0;
  let body = line;
  for (let match = QUOTE_MARKER.exec(body); match !== null; match = QUOTE_MARKER.exec(body)) {
    depth += 1;
    body = body.slice(match[0].length);
  }
  return { depth, body };
}

function quoteLeaf(line: string, previous: QuoteLeaf | null): QuoteLeaf | null {
  if (previous?.kind === "fence") return closesFence(line, previous.marker) ? null : previous;
  if (previous?.kind === "html") return closesHtml(line, previous.end) ? null : previous;

  const inParagraph = previous?.kind === "paragraph";
  const item = listItem(line, inParagraph);
  const body = item?.body ?? line;
  const continues = inParagraph && item === null;
  const fence = openingFence(body);
  if (fence !== null) return { kind: "fence", marker: fence };
  const html = htmlEnd(body, continues);
  if (html !== null) return closesHtml(body, html) ? null : { kind: "html", end: html };
  return paragraphBody(body, continues) ? { kind: "paragraph" } : null;
}

/** Called after excluding fences and HTML blocks in the container. */
function paragraphBody(body: string, continues: boolean): boolean {
  if (BLANK.test(body) || ATX.test(body) || THEMATIC_BREAK.test(body)) return false;
  return continues ? !SETEXT.test(body) : !linkReference(body) && withoutIndent(body, 4) === null;
}

// Inside a quote each continuation repeats the quote marker, but replaces
// any intervening list marker with its width in columns.
type BlockPrefix = "quote" | number;

function quotedListBody(line: string, column: number, previous: readonly BlockPrefix[]) {
  // A new child or sibling starts after the parent markers that still match.
  let { body, indent, depth } = matchPrefixes(line, column, previous);
  // Lazy prose can omit several inner markers without closing their paragraph.
  const omitted = previous[depth];
  if (omitted !== undefined && lazyContinuation(body, typeof omitted === "number")) return null;
  const prefixes = previous.slice(0, depth);
  let continues = depth > 0 && depth === previous.length;
  while (true) {
    const quote = QUOTE_MARKER.exec(body);
    if (quote !== null) {
      prefixes.push("quote");
      body = body.slice(quote[0].length);
      for (const character of quote[0]) indent = advanceColumn(indent, character);
    } else {
      if (THEMATIC_BREAK.test(body)) break;
      const item = listItem(body, continues, indent);
      if (item === null) break;
      prefixes.push(item.indent - indent);
      body = item.body;
      indent = item.indent;
    }
    continues = false;
  }
  return { body, prefixes, continues };
}

interface BlockContainer {
  readonly indent: number;
  readonly prefixes: readonly BlockPrefix[];
}

function matchPrefixes(body: string, indent: number, prefixes: readonly BlockPrefix[]) {
  let depth = 0;
  for (const prefix of prefixes) {
    if (prefix === "quote") {
      const marker = QUOTE_MARKER.exec(body)?.[0];
      if (marker === undefined) break;
      for (const character of marker) indent = advanceColumn(indent, character);
      body = body.slice(marker.length);
    } else {
      const remainder = withoutIndent(body, indent + prefix, indent);
      if (remainder === null) break;
      body = remainder;
      indent += prefix;
    }
    depth += 1;
  }
  return { body, indent, depth };
}

function blockBody(line: string, { indent, prefixes }: BlockContainer): string | null {
  const body = withoutIndent(line, indent);
  if (body === null || prefixes.length === 0) return body;
  const match = matchPrefixes(body, indent, prefixes);
  return match.depth === prefixes.length ? match.body : null;
}

function lazyContinuation(body: string, atListBoundary: boolean): boolean {
  return !QUOTE_MARKER.test(body) && !interruptsParagraph(body, atListBoundary);
}

function interruptsParagraph(line: string, atListBoundary = false): boolean {
  // At a dedent the marker can start a sibling, including an ordered item after 1.
  return BLANK.test(line) || ATX.test(line) || THEMATIC_BREAK.test(line) ||
    openingFence(line) !== null || htmlEnd(line, true) !== null || listItem(line, !atListBoundary) !== null;
}

/** Skip a closed leading YAML or TOML metadata block when its first field identifies the format. */
function frontMatterEnd(lines: readonly string[]): number {
  const opener = lines[0]?.trimEnd();
  if (opener !== "---" && opener !== "+++") return 0;
  const yaml = opener === "---";
  let foundField = false;
  for (let index = 1; index < lines.length; index += 1) {
    const line = lines[index]?.trimEnd() ?? "";
    if (line === opener || (yaml && line === "...")) return foundField ? index + 1 : 0;
    if (foundField || BLANK.test(line) || line.trimStart().startsWith("#")) continue;
    if (!(yaml ? YAML_FIELD.test(line) : TOML_FIELD.test(line.trimStart()))) return 0;
    foundField = true;
  }
  return 0;
}

/** Scan document headings, keeping the original Git line numbers. */
function headingsOf(text: string): readonly Heading[] {
  const headings: Heading[] = [];
  const stack: Heading[] = [];
  let fence: (BlockContainer & { readonly marker: string }) | null = null;
  const listIndents: number[] = [];
  let listParagraph: BlockContainer | null = null;
  let html: (BlockContainer & { readonly end: HtmlEnd }) | null = null;
  let quoted: QuoteLeaf | null = null;
  let quoteDepth = 0;
  let paragraph: { readonly line: number; readonly lines: string[] } | null = null;

  function add(level: number, title: string, line: number, end: number): void {
    while ((stack.at(-1)?.level ?? 0) >= level) stack.pop();
    const parents = stack.filter((parent) => !(parent === headings[0] && parent.level === 1));
    const path = [...parents.map((parent) => parent.title), title];
    const heading = { level, title, line, end, path };
    headings.push(heading);
    stack.push(heading);
  }

  const lines = text.replace(/^\uFEFF/, "").split("\n").map((line) => line.replace(/\r$/, ""));
  for (let index = frontMatterEnd(lines); index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const lineNo = index + 1;
    const blank = BLANK.test(line);
    if (fence !== null) {
      if (blank && fence.prefixes.length === 0) continue;
      const body = blockBody(line, fence);
      if (body !== null) {
        if (closesFence(body, fence.marker)) fence = null;
        continue;
      }
      // A fenced block in a list ends when the list item's indentation ends.
      fence = null;
    }
    if (html !== null) {
      const body = blockBody(line, html);
      if ((blank && html.prefixes.length === 0) || body !== null) {
        if (closesHtml(body ?? "", html.end)) html = null;
        continue;
      }
      html = null;
    }

    // Find the enclosing container before discarding any list levels. Lazy
    // prose still belongs to the deepest open paragraph, even at column zero.
    let depth = listIndents.length;
    let listIndent = listIndents[depth - 1] ?? 0;
    let listBody = withoutIndent(line, listIndent);
    while (!blank && listBody === null) {
      depth -= 1;
      listIndent = listIndents[depth - 1] ?? 0;
      listBody = withoutIndent(line, listIndent);
    }
    const dedented = depth < listIndents.length;
    if (listParagraph !== null && (dedented || listParagraph.prefixes.length > 0) &&
        listBody !== null && lazyContinuation(listBody, dedented)) continue;
    listIndents.length = depth;
    const previous = dedented ? null : listParagraph;
    listParagraph = null;
    const quote = listIndent === 0 ? quoteLine(line) : null;
    if (quote !== null && quote.depth > 0) {
      quoted = quoteLeaf(quote.body, quoteDepth === quote.depth ? quoted : null);
      quoteDepth = quote.depth;
      paragraph = null;
      continue;
    }
    if (quoted?.kind === "paragraph" && !interruptsParagraph(line)) continue;
    quoted = null;
    quoteDepth = 0;

    const underline = SETEXT.exec(line)?.[1];
    if (listIndent === 0 && underline !== undefined && paragraph !== null) {
      add(underline[0] === "=" ? 1 : 2, paragraph.lines.join(" "), paragraph.line, lineNo);
      paragraph = null;
      continue;
    }

    // Open every list level on this line so a fence or HTML block keeps
    // the indentation of the item that owns it until it closes or dedents.
    let body = listBody ?? "";
    let continues = previous !== null;
    while (!THEMATIC_BREAK.test(body)) {
      const item = listItem(body, paragraph !== null || continues, listIndent);
      if (item === null) break;
      listIndent = item.indent;
      listIndents.push(listIndent);
      body = item.body;
      continues = false;
      paragraph = null;
    }
    let prefixes: readonly BlockPrefix[] = [];
    if (listIndent > 0 && QUOTE_MARKER.test(body)) {
      const parents: readonly BlockPrefix[] = continues && previous !== null ? previous.prefixes : [];
      const content = quotedListBody(body, listIndent, parents);
      if (content === null) {
        listParagraph = { indent: listIndent, prefixes: parents };
        continue;
      }
      ({ body, prefixes, continues } = content);
    }
    const marker = openingFence(body);
    if (marker !== null) {
      fence = { marker, indent: listIndent, prefixes };
      paragraph = null;
      continue;
    }
    const closingHtml = htmlEnd(body, paragraph !== null || continues);
    if (closingHtml !== null) {
      if (!closesHtml(body, closingHtml)) html = { end: closingHtml, indent: listIndent, prefixes };
      paragraph = null;
      continue;
    }
    if (listIndent > 0) {
      if (paragraphBody(body, continues)) listParagraph = { indent: listIndent, prefixes };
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

    const reference = paragraph === null ? referenceLines(lines, index, line) : 0;
    if (reference > 0) index += reference - 1;
    if (blank || underline !== undefined || THEMATIC_BREAK.test(line) || reference > 0) {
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
    const onlyHunk = hunks.length === 1 ? hunks[0] : undefined;
    const missingAfterDeletion = typeof text !== "string" && text.code === "file.missing" &&
      change.previousPath === undefined && onlyHunk?.base.start === 1 &&
      onlyHunk.head.start === 0 && onlyHunk.head.count === 0;
    placements.push({
      ...file,
      hunks: typeof text === "string"
        ? locateHunks(hunks, headingsOf(text))
        : unplacedHunks(hunks, missingAfterDeletion
          ? { code: "git.hunk_file_deleted", reason: "The Markdown file was deleted in the evaluated range." }
          : text),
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

function unplacedHunks(hunks: readonly DiffHunk[], failure: Failure): readonly MarkdownHunk[] {
  return hunks.map((hunk) => ({ ...hunk, locations: [{ kind: "unplaced", ...failure }] }));
}
