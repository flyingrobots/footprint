import { parseDocument } from "yaml";
import { z } from "zod";
import type { LinkedIssueDetails, PullIssueLinks } from "../remote.ts";
import type { Failure } from "../symbols.ts";

const Repository = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+$/).refine((name) => !name.endsWith("/.") && !name.endsWith("/.."));
const IssueNumber = z.int().positive();
const Dependency = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9-]*\/[\w.-]+#[1-9]\d*$/);
const Frontmatter = z.object({ ".dag": z.literal("issue-dag/2"), ".blocked_by": z.array(Dependency).optional() });
const Issue = z.object({
  state: z.enum(["open", "closed"]),
  body: z.string().nullable(),
  pull_request: z.object({}).optional(),
});
const LinkedPull = z.object({
  errors: z.array(z.unknown()).max(0).optional(),
  data: z.object({ repository: z.object({ pullRequest: z.object({
    body: z.string(),
    closingIssuesReferences: z.object({
      pageInfo: z.object({ hasNextPage: z.boolean() }),
      nodes: z.array(z.object({ number: IssueNumber, repository: z.object({ nameWithOwner: Repository }) })),
    }),
  }) }) }),
});

export const LINKED_PULL_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      body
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
  const { body, closingIssuesReferences } = decoded.data.repository.pullRequest;
  return {
    body,
    closing: closingIssuesReferences.nodes.map(({ number, repository }) => ({ number, repository: repository.nameWithOwner })),
    truncated: closingIssuesReferences.pageInfo.hasNextPage,
  };
}

export function linkedIssuePath(repository: string, number: number): string | Failure {
  if (!Repository.safeParse(repository).success || !IssueNumber.safeParse(number).success) {
    return { code: "gh.issue_reference_invalid", reason: "The issue reference does not name a GitHub repository and issue number." };
  }
  return "repos/" + repository + "/issues/" + number;
}

function dependencies(body: string): Pick<LinkedIssueDetails, "blockedBy" | "dependencyFailure"> {
  const content = /^ {0,3}```yaml[ \t]*\r?\n([\s\S]*?)^ {0,3}```[ \t]*\r?$/m.exec(body)?.[1];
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
  return { state: decoded.state, ...dependencies(decoded.body ?? "") };
}
