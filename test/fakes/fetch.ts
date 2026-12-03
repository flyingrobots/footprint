import type { FetchCounts, MergeResult, Side } from "../../src/merge.ts";
import type { FetchPort } from "../../src/ports/fetch.ts";

export class FakeFetch implements FetchPort {
  private readonly fetched = new Set<string>();
  private readonly local: Set<string>;

  constructor(local: readonly string[], private readonly remote: ReadonlyMap<number, string>,
    private readonly fetchBudget: number, private readonly fetchTimeoutMs: number) {
    this.local = new Set(local);
  }

  async ensure(side: Side): Promise<MergeResult | null> {
    if (this.local.has(side.commit)) return null;
    if (side.pr === undefined || this.remote.get(side.pr) !== side.commit) {
      return { result: "unavailable", code: "git.head_missing", reason: "The fake cannot fetch this head." };
    }
    if (this.fetched.size >= this.fetchBudget) {
      return { result: "unavailable", code: "git.head_missing", reason: "The fake fetch budget is spent." };
    }
    this.fetched.add(side.commit);
    this.local.add(side.commit);
    return null;
  }

  analysis(): FetchCounts {
    return { fetch: true, fetched: this.fetched.size, fetchBudget: this.fetchBudget, fetchTimeoutMs: this.fetchTimeoutMs };
  }
}
