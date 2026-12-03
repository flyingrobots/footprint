import type { MergeResult, Side } from "../merge.ts";

export interface MergePair {
  readonly a: Side;
  readonly b: Side;
}

export interface MergeBatchFailure {
  readonly code: string;
  readonly reason: string;
  readonly stderr: string;
  readonly exitCode?: number;
  readonly signal?: string;
}

export interface MergeBatchPort {
  compare(base: string, pairs: readonly MergePair[]): Promise<readonly MergeResult[] | MergeBatchFailure>;
}
