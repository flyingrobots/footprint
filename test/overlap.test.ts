// Cross-pull-request overlap, computed. The input is a list of `{number, title, isDraft, files}`
// records, so nothing here touches the network or needs this repository to have open pull
// requests.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { computeOverlap, mergeWaves, sharedFiles, unavailableOverlap, type PullRequest } from "../src/overlap.ts";
import { classifyFailure } from "../src/adapters/gh.ts";
import type { MergeResult } from "../src/merge.ts";
import type { SymbolLevel } from "../src/symbols.ts";
import { OVERLAP_SCHEMA } from "../src/adapters/output.ts";
import { renderOverlap } from "../src/render.ts";

/** What an overlap or an edge carries when no symbol analysis was passed in (footprint.overlap 2.x). */
function notAnalysed(files: string[]): SymbolLevel {
  return { level: "undetermined", files: files.map((path) => ({ path, level: "undetermined", code: "symbols.not_analysed", reason: "symbol-level analysis was not run" })) };
}

/** What an overlap or an edge carries when no merge results were passed in (footprint.overlap 2.3.0). */
const NOT_RUN: MergeResult = { result: "unavailable", code: "merge.not_run", reason: "the merge was not attempted" };

function pr(number: number, files: readonly string[] | null, extra: Partial<PullRequest> = {}): PullRequest {
  return { number, title: `pull request ${number}`, isDraft: false, files, ...extra };
}

