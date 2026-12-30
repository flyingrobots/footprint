import { expect, setDefaultTimeout, test } from "bun:test";
import Ajv2020 from "ajv/dist/2020.js";
import { overlapRecord, OVERLAP_SCHEMA, OVERLAP_TYPE } from "../src/adapters/output.ts";
import { computeOverlap, type RangeHead } from "../src/overlap.ts";
import { listOpenPullRequests, pinHead, pullContext, pullSource, rangeBranch, type ListedPullRequest } from "../src/pulls.ts";
import { renderOverlap } from "../src/render.ts";
import { memoryGh } from "./fakes/gh.ts";
import { memoryGitIdentity } from "./fakes/git-identity.ts";

setDefaultTimeout(0);

function listed(number: number, headBranch: string, baseBranch: string, crossRepository = false): ListedPullRequest {
  return {
    number,
    title: "Pull request " + number,
    isDraft: false,
    headCommit: number.toString(16).padStart(40, "0"),
    headBranch,
    baseBranch,
    crossRepository,
  };
}

async function overlapFor(
  evaluated: number | RangeHead,
  rows: readonly ListedPullRequest[],
  limit?: number,
  latest: readonly ListedPullRequest[] = rows,
) {
  const result = await listOpenPullRequests(memoryGh({
    listings: [rows, latest],
    files: Object.fromEntries(rows.map((row) => [row.number, []])),
  }), limit);
  if ("code" in result) throw Error(result.reason);
  const context = typeof evaluated === "number" ? { self: evaluated } : pullContext(result, evaluated);
  return computeOverlap([], result.pullRequests, { ...context, limit: result.limit });
}

test("a three-deep stack reports both directions and the unlisted base branch", async () => {
  const overlap = await overlapFor(8, [
    listed(9, "top", "middle"),
    listed(7, "bottom", "main"),
    listed(8, "middle", "bottom"),
  ]);

  expect(overlap.stack).toEqual({
    below: [7],
    above: [{ number: 9, parent: 8 }],
    aboveUnconfirmed: false,
    truncated: false,
    base: { branch: "main", match: "none" },
    cycleAt: null,
  });

  const validate = new Ajv2020({ strict: false }).compile(OVERLAP_SCHEMA);
  expect(validate({
    t: 1, seq: 2, run: "r", _schema: OVERLAP_TYPE,
    ...overlapRecord("base...head", overlap, { status: "unavailable", mergeBase: null, targetCommit: null, targetRef: "base", targetBranch: null, repository: null, pullRequests: [], reason: { code: "git.target_merge_base", reason: "unresolved" } }),
  })).toBe(true);

  const opening = renderOverlap(overlap).split("<details>", 1)[0];
  expect(opening).toContain("⏳ Waits on #7");
  expect(opening).toContain("🧱 Stacked");
  expect(opening).toContain("#9");
  expect(opening).not.toContain("`main` has no open pull request");
});

test("the stack walk reports cycles without listing the current pull request as a dependency", async () => {
  const overlap = await overlapFor(7, [
    listed(7, "alpha", "beta"),
    listed(8, "beta", "alpha"),
  ]);

  expect(overlap.stack).toEqual({
    below: [8],
    above: [],
    aboveUnconfirmed: false,
    truncated: false,
    base: null,
    cycleAt: 7,
  });
  expect(renderOverlap(overlap)).toContain("cycle at #7");
});

test("a fork branch with the same name cannot act as another pull request's base", async () => {
  const rows = [
    listed(7, "shared", "main", true),
    listed(8, "next", "shared"),
    listed(9, "same-repo", "main"),
    listed(10, "fork-child", "same-repo", true),
  ];

  const target = await overlapFor(8, rows);
  expect(target.stack).toEqual({
    below: [],
    above: [],
    aboveUnconfirmed: false,
    truncated: false,
    base: { branch: "shared", match: "none" },
    cycleAt: null,
  });

  expect((await overlapFor(7, rows)).stack?.above).toEqual([]);
  expect((await overlapFor(9, rows)).stack?.above).toEqual([{ number: 10, parent: 9 }]);
  expect((await overlapFor(10, rows)).stack?.below).toEqual([9]);
});

