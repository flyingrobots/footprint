import { expect, setDefaultTimeout, test } from "bun:test";
import { readLinkedIssues } from "../src/linked-issues.ts";
import { decodeLinkedIssues, decodePullIssueLinks } from "../src/adapters/gh-issues.ts";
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
            references: [{ repository: "Example/Other", number: 7 }, { repository: "example/footprint", number: 12 }],
            closing: [{ repository: "example/footprint", number: 12 }],
          };
        }
        return {
          references: [{ repository: "example/other", number: 7 }, { repository: "example/footprint", number: 12 }],
          closing: [],
        };
      },
      async linkedIssues(repository: string, numbers: readonly number[]) {
        return new Map(numbers.map(number => {
          reads.push(repository + "#" + number);
          return [number, repository === "example/footprint"
            ? { state: "open" as const, blockedBy: ["example/footprint#3", "example/other#2"] }
            : { state: "closed" as const }];
        }));
      },
    },
  };
  const report = await readLinkedIssues(gh, [14, 18, 18]);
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
    pullIssueLinks: { 14: { references: [{ repository: "example/footprint", number: 12 }, { repository: "example/other", number: 13 }], closing: [] } },
    linkedIssues: { "example/footprint#12": { state: "closed" }, "example/other#13": { state: "open" } },
  });
  const report = await readLinkedIssues(gh, [14]);
  expect(report).toMatchObject({
    status: "partial",
    issues: [
      { repository: "example/footprint", number: 12, state: "closed", pullRequests: [14] },
      { repository: "example/other", number: 13, state: null, unavailable: { code: "gh.budget_spent" } },
    ],
  });
  expect(gh.remote.stats().calls).toBe(2);
});

function decodeIssue(body: string, state: "OPEN" | "CLOSED", kind = "Issue") {
  const i12 = { __typename: kind, number: 12, repository: { nameWithOwner: "example/footprint" }, body, state };
  const result = decodeLinkedIssues(JSON.stringify({ data: { repository: { i12 } } }), [12]);
  return "code" in result ? result : result.get(12);
}
const issueIdentity = { number: 12, repository: "example/footprint" };

test("validates GitHub references and reads only declared issue-dag dependencies", () => {
  const closing = { nodes: [{ number: 17, repository: { nameWithOwner: "example/other" } }], pageInfo: { hasNextPage: true } };
  expect(decodePullIssueLinks(JSON.stringify({ data: { repository: { pullRequest: { bodyHTML: '<a href="https://github.com/example/footprint/issues/7">#7</a>', closingIssuesReferences: closing } } } }))).toEqual({
    references: [{ number: 7, repository: "example/footprint" }], closing: [{ number: 17, repository: "example/other" }], truncated: true,
  });
  const body = "```yaml\n.dag: issue-dag/2\n.blocked_by: [example/other#7]\n```\n\nThe prose mentions #999.";
  expect(decodeIssue(body, "CLOSED")).toEqual({ state: "closed", identity: issueIdentity, blockedBy: ["example/other#7"] });
  expect(decodeIssue(body, "OPEN", "PullRequest")).toBeNull();
  expect(decodeIssue(body.replace("[example/other#7]", "broken"), "OPEN")).toMatchObject({
    state: "open", dependencyFailure: { code: "gh.issue_dag_unreadable" },
  });
});

test("uses rendered issue links in place of raw hash text", () => {
  const decoded = decodePullIssueLinks(JSON.stringify({
    data: { repository: { pullRequest: {
      body: "See #12. An HTML comment mentions #13 and a code span mentions #14.",
      bodyHTML: '<p>See <a href="https://github.com/example/footprint/issues/12">#12</a> and <code>#14</code>.</p>'
        + "<a title=\"An example showing href='/example/footprint/issues/145'\" href=\"https://example.org/docs\">Documentation</a>",
      closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
    } } },
  }));
  expect(decoded).toMatchObject({ references: [{ repository: "example/footprint", number: 12 }] });
});

test("combines redirects that resolve to the same issue", async () => {
  const canonical = { repository: "example/footprint", number: 12 };
  const fake = memoryGh();
  const gh = { ...fake, remote: {
    ...fake.remote,
    async pullIssueLinks(number: number) {
      const reference = number === 14 ? canonical : { repository: "example/old-name", number: 4 };
      return { references: [reference], closing: [] };
    },
    async linkedIssues(repository: string, numbers: readonly number[]) {
      return new Map(numbers.map(number => [number, { state: "closed" as const, identity: canonical }]));
    },
  } };
  const report = await readLinkedIssues(gh, [14, 15]);
  expect(report.issues).toEqual([{ ...canonical, state: "closed", pullRequests: [14, 15] }]);
});

test("does not treat a YAML example after the introduction as issue frontmatter", () => {
  const body = "An example follows.\n\n```yaml\n.dag: issue-dag/2\n.blocked_by: [example/other#7]\n```";
  expect(decodeIssue(body, "OPEN")).toEqual({ state: "open", identity: issueIdentity });
});
