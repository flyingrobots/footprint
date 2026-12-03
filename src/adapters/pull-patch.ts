import type { AddedPullLine } from "../ports/gh.ts";
import type { Failure } from "../symbols.ts";

const ESCAPES: Readonly<Record<string, number>> = {
  a: 7, b: 8, f: 12, n: 10, r: 13, t: 9, v: 11, '"': 34, "\\": 92,
};

function destination(header: string): string | null | undefined {
  if (header === "/dev/null") return null;
  let path = header.split("\t", 1)[0] ?? "";
  if (path.startsWith('"')) {
    if (!path.endsWith('"')) return undefined;
    const chunks: Uint8Array[] = [];
    const content = path.slice(1, -1);
    let previous = 0;
    for (const match of content.matchAll(/\\(?:([0-7]{3})|(.))/g)) {
      chunks.push(Buffer.from(content.slice(previous, match.index), "utf8"));
      const octal = match[1];
      const escape = match[2];
      const byte = octal !== undefined ? Number.parseInt(octal, 8) : escape === undefined ? undefined : ESCAPES[escape];
      if (byte === undefined || byte > 255) return undefined;
      chunks.push(Uint8Array.of(byte));
      previous = match.index + match[0].length;
    }
    chunks.push(Buffer.from(content.slice(previous), "utf8"));
    try {
      path = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
    } catch {
      return undefined;
    }
  }
  return path.startsWith("b/") && path.length > 2 && !path.includes("\0") && !path.includes("\uFFFD")
    ? path.slice(2) : undefined;
}

const UNREADABLE: Failure = { code: "gh.pull_patch_unreadable", reason: "GitHub did not return a complete, readable unified patch." };
const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: |$)/;

export function addedPatchLines(patch: string): readonly AddedPullLine[] | Failure {
  const output: AddedPullLine[] = [];
  let file: string | null | undefined;
  let gitHeader = false;
  let oldRemaining = 0;
  let headRemaining = 0;
  let headLine = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("\\ No newline at end of file")) continue;
    if (oldRemaining > 0 || headRemaining > 0) {
      if (line.startsWith("+") && headRemaining > 0 && typeof file === "string") {
        output.push({ file, line: headLine, text: line.slice(1) });
        headRemaining -= 1;
        headLine += 1;
      } else if (line.startsWith("-") && oldRemaining > 0) {
        oldRemaining -= 1;
      } else if (line.startsWith(" ") && oldRemaining > 0 && headRemaining > 0) {
        oldRemaining -= 1;
        headRemaining -= 1;
        headLine += 1;
      } else {
        return UNREADABLE;
      }
      continue;
    }
    if (line.startsWith("diff --git ")) {
      gitHeader = true;
      file = undefined;
    } else if (gitHeader && line.startsWith("+++ ")) {
      file = destination(line.slice(4));
      if (file === undefined) return UNREADABLE;
    } else if (line.startsWith("@@")) {
      const hunk = HUNK.exec(line);
      if (file === undefined || hunk === null) return UNREADABLE;
      const oldLine = Number(hunk[1]);
      oldRemaining = Number(hunk[2] ?? 1);
      headLine = Number(hunk[3]);
      headRemaining = Number(hunk[4] ?? 1);
      if (![oldLine, oldRemaining, headLine, headRemaining, oldLine + oldRemaining, headLine + headRemaining].every(Number.isSafeInteger) ||
        (oldRemaining > 0 && oldLine < 1) || (headRemaining > 0 && headLine < 1)) return UNREADABLE;
    } else if ((!gitHeader && line.trim() !== "") || (file !== undefined && /^[+ -]/.test(line))) {
      return UNREADABLE;
    }
  }
  return oldRemaining === 0 && headRemaining === 0 ? output : UNREADABLE;
}
