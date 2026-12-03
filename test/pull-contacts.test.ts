import { expect, setDefaultTimeout, test } from "bun:test";
import { readPullContacts, type PullRolePort } from "../src/pull-contacts.ts";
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
