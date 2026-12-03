import { expect, setDefaultTimeout, test } from "bun:test";
import { readPullContacts, type PullRolePort } from "../src/pull-contacts.ts";
import { decodePullIssueLinks } from "../src/adapters/gh-issues.ts";
import { unavailableOverlap } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";
import { memoryGh } from "./fakes/gh.ts";

setDefaultTimeout(0);

test("keeps authors, requested reviewers and declared owners separate for each intersecting pull request", async () => {
  const calls: number[] = [];
  const gh: PullRolePort = {
    ...memoryGh(),
    async pullRoles(number) {
      calls.push(number);
      return number === 8
        ? { author: "author", requestedReviewers: [{ kind: "team", name: "example/reviewers" }], reviewersTruncated: false }
        : { author: "other", requestedReviewers: [], reviewersTruncated: false };
    },
  };
  const result = await readPullContacts(gh, {
    status: "available", base: "base", source: ".github/CODEOWNERS",
    files: new Map([["src/adapter.ts", ["@example/owners"]]]),
  }, [
    { number: 8, relation: "overlapping", sharedPaths: ["src/adapter.ts"] },
    { number: 8, relation: "stacked", sharedPaths: [] },
    { number: 11, relation: "merged", sharedPaths: ["src/view.ts"] },
  ]);
  expect(result).toMatchObject({
    ownership: { status: "available", base: "base", source: ".github/CODEOWNERS" },
    pulls: [
      { number: 8, relations: ["overlapping", "stacked"], author: "author",
        requestedReviewers: [{ kind: "team", name: "example/reviewers" }],
        declaredOwners: [{ path: "src/adapter.ts", owners: ["@example/owners"] }] },
      { number: 11, relations: ["merged"], author: "other", requestedReviewers: [],
        declaredOwners: [{ path: "src/view.ts", owners: [] }] },
    ],
  });
  expect(calls).toEqual([8, 11]);
  const markdown = renderOverlap(unavailableOverlap("gh.list_failed", "No listing."), 8_192, undefined, undefined, undefined, result);
  expect(markdown).toContain("| PR author | Requested reviewers | Declared owners of shared files |");
  expect(markdown).toContain("example/reviewers` (team)");
  expect(markdown).toContain("@\u200bexample/owners");
  expect(markdown).not.toContain("@example/owners");
});

test("decodes requested team reviewers and preserves incomplete evidence", () => {
  const reviewRequests = { pageInfo: { hasNextPage: false }, nodes: [
    { requestedReviewer: { __typename: "Team", slug: "reviewers", organization: { login: "example" } } },
    { requestedReviewer: { __typename: "User", login: "reviewer" } },
    { requestedReviewer: null },
    { requestedReviewer: { __typename: "EnterpriseTeam", combinedSlug: "enterprise/systems" } },
  ] };
  expect(decodePullIssueLinks(JSON.stringify({
    data: { repository: { pullRequest: {
      bodyHTML: "", author: { login: "author" }, reviewRequests,
      closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
    } } },
  }))).toMatchObject({ roles: {
    author: "author",
    requestedReviewers: [{ kind: "team", name: "example/reviewers" }, { kind: "account", name: "reviewer" }, { kind: "team", name: "enterprise/systems" }],
    reviewersTruncated: true,
  } });
});

test("an absent CODEOWNERS file does not hide PR roles", async () => {
  const gh: PullRolePort = {
    async pullRoles() {
      return { author: "author", requestedReviewers: [], reviewersTruncated: false };
    },
  };
  expect(await readPullContacts(gh, { status: "missing", base: "base" }, [
    { number: 8, relation: "overlapping", sharedPaths: ["src/adapter.ts"] },
  ])).toMatchObject({
    ownership: { status: "missing", base: "base" },
    pulls: [{ number: 8, author: "author", requestedReviewers: [], declaredOwners: [] }],
  });
});

test("preserves the known author when reviewer and closing-reference evidence are unavailable", () => {
  const decoded = decodePullIssueLinks(JSON.stringify({
    errors: [{ path: ["repository", "pullRequest", "reviewRequests"], message: "unavailable" }],
    data: { repository: { pullRequest: {
      bodyHTML: '<a href="/example/footprint/issues/7">#7</a>',
      author: { login: "author" }, reviewRequests: null, closingIssuesReferences: null,
    } } },
  }));
  expect(decoded).toMatchObject({
    references: [{ repository: "example/footprint", number: 7 }],
    closing: [],
    truncated: true,
    roles: { author: "author", requestedReviewers: null },
  });
});

test("preserves known reviewers when PR author evidence is unavailable", () => {
  const decoded = decodePullIssueLinks(JSON.stringify({
    data: { repository: { pullRequest: {
      bodyHTML: "", author: null,
      reviewRequests: {
        nodes: [{ requestedReviewer: { __typename: "User", login: "reviewer" } }],
        pageInfo: { hasNextPage: false },
      },
      closingIssuesReferences: { nodes: [], pageInfo: { hasNextPage: false } },
    } } },
  }));
  expect(decoded).toMatchObject({
    roles: { author: null, requestedReviewers: [{ kind: "account", name: "reviewer" }], reviewersTruncated: false },
  });
});