test("multiple observed parents leave a base ambiguous", async () => {
  const overlap = await overlapFor(9, [
    listed(7, "shared", "main"),
    listed(8, "shared", "release"),
    listed(9, "top", "shared"),
  ]);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "shared", match: "ambiguous" });
});

test("a listing at its limit leaves an unmatched base unconfirmed", async () => {
  const overlap = await overlapFor(9, [listed(9, "top", "finding-base")], 1);
  expect(overlap.stack?.base).toEqual({ branch: "finding-base", match: "unconfirmed" });
});

test("seeded branch graphs terminate without repeating pull requests", async () => {
  let seed = 601;
  const size = 30;
  for (let sample = 0; sample < 20; sample += 1) {
    const rows = Array.from({ length: size }, (_, index) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const parent = seed % (size + 1);
      const base = parent === size ? "main" : "topic-" + parent;
      return listed(index + 1, "topic-" + index, base);
    });
    const self = sample + 1;
    const overlap = await overlapFor(self, rows);
    const reversed = await overlapFor(self, [...rows].reverse());
    expect(overlap.stack).toEqual(reversed.stack);
    const related = [...(overlap.stack?.below ?? []), ...(overlap.stack?.above ?? []).map((node) => node.number)];
    expect(overlap.stack).toBeDefined();
    expect(related).not.toContain(self);
    expect(new Set(related).size).toBe(related.length);
  }
});

test("a matching head with no repository identity leaves the base unconfirmed", async () => {
  const { crossRepository: _unknown, ...legacy } = listed(7, "possible-parent", "main");
  const overlap = await overlapFor(8, [legacy, listed(8, "child", "possible-parent")]);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "possible-parent", match: "unconfirmed" });
  expect(renderOverlap(overlap)).not.toContain("⏳ Waits on");
});

test("a known branch cannot establish a parent when a same-name candidate has unknown identity", async () => {
  const { crossRepository: _unknown, ...other } = listed(8, "shared", "release");
  const rows = [listed(7, "shared", "main"), other, listed(9, "next", "shared")];
  const overlap = await overlapFor(9, rows);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "shared", match: "unconfirmed" });
  expect((await overlapFor(7, rows)).stack?.above).toEqual([]);
  expect(renderOverlap(overlap)).not.toContain("⏳ Waits on");
});

test("a branch ref disambiguates pull requests with the same head commit", async () => {
  const current = listed(8, "current", "parent");
  const rows = [
    { ...listed(7, "forked", "main", true), headCommit: current.headCommit },
    current,
    listed(9, "parent", "main"),
  ];
  const head = { branch: "current", commit: current.headCommit ?? null };
  const overlap = await overlapFor(head, rows);
  expect(overlap.self).toBe(8);
  expect(overlap.stack?.below).toEqual([9]);
  expect(renderOverlap(overlap)).toContain("⏳ Waits on #9");

  const detached = await overlapFor({ ...head, branch: null }, rows);
  expect(detached.stack).toBeNull();
  expect(renderOverlap(detached)).toContain("could not identify a unique open pull request for the stack");
});

test("the latest listing supplies the base branches when a pull request is retargeted", async () => {
  const old = listed(8, "current", "parent");
  const parent = listed(7, "parent", "main");
  const head = { branch: "current", commit: old.headCommit ?? null };
  const overlap = await overlapFor(head, [parent, old], undefined, [
    parent, { ...old, baseBranch: "release" },
  ]);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "release", match: "none" });
  expect(renderOverlap(overlap)).not.toContain("⏳ Waits on");
});

test("the report names unavailable base metadata for a matched pull request", async () => {
  const { baseBranch: _unknown, ...unknownBase } = listed(8, "current", "main");
  const overlap = await overlapFor(8, [unknownBase]);
  expect(overlap.stack?.base).toBeNull();
  expect(renderOverlap(overlap)).toContain("GitHub did not report the stack's base branch");
});

test("file-overlap waves explain where stack prerequisites take precedence", () => {
  const rows = [listed(7, "child", "parent"), listed(9, "parent", "main")];
  const overlap = computeOverlap(["x.ts"], rows.map((row) => ({ ...row, files: ["x.ts"] })), { self: 7 });
  const report = renderOverlap(overlap);
  expect(report).toContain("⏳ Waits on #9");
  expect(report).toContain("File-overlap waves");
  expect(report).toContain("Follow the stack prerequisites before applying the file-overlap waves.");
});

