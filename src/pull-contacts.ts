import type { Codeowners } from "./codeowners.ts";
import type { Failure } from "./symbols.ts";

export interface PullReviewer {
  readonly kind: "account" | "team";
  readonly name: string;
}

export interface PullRoleDetails {
  readonly author: string | null;
  readonly requestedReviewers: readonly PullReviewer[];
  readonly reviewersTruncated: boolean;
}

export interface PullRolePort {
  pullRoles(number: number): Promise<PullRoleDetails | Failure>;
}

export interface IntersectingPull {
  readonly number: number;
  readonly relation: "overlapping" | "stacked" | "merged";
  readonly sharedPaths: readonly string[];
}

export async function readPullContacts(
  _source: PullRolePort, _owners: Codeowners, _pulls: readonly IntersectingPull[],
): Promise<{ readonly pulls: readonly object[] }> {
  return { pulls: [] };
}
