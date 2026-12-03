import type { Codeowners } from "./codeowners.ts";
import type { MergedTarget } from "./merged-target.ts";
import type { Overlap } from "./overlap.ts";
import type { Failure } from "./symbols.ts";

export interface PullReviewer {
  readonly kind: "account" | "team";
  readonly name: string;
}

export interface PullRoleDetails {
  readonly author: string | null;
  readonly requestedReviewers: readonly PullReviewer[] | null;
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

export interface PullContacts {
  readonly ownership: Omit<Codeowners, "files"> & { readonly source?: string; readonly reason?: Failure };
  readonly pulls: readonly {
    readonly number: number;
    readonly relations: readonly IntersectingPull["relation"][];
    readonly author: string | null;
    readonly requestedReviewers: readonly PullReviewer[] | null;
    readonly reviewersTruncated: boolean;
    readonly declaredOwners: readonly { readonly path: string; readonly owners: readonly string[] }[];
    readonly unavailable?: Failure;
  }[];
}

export function intersectingPulls(overlap: Overlap, merged: MergedTarget): readonly IntersectingPull[] {
  const input: IntersectingPull[] = [];
  if (overlap.available) {
    for (const { number, sharedFiles } of overlap.overlapping) input.push({ number, relation: "overlapping", sharedPaths: sharedFiles });
    for (const number of overlap.stack?.below ?? []) input.push({ number, relation: "stacked", sharedPaths: [] });
    for (const { number } of overlap.stack?.above ?? []) input.push({ number, relation: "stacked", sharedPaths: [] });
  }
  for (const { number, sharedFiles } of merged.pullRequests) input.push({ number, relation: "merged", sharedPaths: sharedFiles });
  return input;
}

export async function readPullContacts(
  source: PullRolePort, owners: Codeowners, pulls: readonly IntersectingPull[],
): Promise<PullContacts> {
  const byNumber = new Map<number, { relations: Set<IntersectingPull["relation"]>; paths: Set<string> }>();
  for (const { number, relation, sharedPaths } of pulls) {
    const entry = byNumber.get(number) ?? { relations: new Set<IntersectingPull["relation"]>(), paths: new Set<string>() };
    entry.relations.add(relation);
    for (const path of sharedPaths) entry.paths.add(path);
    byNumber.set(number, entry);
  }
  const report: PullContacts["pulls"][number][] = [];
  for (const [number, row] of [...byNumber].sort(([a], [b]) => a - b)) {
    const declaredOwners = owners.status !== "available" ? [] :
      [...row.paths].sort().map((path) => ({ path, owners: owners.files.get(path) ?? [] }));
    const roles = await source.pullRoles(number);
    const shared = { number, relations: [...row.relations], declaredOwners };
    report.push("code" in roles
      ? { ...shared, author: null, requestedReviewers: null, reviewersTruncated: false, unavailable: roles }
      : { ...shared, ...roles });
  }
  const ownership = owners.status === "available" ? { status: owners.status, base: owners.base, source: owners.source } : owners;
  return { ownership, pulls: report };
}
