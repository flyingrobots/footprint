import type { Failure } from "./symbols.ts";
import { matchLines } from "./callsites.ts";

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
  readonly repository?: string;
  readonly reason?: Failure;
  readonly terms: readonly {
    readonly kind: "path" | "symbol";
    readonly name: string;
    readonly status: "available" | "common" | "partial" | "unavailable";
    readonly candidates: number | null;
    readonly issues: readonly { readonly number: number; readonly title: string }[];
    readonly reason?: Failure;
  }[];
}

export const ISSUE_SEARCH_PAGE_SIZE = 50;
const ISSUE_SEARCH_LIMIT = 12;

function containsPath(text: string, path: string): boolean {
  const literal = path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}_./-])(?:\\./)?" + literal + "(?![\\p{L}\\p{N}_/-]|\\.(?=[\\p{L}\\p{N}_]))", "u").test(text);
}

export async function searchIssueMentions(
  search: IssueSearchPort, repository: string, paths: readonly string[], symbols: readonly string[],
  withhold: (term: string) => boolean = () => false,
): Promise<IssueMentionSearch> {
  const requested = [
    ...[...new Set(paths)].sort().map((name) => ({ kind: "path" as const, name })),
    ...[...new Set(symbols)].sort().map((name) => ({ kind: "symbol" as const, name })),
  ];
  const repositoryWithheld = withhold(repository);
  const terms: IssueMentionSearch["terms"][number][] = [];
  let calls = 0;
  let stop: Failure | undefined;
  for (const term of requested) {
    if (repositoryWithheld || withhold(term.name)) {
      terms.push({
        kind: term.kind, name: "[withheld]", status: "unavailable", candidates: null, issues: [],
        reason: { code: "gh.issue_search_term_withheld", reason: "Some terms were withheld from GitHub issue search." },
      });
      continue;
    }
    if (calls >= ISSUE_SEARCH_LIMIT) {
      stop ??= { code: "gh.issue_search_budget_spent", reason: "The issue search reached its per-report query limit." };
    }
    const base = { ...term, issues: [] };
    if (stop !== undefined) {
      terms.push({ ...base, status: "unavailable", candidates: null, reason: stop });
      continue;
    }
    if (term.name === "" || term.name.length > 200 || /["\\\u0000-\u001f\u007f]/.test(term.name)) {
      terms.push({ ...base, status: "unavailable", candidates: null, reason: {
        code: "gh.issue_search_term_unavailable", reason: "The identifier could not be represented as a bounded literal GitHub search.",
      } });
      continue;
    }
    calls += 1;
    const page = await search.searchOpenIssues(repository, term.name);
    if ("code" in page) {
      if (page.code === "gh.rate_limited" || page.code === "gh.budget_spent") stop = page;
      terms.push({ ...base, status: "unavailable", candidates: null, reason: page });
      continue;
    }
    if (term.kind === "symbol" && page.candidates > ISSUE_SEARCH_PAGE_SIZE && !page.incomplete) {
      terms.push({ ...base, status: "common", candidates: page.candidates });
      continue;
    }
    const issues = page.issues.filter(({ title, body }) => {
      const text = title + "\n" + body;
      return term.kind === "path" ? containsPath(text, term.name) : (matchLines(text, [term.name]).get(term.name)?.length ?? 0) > 0;
    }).map(({ number, title }) => ({ number, title })).sort((a, b) => a.number - b.number);
    const partial = page.incomplete || page.issues.length < page.candidates;
    terms.push({ ...term, status: partial ? "partial" : "available", candidates: page.candidates, issues,
      ...(partial ? { reason: { code: "gh.issue_search_partial", reason: "GitHub did not return every candidate for literal verification." } } : {}),
    });
  }
  const status = terms.length > 0 && terms.every((term) => term.status === "unavailable") ? "unavailable" :
    terms.some((term) => term.status === "partial" || term.status === "unavailable") ? "partial" : "available";
  return { status, ...(repositoryWithheld ? {} : { repository }), terms };
}
