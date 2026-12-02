import type { GhPort, GhRepository } from "./ports/index.ts";
import type { IssueReference } from "./remote.ts";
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

const REFERENCE = /(?<![\w./#-])(?:https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/issues\/|([\w.-]+\/[\w.-]+)#|#)([1-9]\d*)(?![\w/-])/gi;
const MAX_ISSUE_REFERENCES = 128;

function visibleBodyLines(text: string): readonly string[] {
  let fence: string | undefined;
  const prose: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const marking = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const delimiter = marking?.[1];
    if (fence !== undefined) {
      if (delimiter?.startsWith(fence) && marking?.[2]?.trim() === "") fence = undefined;
      continue;
    }
    if (delimiter !== undefined) {
      fence = delimiter;
      continue;
    }
    const boundaries = [...line.matchAll(/`+/g)];
    const nextByLength = new Map<number, number>();
    const closes = new Map<number, number>();
    for (let index = boundaries.length - 1; index >= 0; index--) {
      const opening = boundaries[index];
      if (opening === undefined) continue;
      const next = nextByLength.get(opening[0].length);
      if (next !== undefined) closes.set(index, next);
      nextByLength.set(opening[0].length, index);
    }
    let start = 0;
    let visible = "";
    for (let index = 0; index < boundaries.length; index++) {
      const closeAt = closes.get(index);
      if (closeAt === undefined) continue;
      const open = boundaries[index];
      const close = boundaries[closeAt];
      if (open === undefined || close === undefined) continue;
      visible += line.slice(start, open.index) + " ";
      start = close.index + close[0].length;
      index = closeAt;
    }
    prose.push(visible + line.slice(start));
  }
  return prose;
}

function bodyReferences(text: string, repository: string): readonly IssueReference[] {
  const result: IssueReference[] = [];
  for (const line of visibleBodyLines(text)) {
    for (const match of line.matchAll(REFERENCE)) {
      const number = Number(match[3]);
      if (!Number.isSafeInteger(number)) continue;
      result.push({ repository: match[1] ?? match[2] ?? repository, number });
    }
  }
  return result;
}

export async function readLinkedIssues(gh: GhPort, repository: GhRepository, pullRequests: readonly number[]): Promise<LinkedIssues> {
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
    for (const ref of [...links.closing, ...bodyReferences(links.body, repository.nameWithOwner)]) {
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

  const issues: LinkedIssue[] = [];
  for (const ref of [...references.values()].sort((a, b) => a.repository.localeCompare(b.repository) || a.number - b.number)) {
    const result = await gh.remote.linkedIssue(ref.repository, ref.number);
    if (result === null) continue;
    const base = { repository: ref.repository, number: ref.number, pullRequests: [...ref.pullRequests] };
    if ("code" in result) {
      issues.push({ ...base, state: null, unavailable: result });
    } else {
      issues.push({ ...base, state: result.state,
        ...(result.blockedBy === undefined ? {} : { blockedBy: result.blockedBy }),
        ...(result.dependencyFailure === undefined ? {} : { unavailable: result.dependencyFailure }),
      });
    }
  }
  const status = readPulls === 0 && ordered.length > 0 ? "unavailable" :
    limitReached || unavailable.length > 0 || issues.some((issue) => issue.unavailable !== undefined) ? "partial" : "available";
  return {
    status, issues,
    ...(unavailable.length === 0 ? {} : { unavailablePullRequests: unavailable }),
    ...(limitReached ? { limitReached } : {}),
  };
}
