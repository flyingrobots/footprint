import { parseDocument } from "yaml";
import { z } from "zod";
import type { IssueReference, LinkedIssueDetails, PullIssueLinks } from "../remote.ts";
import type { PullReviewer } from "../pull-contacts.ts";
import type { Failure } from "../symbols.ts";

const Repository = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/).refine((name) => !name.endsWith("/.") && !name.endsWith("/.."));
const IssueNumber = z.int().positive();
const Dependency = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+#[1-9]\d*$/);
const Frontmatter = z.object({ ".dag": z.literal("issue-dag/2"), ".blocked_by": z.array(Dependency).optional() });
const Issue = z.object({
  number: IssueNumber,
  repository_url: z.string(),
  state: z.enum(["open", "closed"]),
  body: z.string().nullable(),
  pull_request: z.object({}).optional(),
});
const RequestedReviewer = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.enum(["User", "Bot", "Mannequin"]), login: z.string().min(1) }),
  z.object({ __typename: z.literal("Team"), slug: z.string().min(1), organization: z.object({ login: z.string().min(1) }) }),
  z.object({ __typename: z.literal("EnterpriseTeam"), combinedSlug: z.string().min(1).nullable().optional() }),
]);
const LinkedPull = z.object({
  data: z.object({ repository: z.object({ pullRequest: z.object({
    bodyHTML: z.string(),
    title: z.string().optional(),
    state: z.enum(["OPEN", "CLOSED", "MERGED"]).optional(),
    createdAt: z.iso.datetime({ offset: true }).optional(),
    mergedAt: z.iso.datetime({ offset: true }).nullable().optional(),
    author: z.object({ login: z.string().min(1) }).nullable().optional(),
    reviewRequests: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean() }),
      nodes: z.array(z.object({ requestedReviewer: RequestedReviewer.nullable() }).nullable()).nullable(),
    }).nullable().optional(),
    closingIssuesReferences: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean() }),
      nodes: z.array(z.object({ number: IssueNumber, repository: z.object({ nameWithOwner: Repository }) }).nullable()).nullable(),
    }).nullable(),
  }) }) }),
});

