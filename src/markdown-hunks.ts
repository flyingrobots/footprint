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
const QUOTE_MARKER = /^ {0,3}>/;
const BLANK = /^[ \t]*$/;
const YAML_FIELD = /^[\w"'-][^:]*:(?:[ \t]|$)/;
const TOML_KEY_SEGMENT = /(?:[A-Za-z0-9_-]+|"(?:\\[^\r\n]|[^"\\\r\n])*"|'[^'\r\n]*')/;
const TOML_KEY = String.raw`${TOML_KEY_SEGMENT.source}(?:[ \t]*\.[ \t]*${TOML_KEY_SEGMENT.source})*`;
const TOML_FIELD = new RegExp(String.raw`^(?:${TOML_KEY}[ \t]*=[ \t]*[^# \t]|\[[ \t]*${TOML_KEY}[ \t]*\][ \t]*(?:#.*)?$|\[\[[ \t]*${TOML_KEY}[ \t]*\]\][ \t]*(?:#.*)?$)`);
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

/** Only leading whitespace uses tab stops. Preserve the rest of the line. */
function expandIndent(body: string, column: number): string {
  const whitespace = /^[ \t]+/.exec(body)?.[0];
  if (!whitespace?.includes("\t")) return body;
  let end = column;
  for (const character of whitespace) end = advanceColumn(end, character);
  return " ".repeat(end - column) + body.slice(whitespace.length);
}