test("stack prerequisites without a waves fold do not point at file-overlap waves (flyingrobots/footprint#295)", () => {
  const overlap = computeOverlap(["x.ts"], [{ ...listed(7, "child", "parent"), files: ["x.ts"] }, { ...listed(9, "parent", "main"), files: null }], { self: 7 });
  expect(overlap.waves).toEqual([{ wave: 1, pullRequests: [7] }]);
  expect(overlap.stack?.below).toEqual([9]);
  const report = renderOverlap(overlap);
  expect(report).toContain("⏳ Waits on #9");
  expect(report).not.toContain("file-overlap waves");
  expect(report).toContain("Follow the stack prerequisites.");
});

test("an unnamed same-repository head leaves a known branch candidate unconfirmed", async () => {
  const { headBranch: _unknown, ...other } = listed(8, "unnamed", "release");
  const rows = [listed(7, "shared", "main"), other, listed(9, "next", "shared")];
  const overlap = await overlapFor(9, rows);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base).toEqual({ branch: "shared", match: "unconfirmed" });
  expect((await overlapFor(7, rows)).stack?.above).toEqual([]);
});

test("a bounded listing cannot confirm a unique base branch candidate", async () => {
  const rows = [listed(7, "shared", "main"), listed(9, "next", "shared")];
  const overlap = await overlapFor(9, rows, 2);
  expect(overlap.stack?.below).toEqual([]);
  expect(overlap.stack?.base?.match).toBe("unconfirmed");
});

test("file-overlap waves distinguish an unresolved base and a cycle from verified prerequisites", () => {
  const claims = [
    listed(7, "child", "parent"),
    listed(8, "parent", "main"),
    listed(9, "parent", "release"),
  ];
  const unresolved = computeOverlap(["x.ts"], claims.map((row) => ({ ...row, files: ["x.ts"] })), { self: 7 });
  const unresolvedReport = renderOverlap(unresolved);
  expect(unresolvedReport).toContain("File-overlap waves");
  expect(unresolvedReport).toContain("Stack order is unconfirmed.");

  const cycle = [listed(7, "alpha", "beta"), listed(8, "beta", "alpha")];
  const cyclic = computeOverlap(["x.ts"], cycle.map((row) => ({ ...row, files: ["x.ts"] })), { self: 7 });
  const cyclicReport = renderOverlap(cyclic);
  expect(cyclicReport).toContain("The cycle leaves stack order unresolved.");
  expect(cyclicReport).not.toContain("Follow the stack prerequisites");
});

test("a verified same-repository branch resolves a commit tie with a known fork", async () => {
  const local = listed(8, "shared", "release");
  const fork = { ...listed(7, "shared", "main", true), headCommit: local.headCommit };
  const overlap = await overlapFor({ branch: "shared", commit: local.headCommit ?? null }, [fork, local]);
  expect(overlap.self).toBe(8);
  expect(overlap.stack?.base?.branch).toBe("release");

  const { crossRepository: _unknown, ...unverified } = fork;
  expect((await overlapFor({ branch: "shared", commit: local.headCommit ?? null }, [unverified, local])).stack).toBeNull();
});

test("an unknown same-name peer leaves a branch-only stack attribution unconfirmed", async () => {
  const current = listed(8, "current", "main");
  const { crossRepository: _unknown, ...unverified } = listed(7, "current", "release");
  const overlap = await overlapFor({ branch: "current", commit: "f".repeat(40) }, [current, unverified]);
  expect(overlap.self).toBe(8);
  expect(overlap.stack).toBeNull();
});

test("a newer stack observation does not contradict the earlier file-overlap count", async () => {
  const current = listed(8, "current", "main");
  const child = listed(9, "child", "current");
  const head = { branch: "current", commit: current.headCommit ?? null };
  const overlap = await overlapFor(head, [current], undefined, [current, child]);
  expect(overlap.stack?.above).toEqual([{ number: 9, parent: 8 }]);
  expect(renderOverlap(overlap)).toContain("The file-overlap listing contained no other open pull request.");
});

test("a pull request targeting a shared head is visible as an unconfirmed descendant", async () => {
  const rows = [listed(7, "shared", "main"), listed(8, "shared", "release"), listed(9, "top", "shared")];
  const overlap = await overlapFor(7, rows);
  expect(overlap.stack?.above).toEqual([]);
  expect(overlap.stack?.aboveUnconfirmed).toBe(true);
  expect(renderOverlap(overlap)).toContain("Listed pull requests target this head branch, with their stack parent unconfirmed.");
});