export const LINKED_PULL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      bodyHTML
      title
      state
      createdAt
      mergedAt
      author { login }
      reviewRequests(first: 50) {
        pageInfo { hasNextPage }
        nodes { requestedReviewer {
          __typename
          ... on User { login }
          ... on Bot { login }
          ... on Mannequin { login }
          ... on Team { slug organization { login } }
          ... on EnterpriseTeam { combinedSlug }
        } }
      }
      closingIssuesReferences(first: 100) {
        pageInfo { hasNextPage }
        nodes { number repository { nameWithOwner } }
      }
    }
  }
}`;

function decode<T>(text: string, schema: z.ZodType<T>): T | Failure {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    if (parsed.success) return parsed.data;
  } catch {
    return { code: "gh.issue_links_invalid", reason: "GitHub returned invalid JSON for linked issue evidence." };
  }
  return { code: "gh.issue_links_invalid", reason: "GitHub returned an incomplete or invalid linked issue response." };
}

export function decodePullIssueLinks(text: string): PullIssueLinks | Failure {
  const decoded = decode(text, LinkedPull);
  if ("code" in decoded) return decoded;
  const { bodyHTML, closingIssuesReferences, title, state, createdAt, mergedAt, author, reviewRequests } = decoded.data.repository.pullRequest;
  const references: IssueReference[] = [];
  new HTMLRewriter().on("a[href]", {
    element(anchor) {
      const href = anchor.getAttribute("href") ?? "";
      const link = /^(?:https:\/\/github\.com)?\/([^/]+\/[^/]+)\/issues\/([1-9]\d*)(?:[?#].*)?$/.exec(href);
      const repository = Repository.safeParse(link?.[1]);
      const number = IssueNumber.safeParse(Number(link?.[2]));
      if (repository.success && number.success) references.push({ repository: repository.data, number: number.data });
    },
  }).transform(bodyHTML);
  const dates = title === undefined || state === undefined || createdAt === undefined || mergedAt === undefined ? undefined : {
    title,
    state,
    openedAt: new Date(createdAt).toISOString(),
    mergedAt: mergedAt === null ? null : new Date(mergedAt).toISOString(),
  };
  const reviewers: PullReviewer[] = [];
  const reviewerNodes = reviewRequests?.nodes;
  for (const node of reviewerNodes ?? []) {
    const reviewer = node?.requestedReviewer;
    if (reviewer == null) continue;
    if (reviewer.__typename === "Team") reviewers.push({ kind: "team", name: reviewer.organization.login + "/" + reviewer.slug });
    else if (reviewer.__typename !== "EnterpriseTeam") reviewers.push({ kind: "account", name: reviewer.login });
    else if (reviewer.combinedSlug != null) reviewers.push({ kind: "team", name: reviewer.combinedSlug });
  }
  const roles = author === undefined && reviewRequests === undefined ? undefined : {
    author: author?.login ?? null,
    requestedReviewers: reviewerNodes == null ? null : reviewers,
    reviewersTruncated: reviewRequests?.pageInfo.hasNextPage === true || reviewers.length < (reviewerNodes?.length ?? 0),
  };
  const closingNodes = closingIssuesReferences?.nodes;
  const closing = (closingNodes ?? []).flatMap((issue) => issue === null ? [] : [
    { number: issue.number, repository: issue.repository.nameWithOwner },
  ]);
  return {
    ...(dates === undefined ? {} : { dates }),
    references,
    closing,
    truncated: closingNodes == null || closing.length < closingNodes.length || closingIssuesReferences?.pageInfo.hasNextPage === true,
    ...(roles === undefined ? {} : { roles }),
  };
}

export function linkedIssuePath(repository: string, number: number): string | Failure {
  if (!Repository.safeParse(repository).success || !IssueNumber.safeParse(number).success) {
    return { code: "gh.issue_reference_invalid", reason: "The issue reference does not name a GitHub repository and issue number." };
  }
  return "repos/" + repository + "/issues/" + number;
}

function dependencies(body: string): Pick<LinkedIssueDetails, "blockedBy" | "dependencyFailure"> {
  const content = /^(?:[ \t]*\r?\n)* {0,3}```yaml[ \t]*\r?\n([\s\S]*?)\r?\n {0,3}```[ \t]*(?:\r?\n|$)/.exec(body)?.[1];
  if (content === undefined || !/^['"]?\.dag['"]?\s*:\s*['"]?issue-dag\/2\b/m.test(content)) return {};
  const invalid = { dependencyFailure: { code: "gh.issue_dag_unreadable", reason: "The issue declares issue-dag/2, but its dependency list could not be read." } };
  try {
    const doc = parseDocument(content);
    if (doc.errors.length > 0) return invalid;
    const parsed = Frontmatter.safeParse(doc.toJS({ maxAliasCount: 0 }));
    if (!parsed.success) return invalid;
    return parsed.data[".blocked_by"] === undefined ? {} : { blockedBy: parsed.data[".blocked_by"] };
  } catch {
    return invalid;
  }
}

export function decodeLinkedIssue(text: string): LinkedIssueDetails | null | Failure {
  const decoded = decode(text, Issue);
  if ("code" in decoded) return decoded;
  if (decoded.pull_request !== undefined) return null;
  const canonical = /^https:\/\/api\.github\.com\/repos\/(.+)$/.exec(decoded.repository_url)?.[1];
  const repository = Repository.safeParse(canonical);
  if (!repository.success) {
    return { code: "gh.issue_links_invalid", reason: "GitHub did not provide a canonical repository for the linked issue." };
  }
  return { state: decoded.state, identity: { repository: repository.data, number: decoded.number }, ...dependencies(decoded.body ?? "") };
}
