import type { FileChange } from "./footprint.ts";

export function compareWhitespace(_original: readonly FileChange[], _normalized: readonly FileChange[]) {
  return { status: "available", added: 0, removed: 0, files: [] };
}
