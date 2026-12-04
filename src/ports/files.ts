// File content over the working tree or a fixed revision. The caller chooses the adapter for
// documents, impact input, reports, call-site scanning, or Markdown hunk placement.
import type { Failure } from "../symbols.ts";

/**
 * Why a file could not be read: `file.missing` when there is no such file, `file.unreadable` for
 * anything else. `reason` is the system's own message, so a caller can say exactly what happened.
 */
export interface FileFailure extends Failure {
  readonly code: "file.missing" | "file.unreadable";
}

export interface FilesPort {
  readText(path: string): Promise<string | FileFailure>;
  readBytes(path: string): Promise<Uint8Array | FileFailure>;
  /** Read chunks on demand. Ending iteration early closes the file. */
  streamBytes(path: string): AsyncIterable<Uint8Array | FileFailure>;
}