const repository = { nameWithOwner: "upstream/project", url: "https://github.com/upstream/project" };
const sameRepoOrigin = { name: "origin", url: repository.url };
const upstream = { name: "upstream", url: "git@github.com:upstream/project.git" };
const forkOrigin = { name: "origin", url: "https://github.com/fork/project" };

async function pullContextFor(
  ref: string,
  git: ReturnType<typeof memoryGitIdentity>,
  rows: readonly ListedPullRequest[],
  afterPin?: () => void,
) {
  const gh = memoryGh({ repository, listings: [rows] });
  const pinned = await pinHead(git, ref);
  afterPin?.();
  const pulls = await listOpenPullRequests(gh);
  if ("code" in pulls) throw Error(pulls.reason);
  const source = await pullSource(gh, git);
  const branch = await rangeBranch(pinned.symbolic, source, git);
  return pullContext(pulls, { commit: pinned.commit, ...branch });
}

test("qualified local and tracking refs disambiguate equal heads in the listed repository", async () => {
  const current = listed(8, "current", "main");
  const commit = current.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const other = { ...listed(7, "other", "main"), headCommit: commit };
  const local = { kind: "local", ref: "refs/heads/current", branch: "current" } as const;
  const remote = { kind: "tracking", ref: "refs/remotes/origin/current" } as const;
  const git = memoryGitIdentity({
    refs: { current: local, [local.ref]: local, "origin/current": remote, [remote.ref]: remote },
    commits: { [local.ref]: commit, [remote.ref]: commit },
    trackingBranches: { [remote.ref]: { kind: "mapped", remote: "origin", branch: "current" } },
    remotes: [sameRepoOrigin],
  });
  for (const ref of ["current", local.ref, "origin/current", remote.ref]) {
    expect(await pullContextFor(ref, git, [other, current])).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
  }
});

test("a fork remote cannot identify a same-repository pull request by branch name", async () => {
  const current = listed(8, "current", "main");
  const commit = current.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const other = { ...listed(7, "review/current", "main"), headCommit: commit };
  const fork = { kind: "tracking", ref: "refs/remotes/origin/current" } as const;
  const canonical = { kind: "other", ref: "refs/review/upstream/current" } as const;
  const git = memoryGitIdentity({
    refs: { [fork.ref]: fork, [canonical.ref]: canonical },
    commits: { [fork.ref]: "f".repeat(40), [canonical.ref]: commit },
    trackingBranches: { [fork.ref]: { kind: "mapped", remote: "origin", branch: "current" }, [canonical.ref]: { kind: "mapped", remote: "upstream", branch: "current" } },
    remotes: [forkOrigin, upstream],
  });
  expect(await pullContextFor(fork.ref, git, [other, current])).toEqual({ self: null, stack: null });
  expect(await pullContextFor(canonical.ref, git, [other, current])).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
});

test("the stack and Draft badge are withheld when the pinned commit contradicts its tracking branch", async () => {
  const stale = { ...listed(7, "other", "main"), isDraft: true };
  const commit = stale.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const remote = { kind: "tracking", ref: "refs/remotes/upstream/current" } as const;
  const git = memoryGitIdentity({ refs: { [remote.ref]: remote }, commits: { [remote.ref]: commit, [commit]: commit },
    trackingBranches: { [remote.ref]: { kind: "mapped", remote: "upstream", branch: "current" } }, remotes: [upstream] });
  expect(await pullContextFor(remote.ref, git, [stale, listed(8, "current", "main")])).toEqual({ self: 7, stack: null });
  expect(await pullContextFor(remote.ref, git, [{ ...stale, headBranch: "current" }])).toMatchObject({ self: 7, draft: true });
  expect(await pullContextFor(commit, git, [stale])).toMatchObject({ self: 7, draft: true });
});

