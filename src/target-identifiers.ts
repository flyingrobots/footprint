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
  let skippedFiles = Math.max(0, paths.length - MAX_TARGET_FILES);
  for (const path of [...paths].sort().slice(0, MAX_TARGET_FILES)) {
    const text = await scan.readFile(targetCommit, path, MAX_TARGET_BYTES);
    if (typeof text !== "string") {
      skippedFiles += 1;
      continue;
    }
    for (const [symbol, lines] of matchLines(text, wanted)) {
      const sites = matches.get(symbol);
      for (const line of lines) sites?.push({ file: path, line });
    }
  }
  const symbols = Array.from(matches, ([symbol, found]) => ({ symbol, matches: found }));
  if (skippedFiles === 0) return { ...initial, status: "available", symbols };
  return { ...initial, status: "partial", symbols, skippedFiles, reason: {
    code: "git.target_identifiers_partial", reason: "Some target candidate files exceeded the scan limits or could not be read.",
  } };
}
