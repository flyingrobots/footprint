import { codeSpan } from "./cell.ts";
import { clamp, shrinkToFit } from "./bound.ts";
import type { DiffHunk } from "./hunks.ts";
import type { FileChange } from "./footprint.ts";
import type { CommitId, HunkGitPort } from "./ports/git.ts";
import type { CredentialDetector } from "./ports/credentials.ts";
import type { Failure } from "./symbols.ts";

const READ_LIMIT = 2 * 1024 * 1024;
export const CREDENTIAL_BUDGET = 4096;
export interface CredentialFinding {
  readonly path: string | null;
  readonly line: number;
  readonly detector: string;
}
export interface CredentialEvidence {
  readonly base: CommitId | null;
  readonly head: CommitId | null;
  readonly findings: readonly CredentialFinding[];
  readonly scannedLines: number;
  readonly binaryFiles: number;
  readonly unavailable: readonly {
    readonly path: string | null;
    readonly reason: "ambiguous_path" | "unpinned_range" | "unavailable_hunks" | "unavailable_text" | "incomplete_hunks" | "oversized_text";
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
  git: HunkGitPort, range: { readonly base: CommitId; readonly head: CommitId } | Failure, changes: readonly FileChange[],
  ambiguousPaths: ReadonlySet<string>, detector: CredentialDetector,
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

    const path = detector.inPath(change.path) ? null : change.path;
    if (ambiguousPaths.has(change.path) || (change.previousPath !== undefined && ambiguousPaths.has(change.previousPath))) {
      unavailable.push({ path, reason: "ambiguous_path" });
      continue;
    }
    if ("code" in range) {
      unavailable.push({ path, reason: "unpinned_range" });
      continue;
    }
    const text = await git.readFile(range.head, change.path, READ_LIMIT);
    if (typeof text !== "string") {
      unavailable.push({ path, reason: text?.code === "git.hunk_content_too_large" ? "oversized_text" : "unavailable_text" });
      continue;
    }
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      unavailable.push({ path, reason: "unavailable_hunks" });
      continue;
    }
    const added = addedHeadLines(text, hunks, change.added);
    if (added === null) {
      unavailable.push({ path, reason: "incomplete_hunks" });
      continue;
    }
    scannedLines += added.length;
    for (const { line, text } of added) {
      for (const name of detector.onAddedLine(text)) findings.push({ path, line, detector: name });
    }
  }
  return { base: "code" in range ? null : range.base, head: "code" in range ? null : range.head, findings, scannedLines, binaryFiles, unavailable };
}

export function renderCredentialEvidence(evidence: CredentialEvidence, budget = CREDENTIAL_BUDGET): string {
  const { findings, scannedLines, binaryFiles, unavailable } = evidence;
  if (findings.length === 0 && unavailable.length === 0 && binaryFiles === 0) return "";
  const scope = scannedLines === 0
    ? "No added text lines were measured."
    : findings.length === 0
      ? `No supported detector matched in ${scannedLines} scanned added text ${scannedLines === 1 ? "line" : "lines"}.`
      : `Measured ${scannedLines} added text ${scannedLines === 1 ? "line" : "lines"}.`;
  const build = ({ rows }: { rows: number }) => {
    const shown = findings.slice(0, rows).map(({ path, line, detector }) =>
      `- ${path === null ? `Path withheld, line ${line}` : codeSpan(`${path}:${line}`)} · ${codeSpan(detector)}. The value is not shown here.`).join("\n");
    const omitted = findings.length - Math.min(rows, findings.length);
    const text = [
      "## Credential evidence", scope, shown,
      omitted === 0 ? "" : `${omitted} more ${omitted === 1 ? "finding" : "findings"} in the credential evidence result line.`,
      binaryFiles === 0 ? "" : `Skipped ${binaryFiles} binary ${binaryFiles === 1 ? "file" : "files"}.`,
      unavailable.length === 0 ? "" : `Added-line evidence was unavailable for ${unavailable.length} ${unavailable.length === 1 ? "path" : "paths"}.`,
    ].filter(Boolean).join("\n\n");
    return { text, sizes: { rows: shown.length } };
  };
  return clamp(shrinkToFit({ rows: 40 }, build, budget).text, budget, "the credential evidence section", true);
}
