// Files footprint reads that are not git objects: the landing documents, the impact file and the
// report. The adapter (flyingrobots/footprint#108) owns the paths and the reads.
import type { Failure } from "../symbols.ts";

export interface FilesPort {
  /** A file's text, or null when there is no such file. */
  readText(path: string): Promise<string | null | Failure>;
}
