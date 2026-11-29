// Files footprint reads that are not git objects: the landing documents, the impact file, the
// report, and the working tree's tracked files for the call-site scan. The adapter
// (flyingrobots/footprint#108) owns the paths and the reads.
import type { Failure } from "../symbols.ts";

export interface FilesPort {
  /** A file's text, or null when there is no such file. */
  readText(path: string): Promise<string | null | Failure>;
  /**
   * A file's bytes, or null when there is no such file. The call-site scan reads bytes, because
   * it skips a file holding a NUL in its first bytes exactly as `grep -I` does, before decoding.
   */
  readBytes(path: string): Promise<Uint8Array | null | Failure>;
}