describe("overlap with this change", () => {
  test("only text conflicts, unresolved symbols, or relevant earlier waves trigger the alert", () => {
    const overlap = computeOverlap(["a.ts"], [pr(7, ["a.ts"]), pr(9, ["a.ts"]), pr(17, ["b.ts"])], { self: 9 });
    const original = overlap.overlapping[0]!;
    const markdownFor = (merge: MergeResult, symbolLevel: SymbolLevel) => renderOverlap({
      ...overlap, conflicts: [], overlapping: [{ ...original, merge, symbolLevel }],
    });
    const disjoint: SymbolLevel = { level: "symbol-disjoint", files: [] };
    expect(markdownFor(NOT_RUN, disjoint)).not.toContain("[!IMPORTANT]");
    expect(markdownFor({ result: "clean" }, notAnalysed(["a.ts"]))).not.toContain("[!IMPORTANT]");
    expect(markdownFor({ result: "conflicted", paths: ["a.ts"] }, disjoint)).toContain("[!IMPORTANT]");
    expect(renderOverlap(overlap)).toContain("#7");
    expect(renderOverlap(overlap).split("[!IMPORTANT]", 2)[1]?.split("<details>", 1)[0]).not.toContain("#17");
    expect(renderOverlap(unavailableOverlap("gh.not_found", "missing gh"))).not.toContain("[!IMPORTANT]");
  });

  test("an alert lists only a bounded number of peers and states the remaining count", () => {
    const prs = Array.from({ length: 25 }, (_, index) => pr(index + 1, ["src/shared.ts"]));
    const markdown = renderOverlap(computeOverlap(["src/shared.ts"], prs), 1800);
    const alert = markdown.split("[!IMPORTANT]", 2)[1]?.split("<details>", 1)[0] ?? "";
    expect(alert).toContain("more intersecting pull requests");
    expect(alert).toContain("#1");
    expect(alert).not.toContain("#25");
    expect(markdown.length).toBeLessThanOrEqual(1800);
  });

  test("a pull request sharing a file is reported with its number and title", () => {
    const o = computeOverlap(["src/audit.ts", "README.md"], [pr(7, ["src/audit.ts", "src/other.ts"])]);
    expect(o.available).toBe(true);
    expect(o.openPullRequests).toBe(1);
    expect(o.overlapping).toEqual([
      { number: 7, title: "pull request 7", isDraft: false, sharedFiles: ["src/audit.ts"], symbolLevel: notAnalysed(["src/audit.ts"]), merge: NOT_RUN },
    ]);
    expect(o.summary).toBe("1 of 1 open pull request touches a file this change touches.");
  });

  test("a disjoint pull request is not reported as overlapping", () => {
    const o = computeOverlap(["src/audit.ts"], [pr(7, ["docs/README.md"])]);
    expect(o.overlapping).toEqual([]);
    expect(o.summary).toBe("None of the 1 open pull request touches a file this change touches.");
  });

  test("no open pull requests is a plain statement, not an empty section", () => {
    const o = computeOverlap(["src/audit.ts"], []);
    expect(o.openPullRequests).toBe(0);
    expect(o.overlapping).toEqual([]);
    expect(o.conflicts).toEqual([]);
    expect(o.waves).toEqual([]);
    expect(o.summary).toBe("The file-overlap listing contained no open pull request.");
  });

  test("this change's own pull request is excluded from the overlap, and kept in the plan", () => {
    const o = computeOverlap(["src/audit.ts"], [pr(7, ["src/audit.ts"]), pr(9, ["src/audit.ts"])], { self: 7 });
    expect(o.self).toBe(7);
    expect(o.overlapping.map((x) => x.number)).toEqual([9]);
    expect(o.waves.flatMap((w) => w.pullRequests)).toEqual([7, 9]);
  });

  test("a draft pull request is reported as a draft rather than hidden", () => {
    const o = computeOverlap(["src/audit.ts"], [pr(7, ["src/audit.ts"], { isDraft: true })]);
    expect(o.overlapping[0]).toMatchObject({ number: 7, isDraft: true });
  });

  test("a pull request whose files could not be read is undetermined, never assumed disjoint", () => {
    const o = computeOverlap(["src/audit.ts"], [pr(7, null), pr(9, ["src/audit.ts"])]);
    expect(o.undetermined).toEqual([{ number: 7, title: "pull request 7", reason: "gh did not report the changed files of #7" }]);
    expect(o.overlapping.map((x) => x.number)).toEqual([9]);
    expect(o.waves.flatMap((w) => w.pullRequests)).not.toContain(7);
    expect(o.summary).toContain("1 pull request's files could not be read");
  });

  test("the overlap opening shows shared paths and an incomplete listing before details", () => {
    const overlap = computeOverlap(["src/audit.ts"], [pr(7, ["src/audit.ts"])], { limit: 1 });
    const opening = renderOverlap(overlap).split("<details>", 1)[0];
    expect(opening).toContain("Shared paths: `src/audit.ts`.");
    expect(opening).toContain("The pull-request list reached its limit of 1");
  });

  test("waves holding only this change's own pull request render no waves fold (flyingrobots/footprint#295)", () => {
    const overlap = computeOverlap(["src/audit.ts"], [pr(294, ["src/audit.ts"])], { self: 294 });
    expect(overlap.waves).toEqual([{ wave: 1, pullRequests: [294] }]);
    const report = renderOverlap(overlap);
    expect(report).not.toContain("Overlap among other PRs");
    expect(report).not.toMatch(/<summary>See [^\n]* \(\d+ waves?\)\.<\/summary>/);
    expect(report).not.toContain("**Wave 1** — #294");
  });

  test("a wave holding another pull request beside this change keeps the waves fold", () => {
    const overlap = computeOverlap(["src/audit.ts"], [pr(294, ["src/audit.ts"]), pr(7, ["docs/README.md"])], { self: 294 });
    expect(overlap.waves).toEqual([{ wave: 1, pullRequests: [7, 294] }]);
    const report = renderOverlap(overlap);
    expect(report).toMatch(/<summary>See [^\n]* \(1 wave\)\.<\/summary>/);
    expect(report).toContain("**Wave 1** — #7, #294");
  });

  test("a wave listing without a known subject keeps the waves fold", () => {
    const report = renderOverlap(computeOverlap(["src/audit.ts"], [pr(7, ["docs/README.md"])]));
    expect(report).toContain("**Wave 1** — #7");
  });

  test("a list at the limit says it is truncated", () => {
    const prs = Array.from({ length: 3 }, (_, i) => pr(i + 1, [`src/${i}.ts`]));
    const o = computeOverlap(["src/0.ts"], prs, { limit: 3 });
    expect(o.limit).toBe(3);
    expect(o.truncated).toBe(true);
    expect(computeOverlap(["src/0.ts"], prs, { limit: 4 }).truncated).toBe(false);
  });
});

