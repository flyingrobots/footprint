import type { MergeResult } from "../../src/merge.ts";
import type { MergeBatchPort, MergePair } from "../../src/ports/merge-batch.ts";

export class FakeMergeBatches implements MergeBatchPort {
  constructor(private readonly answers: ReadonlyMap<string, MergeResult>) {}

  async compare(base: string, pairs: readonly MergePair[]): Promise<readonly MergeResult[]> {
    return pairs.map(({ a, b }) => {
      const answer = this.answers.get(`${base} ${a.commit} ${b.commit}`);
      if (answer === undefined) throw new Error("Unexpected fake merge pair");
      return answer;
    });
  }
}