test("a local alias uses its configured upstream when the commit confirms it", async () => {
  const current = listed(8, "current", "main");
  const commit = current.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const other = { ...listed(7, "other", "main"), headCommit: commit };
  const alias = { kind: "local", ref: "refs/heads/inspect", branch: "inspect" } as const;
  const git = memoryGitIdentity({
    refs: { HEAD: alias },
    commits: { [alias.ref]: commit },
    tracking: { inspect: { kind: "configured", remote: "upstream", upstreamBranch: "current" } },
    remotes: [forkOrigin, upstream],
  });
  expect(await pullContextFor("HEAD", git, [other, current])).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
  expect(await pullContextFor("HEAD", git, [{ ...other, headBranch: "inspect" }, current])).toEqual({ self: 7, stack: null });
});

test("a published local name and its configured base can identify different pull requests", async () => {
  const feature = listed(8, "feature", "main");
  const commit = feature.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const base = listed(7, "main", "release");
  const local = { kind: "local", ref: "refs/heads/feature", branch: "feature" } as const;
  const git = memoryGitIdentity({
    refs: { feature: local },
    commits: { [local.ref]: commit },
    tracking: { feature: { kind: "configured", remote: "upstream", upstreamBranch: "main" } },
    remotes: [upstream],
  });
  expect(await pullContextFor("feature", git, [base, feature])).toMatchObject({
    self: 8, stack: { below: [7], base: { branch: "release" } },
  });
  expect(await pullContextFor("feature", git, [base])).toEqual({ self: null, stack: null });
});

test("a checkout after pinning HEAD leaves the evaluated pull request unchanged", async () => {
  const current = listed(8, "current", "main");
  const commit = current.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const other = { ...listed(7, "different", "main"), headCommit: commit };
  const original = { kind: "local", ref: "refs/heads/current", branch: "current" } as const;
  const replacement = { kind: "local", ref: "refs/heads/different", branch: "different" } as const;
  let head: typeof original | typeof replacement = original;
  const contents = memoryGitIdentity({
    commits: { [original.ref]: commit, [replacement.ref]: commit },
    remotes: [sameRepoOrigin],
  });
  const git = { ...contents, symbolicRef: async () => head };
  const context = await pullContextFor("HEAD", git, [other, current], () => { head = replacement; });
  expect(context).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
});

test("an unavailable upstream read leaves only commit evidence to identify a pull request", async () => {
  const feature = listed(8, "feature", "main");
  const commit = feature.headCommit;
  if (commit === undefined) throw Error("fixture must have a head commit");
  const ref = { kind: "local", ref: "refs/heads/feature", branch: "feature" } as const;
  const git = memoryGitIdentity({
    refs: { HEAD: ref },
    commits: { [ref.ref]: commit },
    tracking: { feature: { kind: "unavailable" } },
    remotes: [sameRepoOrigin],
  });
  expect(await pullContextFor("HEAD", git, [{ ...feature, headCommit: "f".repeat(40) }])).toEqual({ self: null, stack: null });
  expect(await pullContextFor("HEAD", git, [feature])).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
});

test("a fetch destination under local heads identifies its mapped branch", async () => {
  const name = { kind: "local", ref: "refs/heads/cached", branch: "cached" } as const;
  const git = memoryGitIdentity({
    refs: { cached: name },
    commits: { [name.ref]: "f".repeat(40) },
    remotes: [sameRepoOrigin],
    trackingBranches: { [name.ref]: { kind: "mapped", remote: "origin", branch: "release" } },
  });
  const rows = [listed(7, "cached", "other"), listed(8, "release", "main")];
  expect(await pullContextFor("cached", git, rows)).toMatchObject({ self: 8, stack: { base: { branch: "main" } } });
  const ambiguous = { ...git, trackingBranch: async () => ({ kind: "unconfirmed" } as const) };
  expect(await pullContextFor("cached", ambiguous, rows)).toEqual({ self: null, stack: null });
});

function crowdedStack(parentBase: string, selfBase: string, padding?: number) {
  const files = ["src/Writer.ts"];
  const pulls = Array.from({ length: 51 }, (_, i) => {
    const number = i + 1;
    const base = number === 51 ? selfBase : number === 50 ? parentBase : "main";
    return { ...listed(number, "pr-" + number, base), title: "Merge train number " + number, files };
  });
  if (padding !== undefined) {
    const missing = { ...listed(52, "pr-52", "main"), files: null };
    const peers = pulls.map(p => p.number === 1 ? { ...p, title: p.title + "X".repeat(padding) } : p);
    return computeOverlap(files, [...peers, missing], { self: 51 });
  }
  return computeOverlap(files, pulls, { self: 51 });
}