describe("the conflict graph", () => {
  test("an edge names the files the two pull requests share", () => {
    const o = computeOverlap([], [pr(7, ["a.ts", "b.ts"]), pr(9, ["b.ts", "a.ts"]), pr(11, ["c.ts"])]);
    expect(o.conflicts).toEqual([
      {
        a: 7,
        b: 9,
        sharedFiles: ["a.ts", "b.ts"],
        reason: "#7 and #9 both change `a.ts` and `b.ts`; the symbol level is undetermined, so the edge separates waves as a file-level one does",
        symbolLevel: notAnalysed(["a.ts", "b.ts"]),
        merge: NOT_RUN,
      },
    ]);
  });

  test("a pull request with no files conflicts with nothing", () => {
    const o = computeOverlap([], [pr(7, []), pr(9, ["a.ts"])]);
    expect(o.conflicts).toEqual([]);
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [7, 9] }]);
  });

  test("shared files are the sorted intersection", () => {
    expect(sharedFiles(["b", "a", "c"], ["c", "a"])).toEqual(["a", "c"]);
    expect(sharedFiles(["a"], ["b"])).toEqual([]);
  });
});

describe("merge waves", () => {
  test("overlapping pull requests land in different waves and disjoint ones share a wave", () => {
    const waves = mergeWaves([pr(7, ["a.ts"]), pr(9, ["a.ts"]), pr(11, ["b.ts"])]);
    expect(waves).toEqual([
      { wave: 1, pullRequests: [7, 11] },
      { wave: 2, pullRequests: [9] },
    ]);
  });

  test("one pull request is one wave", () => {
    expect(mergeWaves([pr(7, ["a.ts"])])).toEqual([{ wave: 1, pullRequests: [7] }]);
  });

  test("no pull requests is no waves", () => {
    expect(mergeWaves([])).toEqual([]);
  });

  test("the plan does not depend on the order the pull requests were listed", () => {
    const a = mergeWaves([pr(11, ["b.ts"]), pr(9, ["a.ts"]), pr(7, ["a.ts"])]);
    const b = mergeWaves([pr(7, ["a.ts"]), pr(9, ["a.ts"]), pr(11, ["b.ts"])]);
    expect(a).toEqual(b);
  });
});

describe("the stated limitation", () => {
  test("an unavailable overlap carries a code and a reason, and is still a result", () => {
    const o = unavailableOverlap("gh.not_found", "gh is not installed or not on PATH");
    expect(o).toEqual({
      available: false,
      code: "gh.not_found",
      reason: "gh is not installed or not on PATH",
      summary: "Cross-pull-request overlap unavailable: gh is not installed or not on PATH.",
    });
  });
});

// classifyFailure is pure over the text gh wrote: no gh is run here either.
describe("why gh could not answer", () => {
  const cases: Array<[string, ReturnType<typeof classifyFailure>["code"]]> = [
    ["gh auth login", "gh.unauthenticated"],
    ["You are not logged in to any GitHub hosts", "gh.unauthenticated"],
    ["HTTP 401: Bad credentials", "gh.unauthenticated"],
    ["API rate limit exceeded for user ID 1", "gh.rate_limited"],
    ["none of the git remotes configured for this repository point to a known GitHub host", "gh.no_remote"],
    ["something else entirely", "gh.list_failed"],
  ];
  for (const [said, code] of cases) {
    test(`${JSON.stringify(said)} is ${code}`, () => {
      const f = classifyFailure(said, 1);
      expect(f.code).toBe(code);
      expect(f.reason).toBe(said);
      expect(unavailableOverlap(f.code, f.reason).summary).toBe(`Cross-pull-request overlap unavailable: ${said}.`);
    });
  }

  test("a silent failure still carries a reason, with the exit code", () => {
    expect(classifyFailure("   \n", 4).reason).toBe("(no message, exit 4)");
  });

  test("a multi-line message is kept whole", () => {
    expect(classifyFailure("first line\nsecond line\n", 1).reason).toBe("first line; second line");
  });
});

