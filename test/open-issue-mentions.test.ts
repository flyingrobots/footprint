import { expect, setDefaultTimeout, test } from "bun:test";
import { searchIssueMentions, type IssueSearchPort } from "../src/open-issue-mentions.ts";
import { decodeOpenIssueSearch, openIssueQuery } from "../src/adapters/gh-issue-search.ts";
import { unavailableOverlap } from "../src/overlap.ts";
import { renderOverlap } from "../src/render.ts";

setDefaultTimeout(0);

test("verifies changed paths and reports a common symbol as a search candidate count", async () => {
  const calls: string[] = [];
  const search: IssueSearchPort = {
    async searchOpenIssues(repository, term) {
      calls.push(repository + ":" + term);
      if (term === "parse") return { candidates: 81, incomplete: false, issues: [{ number: 8, title: "parse this file", body: "" }] };
      return {
        candidates: 3, incomplete: false, issues: [
          { number: 12, title: "Repair decoder", body: "This affects src/decoder.ts." },
          { number: 14, title: "Benchmarks", body: "Only tests/src/decoder.ts is affected." },
          { number: 15, title: "Decoder line", body: "See ./src/decoder.ts:14." },
        ],
      };
    },
  };
  const result = await searchIssueMentions(search, "example/footprint", ["src/decoder.ts", "src/decoder.ts"], ["parse"]);
  expect(result).toEqual({
    status: "available",
    repository: "example/footprint",
    terms: [
      { name: "src/decoder.ts", kind: "path", status: "available", candidates: 3, issues: [
        { number: 12, title: "Repair decoder" }, { number: 15, title: "Decoder line" },
      ] },
      { name: "parse", kind: "symbol", status: "common", candidates: 81, issues: [] },
    ],
  });
  expect(calls).toEqual(["example/footprint:src/decoder.ts", "example/footprint:parse"]);
});

test("stops search calls after a rate limit and keeps the unqueried terms visible", async () => {
  const calls: string[] = [];
  const search: IssueSearchPort = {
    async searchOpenIssues(_repository, term) {
      calls.push(term);
      if (term === "src/main.ts") return { candidates: 0, incomplete: false, issues: [] };
      return { code: "gh.rate_limited", reason: "GitHub search returned a rate limit." };
    },
  };
  const result = await searchIssueMentions(search, "example/footprint", ["src/main.ts", "src/read.ts", "src/write.ts"], []);
  expect(result).toMatchObject({ status: "partial", terms: [
    { name: "src/main.ts", status: "available", candidates: 0 },
    { name: "src/read.ts", status: "unavailable", candidates: null, reason: { code: "gh.rate_limited" } },
    { name: "src/write.ts", status: "unavailable", candidates: null, reason: { code: "gh.rate_limited" } },
  ] });
  expect(calls).toEqual(["src/main.ts", "src/read.ts"]);
});

test("reports paths beyond the query limit without sending additional searches", async () => {
  const paths = Array.from({ length: 13 }, (_, index) => "src/fixture-" + String(index).padStart(2, "0"));
  const queried: string[] = [];
  const search: IssueSearchPort = {
    async searchOpenIssues(_repository, term) {
      queried.push(term);
      return { candidates: 0, incomplete: term === paths[0], issues: [] };
    },
  };
  const result = await searchIssueMentions(search, "example/footprint", paths, []);
  expect(queried).toEqual(paths.slice(0, 12));
  expect(result).toMatchObject({ status: "partial" });
  expect(result.terms.at(-1)).toMatchObject({
    name: paths.at(-1), status: "unavailable", reason: { code: "gh.issue_search_budget_spent" },
  });
  const markdown = renderOverlap(unavailableOverlap("gh.list_failed", "No PR listing in this fixture."), 65_536, undefined, undefined, result);
  expect(markdown).toContain("did not return every candidate");
  expect(markdown).toContain("per-report query limit");
});

test("encodes a literal search and rejects results outside open issues", () => {
  expect(openIssueQuery("example/footprint", "src/view.ts")).toBe('repo:example/footprint is:issue is:open in:title,body "src/view.ts"');
  expect(openIssueQuery("example/footprint", 'x" is:closed')).toMatchObject({ code: "gh.remote_failed" });
  const item = { number: 8, title: "Read src/view.ts", body: null, state: "open" };
  const page = { total_count: 1, incomplete_results: false, items: [item] };
  expect(decodeOpenIssueSearch(JSON.stringify(page))).toEqual({
    candidates: 1, incomplete: false, issues: [{ number: 8, title: item.title, body: "" }],
  });
  expect(decodeOpenIssueSearch(JSON.stringify({ ...page, items: [{ ...item, pull_request: {} }] }))).toMatchObject({ code: "gh.remote_failed" });
});


test("withholds searches for a repository qualifier containing captured material", async () => {
  const search: IssueSearchPort = {
    async searchOpenIssues() { throw new Error("A search reached the transport"); },
  };
  const repository = "example/withheld-test-fixture";
  const result = await searchIssueMentions(search, repository, ["src/ordinary.ts"], [], (value) => value === repository);
  expect(result).toMatchObject({
    status: "unavailable",
    terms: [{ kind: "path", name: "[withheld]", reason: { code: "gh.issue_search_term_withheld" } }],
  });
  expect(result.repository).toBeUndefined();
});
