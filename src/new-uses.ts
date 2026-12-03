import { matchLines } from "./callsites.ts";
import type { PullRequest } from "./overlap.ts";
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
  pulls: readonly PullRequest[], listingLimit: number, subject: { readonly number: number; readonly head: string | null } | null,
  names: readonly string[], requestLimit: number = MAX_PATCH_REQUESTS,
): Promise<NewUses | undefined> {
  if (names.length === 0) return undefined;
  const needles = [...new Set(names)];
  const supported = needles.length <= MAX_NAMES && needles.every((name) => name.length > 0 && name.length <= 256 && !/[\0\n]/.test(name));
  const pending: { peer: PullRequest; lines: readonly AddedPullLine[] }[] = [];
  const unavailable: ({ number: number } & Failure)[] = [];
  let requestsAttempted = 0;
  function skip(number: number, code: string, reason: string): void {
    unavailable.push({ number, code, reason });
  }
  for (const peer of pulls.filter(({ number }) => number !== subject?.number).sort((a, b) => a.number - b.number)) {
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
  const latest = pending.length === 0 ? [] : await gh.openPullRequests(listingLimit);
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
  return {
    requestLimit, requestsAttempted, listingTruncated: pulls.length >= listingLimit,
    waveSubject: subject !== null && subject.head !== null && current.get(subject.number)?.headCommit === subject.head
      ? subject.number : null,
    maxPatchBytes: MAX_PATCH_BYTES, scanned, hits,
    unavailable: unavailable.sort((a, b) => a.number - b.number),
  };
}