// ---- the pull request under review (flyingrobots/footprint#29) -----------------------------------

import { underReview } from "../src/overlap.ts";


// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const SHA_A = "a".repeat(40);
const SHA_B = "b".repeat(40);
const SHA_C = "c".repeat(40);

describe("overlap with this change > the pull request under review", () => {
  test("the pull request whose head commit is the range head is excluded and named", () => {
    const prs = [pr(7, ["src/a.ts"], { headCommit: SHA_A, headBranch: "feat" }), pr(9, ["src/a.ts"], { headCommit: SHA_B, headBranch: "other" })];
    const self = underReview(prs, { commit: SHA_A, branch: "feat" });
    expect(self).toBe(7);
    const o = computeOverlap(["src/a.ts"], prs, { self });
    expect(o.self).toBe(7);
    expect(o.overlapping.map((x) => x.number)).toEqual([9]);
    expect(o.waves.flatMap((w) => w.pullRequests)).toEqual([7, 9]);
  });

  test("with no pull request under review, self is null and present", () => {
    expect(underReview([], { commit: SHA_A, branch: "feat" })).toBeNull();
    expect(underReview([pr(9, ["x"], { headCommit: SHA_B, headBranch: "other" })], { commit: SHA_A, branch: "feat" })).toBeNull();
    const o = computeOverlap(["src/a.ts"], [], { self: null });
    expect("self" in o).toBe(true);
    expect(o.self).toBeNull();
  });

  test("the head matches by commit when the branch names differ", () => {
    const prs = [pr(7, ["src/a.ts"], { headCommit: SHA_A, headBranch: "renamed-on-github" })];
    expect(underReview(prs, { commit: SHA_A, branch: "local-name" })).toBe(7);
    expect(underReview(prs, { commit: SHA_A, branch: null })).toBe(7);
  });

  test("a fork's pull request that shares the branch name is not excluded", () => {
    const prs = [pr(7, ["src/a.ts"], { headCommit: SHA_B, headBranch: "feat", crossRepository: true })];
    expect(underReview(prs, { commit: SHA_A, branch: "feat" })).toBeNull();
  });

  test("a same-repository head branch is the fallback when no commit matches", () => {
    const prs = [pr(7, ["src/a.ts"], { headCommit: SHA_B, headBranch: "feat", crossRepository: false })];
    expect(underReview(prs, { commit: SHA_A, branch: "feat" })).toBe(7);
    expect(underReview(prs, { commit: SHA_A, branch: null })).toBeNull();
  });

  test("a commit match outranks a branch-name match", () => {
    const prs = [
      pr(5, ["x"], { headCommit: SHA_B, headBranch: "feat", crossRepository: false }),
      pr(8, ["x"], { headCommit: SHA_A, headBranch: "elsewhere", crossRepository: false }),
    ];
    expect(underReview(prs, { commit: SHA_A, branch: "feat" })).toBe(8);
  });

  test("a commit match on a fork's pull request still counts: it is the same commit", () => {
    const prs = [pr(7, ["x"], { headCommit: SHA_C, headBranch: "feat", crossRepository: true })];
    expect(underReview(prs, { commit: SHA_C, branch: null })).toBe(7);
  });

  test("the summary counts the other open pull requests", () => {
    const prs = [pr(7, ["src/a.ts"]), pr(9, ["src/a.ts"]), pr(11, ["docs/x.md"])];
    const o = computeOverlap(["src/a.ts"], prs, { self: 7 });
    expect(o.summary).toBe("1 of 2 other open pull requests touches a file this change touches.");
    const alone = computeOverlap(["src/a.ts"], [pr(7, ["src/a.ts"])], { self: 7 });
    expect(alone.summary).toBe("The file-overlap listing contained no other open pull request.");
    expect(alone.overlapping).toEqual([]);
  });

  test("self is required by the overlap schema", () => {
    const available = (OVERLAP_SCHEMA as { properties: { overlap: { oneOf: Array<{ required: string[] }> } } }).properties.overlap.oneOf[0]!;
    expect(available.required).toContain("self");
  });
});

