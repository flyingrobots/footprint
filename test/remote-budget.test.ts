import { expect, setDefaultTimeout, test } from "bun:test";
import { readLinkedIssues } from "../src/linked-issues.ts";
import { searchIssueMentions } from "../src/open-issue-mentions.ts";
import { computeOverlap } from "../src/overlap.ts";
import { remoteAllowance } from "../src/remote.ts";
import { renderOverlap } from "../src/render.ts";
import { memoryGh } from "./fakes/gh.ts";

setDefaultTimeout(0);

const names = (count: number, prefix: string) => Array.from({ length: count }, (_, i) => prefix + i);

function train(repositories: readonly string[], pulls = [1, 2, 3, 4]) {
  const refs = repositories.map((repository, i) => ({ repository, number: i + 1 }));
  const allowance = remoteAllowance();
  const gh = memoryGh({
    allowance,
    pullIssueLinks: Object.fromEntries(pulls.map((number, index) => [number, {
      references: refs.filter((_, i) => i % pulls.length === index), closing: [],
    }])),
    linkedIssues: Object.fromEntries(refs.map(ref => [ref.repository + "#" + ref.number, { state: "open" }])),
    searchPage: { candidates: 0, incomplete: false, issues: [] },
  });
  return { gh, allowance, pulls };
}

test.each([38, 128])("search runs after %i linked issues on four pull requests (#302)", async count => {
  const { gh, pulls, allowance } = train(Array(count).fill("o/a"));
  const linked = await readLinkedIssues(gh, pulls);
  const issueCalls = gh.remote.stats().calls - pulls.length;
  const search = await searchIssueMentions(gh.remote, "o/a", names(90, "src/path"), names(26, "Export"));
  expect(issueCalls).toBeLessThanOrEqual(4);
  expect(gh.reads).toEqual({ pulls: 4, issues: Math.ceil(count / 32), search: 12 });
  expect(allowance.usage().counts).toMatchObject({ pulls: 4, issues: Math.ceil(count / 32), search: 12 });
  expect(linked.issues.filter(issue => issue.state === "open")).toHaveLength(count);
  expect(search.terms).toHaveLength(116);
  expect(search.terms.filter(term => term.status === "available")).toHaveLength(12);
  expect(gh.remote.stats().calls).toBeLessThanOrEqual(32);
});

test("20 and 18 links in two repositories cost one batch per repository", async () => {
  const { gh, pulls } = train([...Array(20).fill("o/a"), ...Array(18).fill("o/b")]);
  const linked = await readLinkedIssues(gh, pulls);
  expect(gh.remote.stats().calls).toBe(pulls.length + 2);
  expect(gh.reads).toEqual({ pulls: 4, issues: 2, search: 0 });
  expect(linked.status).toBe("available");
  expect(linked.issues).toHaveLength(38);
});

test("one linked issue retains the existing row", async () => {
  const { gh, pulls, allowance } = train(["o/a"], [1]);
  const linked = await readLinkedIssues(gh, pulls);
  const md = renderOverlap(computeOverlap([], []), 8192, undefined, linked);
  expect(renderOverlap(computeOverlap([], []), 8192, undefined, linked, undefined, undefined, undefined,
    undefined, undefined, undefined, allowance.usage())).toBe(md);
  expect(md).toContain("| [o/a#1](https://github.com/o/a/issues/1) | open | #1 | — |");
});

test("a partial search alone adds one breakdown and a complete search adds none", async () => {
  for (const incomplete of [false, true]) {
    const allowance = remoteAllowance();
    const gh = memoryGh({ allowance, searchPage: { candidates: 0, incomplete, issues: [] } });
    const search = await searchIssueMentions(gh.remote, "o/a", ["src/file.ts"], []);
    const md = renderOverlap(computeOverlap(["src/file.ts"], []), 8192, undefined, undefined, search,
      undefined, undefined, undefined, undefined, undefined, allowance.usage());
    expect(md.match(/Remote reads/g) ?? []).toHaveLength(incomplete ? 1 : 0);
    if (incomplete) expect(md).toContain("issues 0, search 1, registry 0");
  }
});

test("a rate limit on the second call stops issue reads and search", async () => {
  const gh = memoryGh({ pullIssueLinks: {
    1: { references: [{ repository: "o/a", number: 1 }], closing: [] },
    2: { code: "gh.rate_limited", reason: "rate limited" },
  } });
  const linked = await readLinkedIssues(gh, [1, 2, 3]);
  const search = await searchIssueMentions(gh.remote, "o/a", ["file"], []);
  expect(gh.remote.stats().calls).toBe(2);
  expect(gh.reads).toEqual({ pulls: 2, issues: 0, search: 0 });
  expect(linked.issues[0]?.unavailable?.code).toBe("gh.rate_limited");
  expect(search.terms[0]?.reason?.code).toBe("gh.rate_limited");
});

const readers = ["tests", "symbols", "patches", "merged", "pulls", "issues", "search", "registry"] as const;
const reserves = { tests: 2, symbols: 3, patches: 1, merged: 1, pulls: 4, issues: 4, search: 4, registry: 2 };

test.each([...readers])("%s cannot spend another reader’s reserve", greedy => {
  const allowance = remoteAllowance();
  const requests = Array.from({ length: 33 }, () => allowance.tryRead(greedy));
  const others = readers.filter(reader => reader !== greedy);
  const remaining = others.flatMap(reader => Array.from({ length: reserves[reader] }, () => allowance.tryRead(reader)));
  expect(remaining.every(Boolean)).toBe(true);
  expect(requests.filter(Boolean).length + remaining.length).toBe(32);
  expect(allowance.tryRead(greedy)).toBe(false);
});

test.each([4000, 8192])("one breakdown at %i characters when repositories exceed the allowance", async budget => {
  const { gh, allowance, pulls } = train(names(128, "o/repo"));
  const linked = await readLinkedIssues(gh, pulls);
  const search = await searchIssueMentions(gh.remote, "o/a", names(90, "src/path"), names(26, "Export"));
  const overlap = computeOverlap(["src/path"], pulls.map(number => ({
    number, title: "Pull " + number, isDraft: false, files: ["src/path"],
  })));
  const md = renderOverlap(overlap, budget, undefined, linked, search, undefined, undefined, undefined,
    undefined, undefined, allowance.usage());
  expect(md).not.toContain("No remote reads remained");
  expect(md.match(/Remote reads/g)).toHaveLength(1);
  expect(md).toContain("tests 0, symbols 0, patches 0, merged 0, pulls 4, issues 15, search 4, registry 0");
  expect(md.length).toBeLessThanOrEqual(budget);
  expect(search.terms.filter(term => term.status === "available")).toHaveLength(4);
});

test("a number outside GraphQL Int cannot spoil another issue in the batch", async () => {
  const gh = memoryGh({
    pullIssueLinks: { 1: { references: [1, 2147483648].map(number => ({ repository: "o/a", number })), closing: [] } },
    linkedIssues: { "o/a#1": { state: "open" }, "o/a#2147483648": { state: "closed" } },
  });
  const report = await readLinkedIssues(gh, [1]);
  expect(report.issues).toMatchObject([
    { number: 1, state: "open" }, { number: 2147483648, state: null, unavailable: { code: "gh.issue_reference_invalid" } },
  ]);
  expect(gh.remote.stats().calls).toBe(2);
});
