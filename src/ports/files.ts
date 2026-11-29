// Files footprint reads that are not git objects: the landing documents, the impact file, the
// report, and the working tree's tracked files for the call-site scan. The adapter
// (flyingrobots/footprint#108) owns the paths and the reads.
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
  /**
   * A file's bytes. The call-site scan reads bytes, because it skips a file holding a NUL in its
   * first bytes exactly as `grep -I` does, before decoding.
   */
  readBytes(path: string): Promise<Uint8Array | FileFailure>;
}