describe("an edge reason names its shared paths as code (flyingrobots/footprint#66, review round 3)", () => {
  test("a shared path with Markdown characters is a code span in the reason, never bare", () => {
    const o = computeOverlap(["src/**bold**.ts"], [pr(7, ["src/**bold**.ts"]), pr(8, ["src/**bold**.ts"])]);
    const reasons = [...o.conflicts.map((c) => c.reason)];
    expect(reasons.length).toBeGreaterThan(0);
    for (const r of reasons) expect(r).toContain("`src/**bold**.ts`");
  });
});

// flyingrobots/footprint#80: each edge, each overlapping pull request and this change against its
// base carry a git merge-tree result. A clean merge does not separate waves; a conflict does, even
// where the symbol level calls the edge disjoint.
describe("merge results on the overlap (flyingrobots/footprint#80)", () => {
  const clean = { result: "clean" } as const;
  const conflicted = { result: "conflicted", paths: ["g.ts"] } as const;
  const two = [pr(3, ["g.ts"]), pr(4, ["g.ts"])];
  const merges = (edge: unknown, extra: Record<string, unknown> = {}) => ({
    edges: new Map([["3-4", edge]]), overlapping: new Map(), base: clean,
    analysis: { fetch: true, mergesRun: 1, mergeBudget: 300, mergeTimeoutMs: 10000, fetched: 0, fetchBudget: 100, fetchTimeoutMs: 30000 }, ...extra,
  }) as never;

  test("a pair that merges cleanly lands in one wave, though the symbol level is undetermined", () => {
    const o = computeOverlap([], two, { merges: merges(clean) });
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [3, 4] }]);
    expect(o.conflicts[0]!.merge).toEqual(clean);
  });

  test("a pair that conflicts is kept apart", () => {
    const o = computeOverlap([], two, { merges: merges(conflicted) });
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [3] }, { wave: 2, pullRequests: [4] }]);
    expect(o.conflicts[0]!.reason).toContain("conflict");
  });

  test("a symbol-disjoint comparison does not erase a measured text conflict in the report", () => {
    const overlap = computeOverlap([], two, { merges: merges(conflicted) });
    const conflicts = overlap.conflicts.map((edge) => ({
      ...edge, symbolLevel: { level: "symbol-disjoint", files: [] } as const,
    }));
    const report = renderOverlap({ ...overlap, conflicts });
    expect(report).toContain("the edge separates waves");
    expect(report).toContain("disjoint symbols in 1 shared-file comparison");
    expect(report).not.toContain("does not separate waves");
  });

  test("without merge results every edge says the merge was not run, and the waves are as before", () => {
    const o = computeOverlap([], two);
    expect(o.conflicts[0]!.merge).toMatchObject({ result: "unavailable", code: "merge.not_run" });
    expect(o.waves).toEqual([{ wave: 1, pullRequests: [3] }, { wave: 2, pullRequests: [4] }]);
    expect(o.baseMerge).toMatchObject({ result: "unavailable", code: "merge.not_run" });
  });

  test("this change against its base, and against each overlapping pull request, carry a result", () => {
    const o = computeOverlap(["g.ts"], two, { merges: merges(clean, { base: conflicted, overlapping: new Map<number, MergeResult>([[3, clean], [4, conflicted]]) }) });
    expect(o.baseMerge).toEqual(conflicted);
    expect(o.overlapping.map((p) => [p.number, p.merge])).toEqual([[3, clean], [4, conflicted]]);
    expect(o.mergeAnalysis).toMatchObject({ fetch: true, mergesRun: 1 });
  });
});