test("a redundant stack badge cannot crowd out missing file coverage (#301)", () => {
  for (const padding of [10, 12, 0, 1]) {
    const md = renderOverlap(crowdedStack("main", "pr-50", padding), 4000);
    expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
    expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
    expect(md).toContain("⏳ Waits on #50");
    expect(md).toContain("1 unknown file list.");
    if (padding <= 1) expect(md).toContain("🧱 Stacked");
    expect(md.length).toBeLessThanOrEqual(4000);
  }
});

test("the optional wave fold cannot displace shared source paths (#301)", () => {
  const files = ["src/a.ts", "src/" + "a/".repeat(40) + "z.ts"];
  const overlap = computeOverlap(files, [
    { ...listed(1, "child", "parent"), files: null },
    { ...listed(2, "parent", "main"), files },
  ], { self: 1 });
  const clean = { ...overlap, overlapping: overlap.overlapping.map(p => ({ ...p, merge: { result: "clean" } as const })) };
  for (const budget of [350, 400, 600]) {
    const md = renderOverlap(clean, budget);
    const row = md.split("\n").find(line => line.startsWith("- **#2**"));
    for (const path of files) expect(row).toContain(path);
    expect(md).toContain("1 unknown file list.");
    expect(md).toContain("⏳ Waits on #2");
    if (budget === 600) expect(md).toContain("Overlap among other PRs");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("the compact opening names an omitted prerequisite without displacing comparisons (#301)", () => {
  const overlap = crowdedStack("main", "pr-50");
  for (const budget of [4000, 3983, 3970]) {
    const md = renderOverlap(overlap, budget);
    expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
    expect(md).toContain("13 more pull requests omitted (13 with shared source files).");
    const opening = md.split("- **#1**")[0] ?? "";
    expect(opening).toContain("⏳ Waits on #50");
    if (budget >= 3983) expect(opening).toContain("🧱 Stacked");
    expect(md.length).toBeLessThanOrEqual(budget);
  }
});

test("compact badges leave room for incomplete reviewer coverage on the same prefix (#301)", () => {
  const md = renderOverlap(crowdedStack("main", "pr-50"), 4000, undefined, undefined, undefined, {
    ownership: { status: "missing", base: "a".repeat(40) },
    pulls: [{ number: 1, relations: ["overlapping"], author: "author", requestedReviewers: [],
      reviewersTruncated: true, declaredOwners: [] }],
  });
  expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
  expect(md).toContain("⏳ Waits on #50");
  expect(md).toContain("🧱 Stacked");
  expect(md).toContain("Roles incomplete.");
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("a compact stack cycle identifies the repeated PR without asserting an order (#301)", () => {
  const md = renderOverlap(crowdedStack("pr-51", "pr-50"), 4000);
  expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
  expect(md.split("- **#1**")[0]).toContain("cycle at #51");
  expect(md).not.toContain("Waits on");
  expect(md).not.toContain("Stacked");
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("compact descendant-only stacks show the link without a prerequisite (#301)", () => {
  const md = renderOverlap(crowdedStack("pr-51", "main"), 4000);
  expect(md.match(/^- \*\*#/gm)).toHaveLength(37);
  expect(md).toContain("🧱 Stacked");
  expect(md).not.toContain("Waits on");
  expect(md.length).toBeLessThanOrEqual(4000);
});

test("compact overlap keeps the nearest prerequisite and unresolved stack evidence (#301)", () => {
  const pulls = [listed(7, "child", "parent"), listed(9, "parent", "main")].map(row =>
    ({ ...row, title: "Long title ".repeat(20), files: ["x.ts"] }));
  const child = computeOverlap(["x.ts"], pulls, { self: 7 });
  const report = renderOverlap(child, 2000);
  expect(report).toContain("⏳ Waits on #9");
  expect(report).toContain("Follow the stack prerequisites");
  expect(report.length).toBeLessThanOrEqual(2000);
  const cycle = computeOverlap(["x.ts"], pulls.map(p =>
    p.number === 9 ? { ...p, baseBranch: "child" } : p), { self: 7 });
  const unresolved = renderOverlap(cycle, 2000);
  expect(unresolved).toContain("cycle");
  expect(unresolved).not.toContain("Waits on");
});
