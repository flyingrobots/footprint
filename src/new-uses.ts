import { matchLines } from "./callsites.ts";
import { rangeMatches, type PullRequest, type RangeHead } from "./overlap.ts";
import type { Pulls } from "./pulls.ts";
import type { AddedPullLine, GhPort } from "./ports/gh.ts";
import type { Failure } from "./symbols.ts";

interface NameHit {
  readonly number: number;
  readonly file: string;
  readonly line: number;
  readonly symbol: string;
}

export interface NewUses {
  readonly requestLimit: number;
  readonly requestsAttempted: number;
  readonly listingTruncated: boolean;
  readonly waveSubject: number | null;
  readonly possibleSubjects: readonly number[];
  readonly maxPatchBytes: number;
  readonly scanned: readonly number[];
  readonly hits: readonly NameHit[];
  readonly unavailable: readonly ({ readonly number: number } & Failure)[];
}

const MAX_PATCH_REQUESTS = 8;
const MAX_PATCH_BYTES = 256 * 1024;
const MAX_NAMES = 96;
const MAX_HITS = 1024;

export async function readNewUses(
  gh: Pick<GhPort, "addedLines" | "openPullRequests">,
  pulls: Pulls, subject: RangeHead,
  names: readonly string[], requestLimit: number = MAX_PATCH_REQUESTS,
): Promise<NewUses | undefined> {
  if (names.length === 0) return undefined;
  const { pullRequests, branchSnapshot, limit } = pulls;
  const firstMatches = rangeMatches(pullRequests, subject);
  const secondMatches = rangeMatches(branchSnapshot ?? [], subject);
  const possible = new Set([...firstMatches, ...secondMatches]);
  const needles = [...new Set(names)];
  const supported = needles.length <= MAX_NAMES && needles.every((name) => name.length > 0 && name.length <= 256 && !/[\0\n]/.test(name));
  const pending: { peer: PullRequest; lines: readonly AddedPullLine[] }[] = [];
  const unavailable: ({ number: number } & Failure)[] = [];
  let requestsAttempted = 0;
  function skip(number: number, code: string, reason: string): void {
    unavailable.push({ number, code, reason });
  }
  for (const peer of pullRequests.filter(({ number }) => !possible.has(number)).sort((a, b) => a.number - b.number)) {
    if (!supported) {
      skip(peer.number, "gh.pull_patch_symbol_budget", "The evaluated export names exceed the scan's pattern limits.");
      continue;
    }
    if (peer.headMoved === true || peer.headCommit === undefined || peer.baseCommit === undefined) {
      skip(peer.number, "gh.pull_patch_basis_unavailable", "GitHub's listing did not confirm both commits for this pull request.");
      continue;
    }
    if (requestsAttempted >= requestLimit) {
      skip(peer.number, "gh.pull_patch_request_budget", "The pull request patch request limit was reached.");
      continue;
    }
    requestsAttempted += 1;
    const patch = await gh.addedLines(peer.number, MAX_PATCH_BYTES);
    if ("code" in patch) unavailable.push({ number: peer.number, ...patch });
    else pending.push({ peer, lines: patch });
  }
  const latest = pending.length === 0 ? [] : await gh.openPullRequests(limit);
  const current = new Map("code" in latest ? [] : latest.map((row) => [row.number, row] as const));
  const hits: NameHit[] = [];
  const scanned: number[] = [];
  for (const { peer, lines } of pending) {
    const row = current.get(peer.number);
    if (row?.headCommit !== peer.headCommit || row?.baseCommit !== peer.baseCommit) {
      skip(peer.number, "gh.pull_patch_basis_changed", "The commits changed or could not be verified after reading the patch.");
      continue;
    }
    let limited = false;
    for (const { file, line, text } of lines) {
      for (const [symbol, occurrences] of matchLines(text, needles)) {
        if (occurrences.length === 0) continue;
        if (hits.length === MAX_HITS) {
          limited = true;
          break;
        }
        hits.push({ number: peer.number, file, line, symbol });
      }
      if (limited) break;
    }
    if (limited) skip(peer.number, "gh.pull_patch_hit_budget", "The lexical hit limit was reached during this pull request scan.");
    else scanned.push(peer.number);
  }
  const latestMatches = rangeMatches("code" in latest ? [] : latest, subject);
  const listingTruncated = pullRequests.length >= limit || (branchSnapshot?.length ?? 0) >= limit ||
    (!("code" in latest) && latest.length >= limit);
  const first = firstMatches[0];
  const waveSubject = first !== undefined && subject.commit !== null && current.get(first)?.headCommit === subject.commit &&
    !listingTruncated && firstMatches.length === 1 && secondMatches.length === 1 && first === secondMatches[0] &&
    latestMatches.length === 1 && first === latestMatches[0] ? first : null;
  return {
    requestLimit, requestsAttempted, listingTruncated, waveSubject,
    possibleSubjects: [...possible].sort((a, b) => a - b),
    maxPatchBytes: MAX_PATCH_BYTES, scanned, hits,
    unavailable: unavailable.sort((a, b) => a.number - b.number),
  };
}
