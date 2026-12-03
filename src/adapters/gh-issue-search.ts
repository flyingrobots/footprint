import { z } from "zod";
import type { IssueSearchPage } from "../open-issue-mentions.ts";
import type { Failure } from "../symbols.ts";

const SearchPage = z.object({
  total_count: z.int().nonnegative(),
  incomplete_results: z.boolean(),
  items: z.array(z.object({
    number: z.int().positive(),
    title: z.string(),
    body: z.string().nullable(),
    state: z.literal("open"),
    pull_request: z.never().optional(),
  })),
});

export function openIssueQuery(repository: string, term: string): string | Failure {
  if (!/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/.test(repository) ||
      repository.endsWith("/.") || repository.endsWith("/..") || term.length === 0 ||
      term.length > 200 || /["\\\u0000-\u001f\u007f]/.test(term)) {
    return { code: "gh.remote_failed", reason: "The repository and term could not form a literal issue query." };
  }
  return 'repo:' + repository + ' is:issue is:open in:title,body "' + term + '"';
}

export function decodeOpenIssueSearch(text: string): IssueSearchPage | Failure {
  const error = { code: "gh.remote_failed", reason: "GitHub did not return a valid open issue search page." };
  try {
    const parsed = SearchPage.safeParse(JSON.parse(text));
    if (!parsed.success) return error;
    return {
      candidates: parsed.data.total_count, incomplete: parsed.data.incomplete_results,
      issues: parsed.data.items.map(({ number, title, body }) => ({ number, title, body: body ?? "" })),
    };
  } catch {
    return error;
  }
}
