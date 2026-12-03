import type { FileChange } from "./footprint.ts";

type WhitespacePath = { readonly path: string } & (
  | { readonly status: "measured"; readonly added: number; readonly removed: number }
  | { readonly status: "not_applicable" }
  | { readonly status: "unavailable"; readonly reason: "increased_count" | "identity_changed" | "numstat_failed" }
);

export interface WhitespaceEvidence {
  readonly status: "available" | "partial" | "unavailable";
  readonly added: number;
  readonly removed: number;
  readonly files: readonly WhitespacePath[];
  readonly reason?: string;
}

export function compareWhitespace(
  original: readonly FileChange[], normalized: readonly FileChange[] | null,
  ambiguous: ReadonlySet<string> = new Set(), reason?: string,
): WhitespaceEvidence {
  const byPath = new Map(normalized?.map((change) => [change.path, change]));
  const oldPaths = new Set(normalized?.flatMap(({ previousPath }) => previousPath === undefined ? [] : [previousPath]));
  const files = original.map((file): WhitespacePath => {
    const { path } = file;
    if (file.binary) return { path, status: "not_applicable" };
    if (normalized === null) return { path, status: "unavailable", reason: "numstat_failed" };
    const other = byPath.get(path);
    if (ambiguous.has(path) || other?.binary === true ||
      (other === undefined ? file.previousPath !== undefined || oldPaths.has(path) : file.previousPath !== other.previousPath)) {
      return { path, status: "unavailable", reason: "identity_changed" };
    }
    const added = file.added - (other?.added ?? 0);
    const removed = file.removed - (other?.removed ?? 0);
    if (!Number.isSafeInteger(added) || !Number.isSafeInteger(removed) || added < 0 || removed < 0) {
      return { path, status: "unavailable", reason: "increased_count" };
    }
    return { path, status: "measured", added, removed };
  });
  let added = 0;
  let removed = 0;
  let measured = 0;
  let unavailable = 0;
  for (const file of files) {
    if (file.status === "unavailable") unavailable += 1;
    if (file.status !== "measured") continue;
    measured += 1;
    added += file.added;
    removed += file.removed;
  }
  const status = normalized === null || (unavailable > 0 && measured === 0) ? "unavailable" :
    unavailable > 0 ? "partial" : "available";
  return { status, added, removed, files, ...(reason === undefined ? {} : { reason }) };
}
