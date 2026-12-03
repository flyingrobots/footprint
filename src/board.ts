import type { MergeResult } from "./merge.ts";
import type { MergePair } from "./ports/merge-batch.ts";
import type { PullsResult } from "./pulls.ts";
import type { PullStack } from "./stack.ts";
import type { Failure } from "./symbols.ts";

export const BOARD_PULL_LIMIT = 24;
export const BOARD_PAIR_BUDGET = 36;

export interface BoardPull {
  readonly number: number;
  readonly title: string;
  readonly base: string | null;
  readonly head: string | null;
  readonly revisions: "confirmed" | "unconfirmed";
  readonly stack: PullStack | null;
}

export interface BoardPair {
  readonly left: number;
  readonly right: number;
  readonly paths: { readonly shared: readonly string[] } | Failure;
  readonly merge: MergeResult;
}

export interface IntegrationBoard {
  readonly repository: string | null;
  readonly evaluatedAt: string;
  readonly listing: { readonly limit: number; readonly incomplete: boolean; readonly unavailable: Failure | null };
  readonly pulls: readonly BoardPull[];
  readonly pairBudget: number;
  readonly compared: number;
  readonly pairs: readonly BoardPair[];
  readonly groups: readonly (readonly number[])[];
  readonly ungrouped: readonly number[];
}

type BoardMerges = { mergeMany(pairs: readonly MergePair[]): Promise<readonly MergeResult[]> };

export async function readIntegrationBoard(
  _merges: BoardMerges, _pulls: PullsResult, repository: string | null, evaluatedAt: string,
  pairBudget: number = BOARD_PAIR_BUDGET,
): Promise<IntegrationBoard> {
  return {
    repository, evaluatedAt, listing: { limit: BOARD_PULL_LIMIT, incomplete: false, unavailable: null },
    pulls: [], pairBudget, compared: 0, pairs: [], groups: [], ungrouped: [],
  };
}
