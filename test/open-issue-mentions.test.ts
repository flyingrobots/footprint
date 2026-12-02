import { expect, setDefaultTimeout, test } from "bun:test";
import { searchIssueMentions, type IssueSearchPort } from "../src/open-issue-mentions.ts";

setDefaultTimeout(0);

test("verifies changed paths and reports a common symbol as a search candidate count", async () => {
  const calls: string[] = [];
  const search: IssueSearchPort = {
    async searchOpenIssues(repository, term) {
      calls.push(repository + ":" + term);
      if (term === "parse") return { candidates: 81, incomplete: false, issues: [{ number: 8, title: "parse this file", body: "" }] };
      return {
        candidates: 2, incomplete: false, issues: [
          { number: 12, title: "Repair decoder", body: "This affects src/decoder.ts." },
          { number: 14, title: "Benchmarks", body: "Only tests/src/decoder.ts is affected." },
        ],
      };
    },
  };
  const result = await searchIssueMentions(search, "example/footprint", ["src/decoder.ts", "src/decoder.ts"], ["parse"]);
  expect(result).toEqual({
    status: "available",
    terms: [
      { name: "src/decoder.ts", kind: "path", status: "available", candidates: 2, issues: [{ number: 12, title: "Repair decoder" }] },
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