function quotePrefix(line: string, column: number) {
  const marker = QUOTE_MARKER.exec(line)?.[0];
  if (marker === undefined) return null;
  const indent = column + marker.length;
  // The optional space after > consumes just one column, even inside a tab.
  const body = expandIndent(line.slice(marker.length), indent);
  return body.startsWith(" ") ? { body: body.slice(1), indent: indent + 1 } : { body, indent };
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

function emptyListMarker(line: string): boolean {
  const marker = LIST_MARKER.exec(line);
  return marker !== null && BLANK.test(line.slice(marker[0].length));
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

function validDestination(destination: string): boolean {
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

/** Match consecutive definitions only at the current line. Labels and titles can span lines. */
function referencePrefix(text: string, mode: "prefix" | "exact" = "prefix"): number {
  const definition = / {0,3}\[(?:\\[^\r\n]|[^\[\]\\\r])+\]:[ \t]*(?:\n[ \t]*)?(<(?:\\[^\r\n]|[^<>\\\r\n])*>|(?!<)[^\u0000-\u0020\u007f]+)(?:(?:[ \t]+|[ \t]*\n[ \t]*)(?:"(?:\\.|[^"\\\r])*"|'(?:\\.|[^'\\\r])*'|\((?:\\.|[^()\\\r])*\)))?[ \t]*(?=\n|$)/y;
  let count = 0;
  while (definition.lastIndex < text.length) {
    const match = definition.exec(text);
    if (!match || match[1] === undefined || !validDestination(match[1])) break;
    // Container lookahead must end at the first definition, even if another follows.
    if (mode === "exact" && match[0].length !== text.length) return 0;
    count += match[0].split("\n").length;
    definition.lastIndex += 1; // Step over the line ending after the definition.
  }
  return count;
}

function linkReference(body: string): boolean {
  return referencePrefix(body, "exact") > 0;
}

/** Collect the candidate paragraph once, even for a long run of definitions. */
function referenceLines(lines: readonly string[], index: number, line: string): number {
  if (!/^ {0,3}\[/.test(line)) return 0;
  let count = 1;
  while (index + count < lines.length) {
    const next = lines[index + count];
    if (next === undefined || SETEXT.test(next) || QUOTE_MARKER.test(next) || interruptsParagraph(next)) break;
    count += 1;
  }
  return referencePrefix(lines.slice(index, index + count).join("\n"));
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

// References can accept lazy prose but supply no Setext title themselves.
interface ContainerParagraph {
  readonly inList: boolean;
  readonly referenceOnly: boolean;
}

/** Called after excluding fences and HTML blocks in the container. */
function paragraphBody(body: string, continues: boolean, inList: boolean, afterReference: boolean): ContainerParagraph | null {
  if (BLANK.test(body) || ATX.test(body) || THEMATIC_BREAK.test(body)) return null;
  if (continues && SETEXT.test(body)) return null;
  // A reference has no Setext title, but indentation alone cannot break its paragraph.
  if (!continues && !afterReference && withoutIndent(body, 4) !== null) return null;
  return { inList, referenceOnly: false };
}

// Each list item contributes its width in columns. Nested quotes contribute
// an explicit marker that can appear between any two list levels.
type BlockPrefix = "quote" | number;

// A blank line can stay in a list without repeating its indentation, except
// immediately after an empty marker. Quote markers are always explicit here.
function matchPrefixes(line: string, prefixes: readonly BlockPrefix[], emptyItem: boolean) {
  let body = expandIndent(line, 0);
  let indent = 0;
  let depth = 0;
  for (const prefix of prefixes) {
    if (prefix === "quote") {
      const quote = quotePrefix(body, indent);
      if (quote === null) break;
      ({ body, indent } = quote);
    } else {
      if (emptyItem && depth === prefixes.length - 1 && BLANK.test(body)) break;
      const remainder = withoutIndent(body, indent + prefix, indent);
      if (remainder === null && !BLANK.test(body)) break;
      body = remainder ?? "";
      indent += prefix;
    }
    depth += 1;
  }
  return { body, indent, depth };
}

/**
 * Strip container markers from the label, possible destination and possible
 * title. A line can omit markers only when it is a lazy continuation.
 */
function containerReferenceLines(
  lines: readonly string[], index: number, body: string, prefixes: readonly BlockPrefix[],
  continued: boolean,
): number {
  // Indentation inside an existing reference paragraph cannot start a code block.
  if (continued) body = body.replace(/^[ \t]+/, "");
  if (!/^ {0,3}\[/.test(body)) return 0;
  const bodies = [body];
  while (bodies.length < 3) {
    const next = lines[index + bodies.length];
    if (next === undefined) break;
    const match = matchPrefixes(next, prefixes, false);
    // An underline needs matching containers. On a lazy line, === can be a URL.
    const lazy = match.depth < prefixes.length;
    if ((!lazy && SETEXT.test(match.body)) || QUOTE_MARKER.test(match.body) ||
        interruptsParagraph(match.body, lazy)) break;
    bodies.push(match.body);
  }
  for (let count = bodies.length; count > 0; count -= 1) {
    if (linkReference(bodies.slice(0, count).join("\n"))) return count;
  }
  return 0;
}

// A break can only occupy a suffix made of one marker and whitespace.
// Bound it once so "- - ... - Item" never rescans every remaining marker.
function possibleBreakLength(line: string): number {
  let marker: string | undefined;
  let end = line.length;
  while (end > 0) {
    const char = line[end - 1];
    if (char !== " " && char !== "\t") {
      if (char !== "-" && char !== "*" && char !== "_") break;
      marker ??= char;
      if (char !== marker) break;
    }
    end -= 1;
  }
  // Expanding a tab after a container may leave up to three leading spaces.
  return line.length - end + 3;
}

/** Open children at the column reached by the surviving parent containers. */
function openContainers(body: string, indent: number, prefixes: BlockPrefix[], continues: boolean) {
  const start = prefixes.length;
  const breakLength = possibleBreakLength(body);
  while (body.length > breakLength || !THEMATIC_BREAK.test(body)) {
    const quote = quotePrefix(body, indent);
    if (quote !== null) {
      prefixes.push("quote");
      ({ body, indent } = quote);
    } else {
      const item = listItem(body, continues, indent);
      if (item === null) break;
      prefixes.push(item.indent - indent);
      body = item.body;
      indent = item.indent;
    }
    continues = false;
  }
  const emptyItem = prefixes.length > start && typeof prefixes.at(-1) === "number" && BLANK.test(body);
  return { body, continues, emptyItem };
}

function interruptsParagraph(line: string, atListBoundary = false): boolean {
  // Leaving a container allows a new list, including an ordered item after 1.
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
  const prefixes: BlockPrefix[] = [];
  let emptyItem = false;
  let containerParagraph: ContainerParagraph | null = null;
  let fence: string | null = null;
  let html: HtmlEnd | null = null;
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
    // A list can stay open after its paragraph ends or a contained block closes.
    // Only discard unmatched containers after checking for lazy prose.
    const match = matchPrefixes(line, prefixes, emptyItem);
    const leftContainer = match.depth < prefixes.length;
    if (leftContainer) {
      // Inside a surviving parent a new item can start at any number.
      // An empty item can also leave a quote, even after prose. Keep nonempty
      // ordered items after 1 eligible for lazy continuation of quoted prose.
      const listBoundary = match.depth > 0 || containerParagraph?.inList === true ||
        containerParagraph?.referenceOnly === true || emptyListMarker(match.body);
      if (containerParagraph !== null && !QUOTE_MARKER.test(match.body) &&
          !interruptsParagraph(match.body, listBoundary)) {
        if (containerParagraph.referenceOnly) {
          const reference = containerReferenceLines(lines, index, match.body, prefixes, true);
          if (reference > 0) index += reference - 1;
          else containerParagraph = { inList: containerParagraph.inList, referenceOnly: false };
        }
        continue;
      }
      prefixes.length = match.depth;
      containerParagraph = null;
      fence = null;
      html = null;
    }
    emptyItem = false;
    if (fence !== null) {
      if (closesFence(match.body, fence)) fence = null;
      continue;
    }
    if (html !== null) {
      if (closesHtml(match.body, html)) html = null;
      continue;
    }

    const underline = SETEXT.exec(line)?.[1];
    if (prefixes.length === 0 && underline !== undefined && paragraph !== null) {
      add(underline[0] === "=" ? 1 : 2, paragraph.lines.join(" "), paragraph.line, lineNo);
      paragraph = null;
      continue;
    }

    // A reference paragraph restricts list and HTML interruptions, but
    // supplies no Setext text and can still accept another definition.
    const inParagraph = paragraph !== null || containerParagraph !== null;
    const content = openContainers(match.body, match.indent, prefixes, inParagraph);
    const { body, continues } = content;
    const continuedReference = continues && containerParagraph?.referenceOnly === true;
    emptyItem = content.emptyItem;
    containerParagraph = null;
    const marker = openingFence(body);
    if (marker !== null) {
      fence = marker;
      paragraph = null;
      continue;
    }
    const closingHtml = htmlEnd(body, continues);
    if (closingHtml !== null) {
      if (!closesHtml(body, closingHtml)) html = closingHtml;
      paragraph = null;
      continue;
    }
    if (prefixes.length > 0) {
      const inList = prefixes.some((prefix) => typeof prefix === "number");
      const continuesProse = continues && !continuedReference;
      const reference = continuesProse ? 0 : containerReferenceLines(lines, index, body, prefixes, continuedReference);
      if (reference > 0) {
        index += reference - 1;
        containerParagraph = { inList, referenceOnly: true };
      } else {
        containerParagraph = paragraphBody(body, continuesProse, inList, continuedReference);
      }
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
