// What a merge says, as footprint's domain values (flyingrobots/footprint#80, ADR 0001). Pure
// types: the merges port (src/ports/merges.ts) speaks them, and the adapter produces them.

/** What one merge says. `unavailable` always carries why, so an absent answer never reads as clean. */
export type MergeResult =
  | { readonly result: "clean" }
  | { readonly result: "conflicted"; readonly paths: readonly string[] }
  | { readonly result: "unavailable"; readonly code: MergeUnavailableCode; readonly reason: string };

export type MergeUnavailableCode =
  | "merge.not_run"
  | "merge.budget_spent"
  | "git.merge_tree_unsupported"
  | "git.merge_tree_failed"
  | "git.timeout"
  | "git.head_missing"
  | "git.fetch_failed"
  | "git.head_moved"
  | "merge.scratch_failed"
  | "git.shallow_clone"
  | "git.partial_clone";

/** One side of a merge: the commit, and the pull request whose head it is, when it is one. */
export interface Side {
  readonly commit: string;
  readonly pr?: number;
}

/** How the merges were bounded this run. */
export interface MergeCounts {
  readonly mergesRun: number;
  readonly mergeBudget: number;
  readonly mergeTimeoutMs: number;
}

/** How the fetches were bounded this run; `fetch` is false under --no-fetch. */
export interface FetchCounts {
  readonly fetch: boolean;
  readonly fetched: number;
  readonly fetchBudget: number;
  readonly fetchTimeoutMs: number;
}

/** Both, as the overlap result carries them, so the bound is checkable. */
export type MergeAnalysis = MergeCounts & FetchCounts;

export type MergeFailure = Exclude<MergeResult, { readonly result: "clean" }>;
export type MergeTreeResult = MergeFailure | { readonly result: "clean"; readonly tree: string };

export const mergeUnavailable = (code: MergeUnavailableCode, reason: string): Extract<MergeResult, { result: "unavailable" }> =>
  ({ result: "unavailable", code, reason });

export function notRun(reason = "the merge was not attempted"): MergeResult {
  return { result: "unavailable", code: "merge.not_run", reason };
}

/**
 * Where to fetch a pull request head from: the clone's remote whose URL names `nameWithOwner`, the
 * repository gh lists pull requests from, so the clone's own transport and credentials apply; else
 * that repository's own URL. Matching is case-insensitive, on the last two path segments.
 */
export function fetchSourceFor(remotes: readonly { readonly name: string; readonly url: string }[], nameWithOwner: string, url: string): string {
  const want = nameWithOwner.toLowerCase();
  const names = (u: string) => u.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).slice(-2).join("/").toLowerCase();
  // The host too, when both name one: a same-named mirror elsewhere is a different repository.
  const host = (u: string) => (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(u) ?? /^(?:[^@/]*@)?([^/:]+):/.exec(u))?.[1]?.toLowerCase();
  const wantHost = host(url);
  return remotes.find((r) => names(r.url) === want && (wantHost === undefined || host(r.url) === undefined || host(r.url) === wantHost))?.url ?? url;
}

/**
 * The merge side for a pull request gh listed, or why there is none: no head commit, or a head that
 * changed between gh's two listings, whose first commit may not be what the pull request now is.
 */
export function pullSide(p: { readonly number: number; readonly headCommit?: string; readonly headMoved?: boolean }): Side | MergeFailure {
  if (p.headCommit === undefined) return mergeUnavailable("git.head_missing", `gh did not report the head commit of #${p.number}`);
  if (p.headMoved === true) return mergeUnavailable("git.head_moved", `the head commit of #${p.number} changed, or could not be read again, while gh listed the pull requests, so it is not merged at a head the listing may not describe`);
  return { commit: p.headCommit, pr: p.number };
}
