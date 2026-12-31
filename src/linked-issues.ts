import type { GhPort } from "./ports/index.ts";
import { ISSUE_BATCH_SIZE, MAX_ISSUE_NUMBER, type IssueReference, type IssueRead } from "./remote.ts";
import type { Failure } from "./symbols.ts";

export interface LinkedIssue {
  readonly repository: string;
  readonly number: number;
  readonly state: "open" | "closed" | null;
  readonly blockedBy?: readonly string[];
  readonly pullRequests: readonly number[];
  readonly unavailable?: Failure;
}

export interface LinkedIssues {
  readonly status: "available" | "partial" | "unavailable";
  readonly issues: readonly LinkedIssue[];
  readonly unavailablePullRequests?: readonly { readonly number: number; readonly reason: Failure }[];
  readonly limitReached?: boolean;
}

const MAX_ISSUE_REFERENCES = 128;

export async function readLinkedIssues(gh: GhPort, pullRequests: readonly number[]): Promise<LinkedIssues> {
  const references = new Map<string, IssueReference & { readonly pullRequests: Set<number> }>();
  const unavailable: { number: number; reason: Failure }[] = [];
  const ordered = [...new Set(pullRequests)].sort((a, b) => a - b);
  let readPulls = 0;
  let limitReached = false;
  for (const pull of ordered) {
    const links = await gh.remote.pullIssueLinks(pull);
    if ("code" in links) {
      unavailable.push({ number: pull, reason: links });
      continue;
    }
    readPulls += 1;
    if (links.truncated) {
      unavailable.push({ number: pull, reason: { code: "gh.issue_links_truncated", reason: "GitHub may have limited the closing issue references." } });
    }
    for (const ref of [...links.closing, ...links.references]) {
      const normalized = ref.repository.toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]*\/[\w.-]+$/.test(normalized) || normalized.endsWith("/.") || normalized.endsWith("/..")) continue;
      const key = normalized + "#" + ref.number;
      const previous = references.get(key);
      if (previous === undefined && references.size >= MAX_ISSUE_REFERENCES) {
        limitReached = true;
        continue;
      }
      const entry = previous ?? { repository: normalized, number: ref.number, pullRequests: new Set<number>() };
      entry.pullRequests.add(pull);
      references.set(key, entry);
    }
  }

  const repositories = new Map<string, number[]>();
  const results = new Map<string, IssueRead>();
  for (const [key, { repository, number }] of references) {
    if (!Number.isInteger(number) || number < 1 || number > MAX_ISSUE_NUMBER) {
      results.set(key, { code: "gh.issue_reference_invalid", reason: "The issue number is outside the GraphQL Int range." });
      continue;
    }
    const numbers = repositories.get(repository) ?? [];
    numbers.push(number);
    repositories.set(repository, numbers);
  }
  for (const [repository, numbers] of repositories) {
    for (let start = 0; start < numbers.length; start += ISSUE_BATCH_SIZE) {
      const batch = numbers.slice(start, start + ISSUE_BATCH_SIZE);
      const answer = await gh.remote.linkedIssues(repository, batch);
      for (const number of batch) {
        const result = "code" in answer ? answer : answer.get(number);
        if (result !== undefined) results.set(repository + "#" + number, result);
      }
    }
  }

  const byResolvedIssue = new Map<string, LinkedIssue>();
  for (const [reference, ref] of references) {
    const value = results.get(reference);
    const result = value === undefined ? { code: "gh.issue_links_invalid", reason: "GitHub omitted the linked issue." } : value;
    if (result === null) continue;
    const failure = "code" in result ? result : undefined;
    const identity = "code" in result ? ref : result.identity ?? ref;
    const repository = identity.repository.toLowerCase();
    const key = repository + "#" + identity.number;
    const previous = byResolvedIssue.get(key);
    const pullRequests = [...new Set([...(previous?.pullRequests ?? []), ...ref.pullRequests])].sort((a, b) => a - b);
    if (previous?.state != null && failure !== undefined) {
      byResolvedIssue.set(key, { ...previous, pullRequests });
      continue;
    }
    const base = { repository, number: identity.number, pullRequests };
    if ("code" in result) {
      byResolvedIssue.set(key, { ...base, state: null, unavailable: result });
    } else {
      byResolvedIssue.set(key, { ...base, state: result.state,
        ...(result.blockedBy === undefined ? {} : { blockedBy: result.blockedBy }),
        ...(result.dependencyFailure === undefined ? {} : { unavailable: result.dependencyFailure }),
      });
    }
  }
  const issues = [...byResolvedIssue.values()].sort((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number);
  const status = readPulls === 0 && ordered.length > 0 ? "unavailable" :
    limitReached || unavailable.length > 0 || issues.some((issue) => issue.unavailable !== undefined) ? "partial" : "available";
  return {
    status, issues,
    ...(unavailable.length === 0 ? {} : { unavailablePullRequests: unavailable }),
    ...(limitReached ? { limitReached } : {}),
  };
}
