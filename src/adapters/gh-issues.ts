import { parseDocument } from "yaml";
import { z } from "zod";
import { ISSUE_BATCH_SIZE, MAX_ISSUE_NUMBER, type IssueReference, type LinkedIssueBatch, type LinkedIssueDetails, type PullIssueLinks } from "../remote.ts";
import type { PullReviewer } from "../pull-contacts.ts";
import type { Failure } from "../symbols.ts";

const Repository = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/).refine((name) => !name.endsWith("/.") && !name.endsWith("/.."));
const IssueNumber = z.int().positive();
const Dependency = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+#[1-9]\d*$/);
const Frontmatter = z.object({ ".dag": z.literal("issue-dag/2"), ".blocked_by": z.array(Dependency).optional() });
const Issue = z.discriminatedUnion("__typename", [
  z.object({ __typename: z.literal("PullRequest") }),
  z.object({
    __typename: z.literal("Issue"), number: IssueNumber,
    repository: z.object({ nameWithOwner: Repository }),
    state: z.enum(["OPEN", "CLOSED"]), body: z.string().nullable(),
  }),
]);
const GraphQLErrors = z.object({ errors: z.array(z.unknown()) });
const RateLimit = z.object({ type: z.literal("RATE_LIMITED") });
const Batch = z.object({
  data: z.object({ repository: z.record(z.string(), z.unknown()) }),
  errors: z.array(z.object({ path: z.array(z.union([z.string(), z.number()])).optional() })).optional(),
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
    const body: unknown = JSON.parse(text);
    // A limit applies to the whole run, even when data is null or some aliases succeeded.
    const errors = GraphQLErrors.safeParse(body);
    if (errors.success && errors.data.errors.some(error => RateLimit.safeParse(error).success)) {
      return { code: "gh.rate_limited", reason: "GitHub reported a GraphQL rate limit." };
    }
    const parsed = schema.safeParse(body);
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

export function linkedIssueQuery(repository: string, numbers: readonly number[]): string | Failure {
  if (!Repository.safeParse(repository).success || !z.array(IssueNumber.max(MAX_ISSUE_NUMBER)).min(1).max(ISSUE_BATCH_SIZE).safeParse(numbers).success) {
    return { code: "gh.issue_reference_invalid", reason: "Invalid linked issue batch." };
  }
  const fields = numbers.map(n => `i${n}: issueOrPullRequest(number: ${n}) {
    __typename
    ... on Issue { number repository { nameWithOwner } state body }
  }`);
  return `query($owner: String!, $name: String!) {
    repository(owner: $owner, name: $name) { ${fields.join("\n")} }
  }`;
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

export function decodeLinkedIssues(text: string, numbers: readonly number[]): LinkedIssueBatch | Failure {
  const decoded = decode(text, Batch);
  if ("code" in decoded) return decoded;
  const issues = new Map<number, LinkedIssueDetails | null | Failure>();
  for (const number of numbers) {
    const alias = "i" + number;
    const issue = Issue.safeParse(decoded.data.repository[alias]);
    if (!issue.success || decoded.errors?.some(error => error.path?.[1] === alias)) {
      issues.set(number, { code: "gh.issue_links_invalid", reason: "GitHub did not return a complete linked issue." });
    } else if (issue.data.__typename === "PullRequest") {
      issues.set(number, null);
    } else {
      const { state, repository, body, number: canonical } = issue.data;
      issues.set(number, { state: state === "OPEN" ? "open" : "closed",
        identity: { repository: repository.nameWithOwner, number: canonical }, ...dependencies(body ?? "") });
    }
  }
  return issues;
}
