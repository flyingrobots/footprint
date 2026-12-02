import type { GhPort, GhRepository } from "./ports/index.ts";

export interface LinkedIssue {
  readonly repository: string;
  readonly number: number;
  readonly state: "open" | "closed" | null;
  readonly blockedBy?: readonly string[];
  readonly pullRequests: readonly number[];
}

export interface LinkedIssues {
  readonly status: "available" | "partial" | "unavailable";
  readonly issues: readonly LinkedIssue[];
}

export async function readLinkedIssues(_gh: GhPort, _repository: GhRepository, _pullRequests: readonly number[]): Promise<LinkedIssues> {
  return { status: "unavailable", issues: [] };
}
