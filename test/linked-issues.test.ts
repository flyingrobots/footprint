import { expect, setDefaultTimeout, test } from "bun:test";
import { readLinkedIssues } from "../src/linked-issues.ts";
import { decodeLinkedIssue, decodePullIssueLinks } from "../src/adapters/gh-issues.ts";
import { memoryGh } from "./fakes/gh.ts";

setDefaultTimeout(0);

test("merges closing and body links by repository and issue number", async () => {
  const repository = { nameWithOwner: "example/footprint", url: "https://github.com/example/footprint" };
  const fake = memoryGh({ repository });
  const reads: string[] = [];
  const gh = {
    ...fake,
    remote: {
      ...fake.remote,
      async pullIssueLinks(number: number) {
        reads.push("pull:" + number);
        if (number === 14) {
          return {
            body: "Closes #12. See Example/Other#7 and https://github.com/example/footprint/issues/12.",
            closing: [{ repository: "example/footprint", number: 12 }],
          };
        }
        return {
          body: "Follow-up to https://github.com/example/other/issues/7. Also see #12.\n`` literal `#99` example ``\n~~~\n#98\n~~~~",
          closing: [],
        };
      },
      async linkedIssue(repository: string, number: number) {
        reads.push(repository + "#" + number);
        return repository === "example/footprint"
          ? { state: "open" as const, blockedBy: ["example/footprint#3", "example/other#2"] }
          : { state: "closed" as const };
      },
    },
  };
  const report = await readLinkedIssues(gh, repository, [14, 18, 18]);
  expect(report).toEqual({
    status: "available",
    issues: [
      { repository: "example/footprint", number: 12, state: "open", blockedBy: ["example/footprint#3", "example/other#2"], pullRequests: [14, 18] },
      { repository: "example/other", number: 7, state: "closed", pullRequests: [14, 18] },
    ],
  });
  expect(reads).toEqual(["pull:14", "pull:18", "example/footprint#12", "example/other#7"]);
});

test("shares the GitHub budget and keeps unresolved issue state visible", async () => {
  const repository = { nameWithOwner: "example/footprint", url: "https://github.com/example/footprint" };
  const gh = memoryGh({
    repository, remoteBudget: 2,
    pullIssueLinks: { 14: { body: "See #12 and #13.", closing: [] } },
    linkedIssues: { "example/footprint#12": { state: "closed" }, "example/footprint#13": { state: "open" } },
  });
  const report = await readLinkedIssues(gh, repository, [14]);
  expect(report).toMatchObject({
    status: "partial",
    issues: [
      { repository: "example/footprint", number: 12, state: "closed", pullRequests: [14] },
      { repository: "example/footprint", number: 13, state: null, unavailable: { code: "gh.budget_spent" } },
    ],
  });
  expect(gh.remote.stats().calls).toBe(2);
});

test("validates GitHub references and reads only declared issue-dag dependencies", () => {
  const closing = { nodes: [{ number: 17, repository: { nameWithOwner: "example/other" } }], pageInfo: { hasNextPage: true } };
  expect(decodePullIssueLinks(JSON.stringify({ data: { repository: { pullRequest: { body: "See #7", closingIssuesReferences: closing } } } }))).toEqual({
    body: "See #7", closing: [{ number: 17, repository: "example/other" }], truncated: true,
  });
  const body = "```yaml\n.dag: issue-dag/2\n.blocked_by: [example/other#7]\n```\n\nThe prose mentions #999.";
  expect(decodeLinkedIssue(JSON.stringify({ body, state: "closed" }))).toEqual({ state: "closed", blockedBy: ["example/other#7"] });
  expect(decodeLinkedIssue(JSON.stringify({ body, state: "open", pull_request: { url: "fixture" } }))).toBeNull();
  expect(decodeLinkedIssue(JSON.stringify({ body: body.replace("[example/other#7]", "broken"), state: "open" }))).toMatchObject({
    state: "open", dependencyFailure: { code: "gh.issue_dag_unreadable" },
  });
});
