import type { Failure } from "./symbols.ts";

export interface IssueSearchPage {
  readonly candidates: number;
  readonly incomplete: boolean;
  readonly issues: readonly { readonly number: number; readonly title: string; readonly body: string }[];
}

export interface IssueSearchPort {
  searchOpenIssues(repository: string, term: string): Promise<IssueSearchPage | Failure>;
}

export interface IssueMentionSearch {
  readonly status: "available" | "partial" | "unavailable";
  readonly terms: readonly {
    readonly kind: "path" | "symbol";
    readonly name: string;
    readonly status: "available" | "common" | "partial" | "unavailable";
    readonly candidates: number | null;
    readonly issues: readonly { readonly number: number; readonly title: string }[];
    readonly reason?: Failure;
  }[];
}

export async function searchIssueMentions(
  _search: IssueSearchPort, _repository: string, _paths: readonly string[], _symbols: readonly string[],
): Promise<IssueMentionSearch> {
  return { status: "unavailable", terms: [] };
}
