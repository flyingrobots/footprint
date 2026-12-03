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

export async function measureCredentialEvidence(
  _git: HunkGitPort, _base: CommitId, _head: CommitId, _changes: readonly FileChange[],
  _ambiguousPaths: ReadonlySet<string>, _detect: DetectCredential,
): Promise<CredentialEvidence> {
  return { findings: [], scannedLines: 0, binaryFiles: 0, unavailable: [] };
}

export function renderCredentialEvidence(_evidence: CredentialEvidence): string {
  return "";
}
