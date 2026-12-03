import { codeSpan } from "./cell.ts";
import type { DiffHunk } from "./hunks.ts";
import type { FileChange } from "./footprint.ts";
import type { CommitId, HunkGitPort } from "./ports/git.ts";

export type DetectCredential = (text: string) => string | null;
export interface CredentialFinding {
  readonly path: string | null;
  readonly line: number;
  readonly detector: string;
}
export interface CredentialEvidence {
  readonly findings: readonly CredentialFinding[];
  readonly scannedLines: number;
  readonly binaryFiles: number;
  readonly unavailable: readonly {
    readonly path: string | null;
    readonly reason: "ambiguous_path" | "unavailable_hunks" | "unavailable_text" | "incomplete_hunks";
  }[];
}

type UnavailableReason = CredentialEvidence["unavailable"][number]["reason"];

function addedHeadLines(
  text: string,
  hunks: readonly DiffHunk[],
  expected: number,
): readonly { line: number; text: string }[] | null {
  const lines = text.split(/\r?\n/);
  if (lines.at(-1) === "") lines.pop();

  const added: { line: number; text: string }[] = [];
  let previousEnd = 0;
  for (const { head } of hunks) {
    if (head.count === 0) continue;
    const end = head.start + head.count - 1;
    if (head.start <= previousEnd || end > lines.length) return null;
    for (let line = head.start; line <= end; line++) {
      const value = lines[line - 1];
      if (value === undefined) return null;
      added.push({ line, text: value });
    }
    previousEnd = end;
  }
  return added.length === expected ? added : null;
}

export async function measureCredentialEvidence(
  git: HunkGitPort, base: CommitId, head: CommitId, changes: readonly FileChange[],
  ambiguousPaths: ReadonlySet<string>, detect: DetectCredential,
): Promise<CredentialEvidence> {
  const findings: CredentialFinding[] = [];
  const unavailable: { path: string | null; reason: UnavailableReason }[] = [];
  let scannedLines = 0;
  let binaryFiles = 0;
  for (const change of changes) {
    if (change.binary) {
      binaryFiles++;
      continue;
    }
    if (change.added === 0) continue;

    const path = detect(change.path) === null ? change.path : null;
    if (ambiguousPaths.has(change.path) || (change.previousPath !== undefined && ambiguousPaths.has(change.previousPath))) {
      unavailable.push({ path, reason: "ambiguous_path" });
      continue;
    }
    const hunks = await git.diffHunks(base, head, change);
    if ("code" in hunks) {
      unavailable.push({ path, reason: "unavailable_hunks" });
      continue;
    }
    const text = await git.readFile(head, change.path);
    if (typeof text !== "string") {
      unavailable.push({ path, reason: "unavailable_text" });
      continue;
    }
    const added = addedHeadLines(text, hunks, change.added);
    if (added === null) {
      unavailable.push({ path, reason: "incomplete_hunks" });
      continue;
    }
    scannedLines += added.length;
    for (const { line, text } of added) {
      const detector = detect(text);
      if (detector !== null) findings.push({ path, line, detector });
    }
  }
  return { findings, scannedLines, binaryFiles, unavailable };
}

export function renderCredentialEvidence(evidence: CredentialEvidence): string {
  const { findings, scannedLines, binaryFiles, unavailable } = evidence;
  const scope = scannedLines === 0
    ? "No added text lines were measured."
    : findings.length === 0
      ? `No supported detector matched in ${scannedLines} scanned added text ${scannedLines === 1 ? "line" : "lines"}.`
      : `Measured ${scannedLines} added text ${scannedLines === 1 ? "line" : "lines"}.`;
  return [
    "### Possible credential evidence",
    scope,
    ...(findings.length === 0 ? [] : [findings.map(({ path, line, detector }) =>
      `- ${path === null ? `Path withheld, line ${line}` : codeSpan(`${path}:${line}`)} · ${codeSpan(detector)}. The value is withheld.`).join("\n")]),
    ...(binaryFiles === 0 ? [] : [`Skipped ${binaryFiles} binary ${binaryFiles === 1 ? "file" : "files"}.`]),
    ...(unavailable.length === 0 ? [] : [`Added-line evidence was unavailable for ${unavailable.length} ${unavailable.length === 1 ? "path" : "paths"}.`]),
  ].join("\n\n");
}
