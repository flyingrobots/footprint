import { matchLines, type CallSite } from "./callsites.ts";
import type { Exports } from "./exports.ts";
import { surfaceSymbols } from "./exports.ts";
import type { CommitId, GitIdentityPort, TargetIdentifierGitPort } from "./ports/index.ts";
import type { PinnedHead } from "./pulls.ts";
import type { Failure } from "./symbols.ts";

interface TargetSymbol {
  readonly symbol: string;
  readonly matches: readonly CallSite[];
}

export interface TargetIdentifierMatches {
  readonly targetCommit: CommitId;
  readonly repository: string | null;
  readonly status: "available" | "partial" | "unavailable";
  readonly symbols: readonly TargetSymbol[];
  readonly skippedFiles: number;
  readonly reason?: Failure;
}

const MAX_TARGET_FILES = 64;
const MAX_TARGET_BYTES = 1024 * 1024;
const MAX_TARGET_SYMBOLS = 128;
const MAX_PATTERN_LENGTH = 256;
const MAX_TARGET_MATCHES = 2_000;

async function targetRepository(git: GitIdentityPort, target: PinnedHead): Promise<string | null> {
  const ref = target.symbolic;
  if (ref === null || ref.kind === "other") return null;
  let trackingRef = ref.ref;
  if (ref.kind === "local") {
    const configured = await git.branchTracking(ref.branch);
    if (configured.kind !== "configured" || configured.upstreamBranch === undefined) return null;
    trackingRef = "refs/remotes/" + configured.remote + "/" + configured.upstreamBranch;
    if (await git.resolve(trackingRef) !== target.commit) return null;
  }
  const tracking = await git.trackingBranch(trackingRef);
  if (tracking.kind !== "mapped") return null;
  const remote = (await git.remotes()).find(({ name }) => name === tracking.remote)?.url ?? "";
  const github = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([A-Za-z0-9][A-Za-z0-9-]*)\/([\w.-]+)\/?$/.exec(remote);
  if (github?.[1] === undefined || github[2] === undefined) return null;
  const repository = github[2].replace(/\.git$/, "");
  return repository === "" || repository === "." || repository === ".." ? null : github[1] + "/" + repository;
}

export async function readTargetIdentifiers(
  scan: TargetIdentifierGitPort, git: GitIdentityPort, target: PinnedHead & { readonly commit: CommitId }, exports: Exports,
): Promise<TargetIdentifierMatches> {
  const targetCommit = target.commit;
  const repository = await targetRepository(git, target);
  const initial = { targetCommit, repository, symbols: [], skippedFiles: 0 };
  if (!exports.available) {
    return { ...initial, status: "unavailable", reason: { code: exports.reason.code, reason: exports.reason.detail } };
  }
  const wanted = [...new Set(surfaceSymbols(exports.surface).map(({ symbol }) => symbol))].filter((symbol) => symbol !== "");
  if (wanted.length === 0) return { ...initial, status: "available" };
  if (wanted.length > MAX_TARGET_SYMBOLS || wanted.some((name) => name.length > MAX_PATTERN_LENGTH || /[\0\n]/.test(name))) {
    return { ...initial, status: "unavailable", reason: { code: "git.target_identifiers_pattern_budget", reason: "The selected names exceed the target scan's pattern limits." } };
  }
  const paths = await scan.targetCandidatePaths(targetCommit, wanted);
  if ("code" in paths) return { ...initial, status: "unavailable", reason: paths };

  const matches = new Map<string, CallSite[]>();
  for (const symbol of wanted) matches.set(symbol, []);
  const candidates = [...paths].sort().slice(0, MAX_TARGET_FILES);
  let skippedFiles = paths.length - candidates.length;
  let remaining = MAX_TARGET_MATCHES;
  let matchBudgetSpent = false;
  for (const [index, path] of candidates.entries()) {
    if (remaining === 0) {
      skippedFiles += candidates.length - index;
      matchBudgetSpent = true;
      break;
    }
    const text = await scan.readTargetText(targetCommit, path, MAX_TARGET_BYTES);
    if (typeof text !== "string") {
      if ("code" in text) skippedFiles += 1;
      continue;
    }
    for (const [symbol, lines] of matchLines(text, wanted)) {
      const sites = matches.get(symbol);
      const kept = lines.slice(0, remaining);
      for (const line of kept) sites?.push({ file: path, line });
      remaining -= kept.length;
      if (kept.length < lines.length) {
        skippedFiles += candidates.length - index;
        matchBudgetSpent = true;
        break;
      }
    }
    if (matchBudgetSpent) break;
  }
  const symbols = Array.from(matches, ([symbol, found]) => ({ symbol, matches: found }));
  if (skippedFiles === 0) return { ...initial, status: "available", symbols };
  if (matchBudgetSpent) {
    return { ...initial, status: "partial", symbols, skippedFiles, reason: {
      code: "git.target_identifiers_match_budget", reason: "The target scan stopped at its " + MAX_TARGET_MATCHES + "-match limit.",
    } };
  }
  return { ...initial, status: "partial", symbols, skippedFiles, reason: {
    code: "git.target_identifiers_partial", reason: "Some target candidate files exceeded the scan limits or could not be read.",
  } };
}
