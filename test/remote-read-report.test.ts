import { expect, setDefaultTimeout, test } from "bun:test";
import { registryRecord } from "../src/adapters/output.ts";
import { dependencyRegistry } from "../src/adapters/registry.ts";
import { readDependencyRegistry } from "../src/dependency-registry.ts";
import { mergedTarget } from "../src/merged-target.ts";
import { computeOverlap } from "../src/overlap.ts";
import { remoteAllowance } from "../src/remote.ts";
import { renderDependencyRegistry, renderOverlap } from "../src/render.ts";
import { memoryGh } from "./fakes/gh.ts";

setDefaultTimeout(0);

const paths = ["src/a.ts"];
function comparison(count: number) {
  return computeOverlap(paths, Array.from({ length: count }, (_, i) => ({
    number: i + 1, files: paths, title: "Merge train number " + (i + 1), isDraft: false,
  })));
}

async function target(count: number, scanLimited: boolean, missing = false) {
  const allowance = remoteAllowance();
  allowance.finish("tests", "symbols", "patches");
  const entries = Array.from({ length: count }, (_, index) => ({
    commit: index.toString(16).padStart(40, "0"), sharedFiles: paths,
  }));
  const gh = memoryGh({
    allowance, repository: { nameWithOwner: "o/r", url: "https://github.com/o/r" },
    commitPulls: missing ? {} : Object.fromEntries(entries.map(({ commit }) => [commit, []])),
  });
  const merged = await mergedTarget({
    async history() { return { entries, scanLimited }; },
    async hasIntegrationCommit() { throw new Error("No integration to verify"); },
  },
    gh, "a".repeat(40), "b".repeat(40), "main", paths, async () => "main",
  );
  return { merged, usage: allowance.usage() };
}

test.each([[1, 8192], [24, 4000]])("19th merged read keeps history limits with %i peers", async (count, budget) => {
  const { merged, usage } = await target(19, true);
  const md = renderOverlap(comparison(count), budget, merged, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, usage);
  expect(merged.reason?.reason).toContain("No remote reads remained available for merged");
  expect(md).toContain("Git reached its limit for path-matched history");
  expect(md).toMatch(/Merged comparisons \(partial\)|Coverage partial/);
  expect(md).not.toContain("No remote reads remained");
  expect(md.match(/Remote reads/g)).toHaveLength(1);
  expect(md).toContain("18 of 32 used");
  expect(md).toContain("merged 18");
  expect(md.length).toBeLessThanOrEqual(budget);
});

test("a refused lookup alone preserves partial coverage without a second explanation", async () => {
  const { merged, usage } = await target(19, false);
  const md = renderOverlap(comparison(1), 8192, merged, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, usage);
  expect(md).toContain("Coverage partial.");
  expect(md).not.toContain("No remote reads remained");
  expect(md.match(/Remote reads/g)).toHaveLength(1);
});

test("18 merged reads leave the allowance warning absent", async () => {
  const { merged, usage } = await target(18, false);
  expect(merged.status).toBe("complete");
  expect(usage.counts.merged).toBe(18);
  expect(renderOverlap(comparison(1), 8192, merged, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, usage)).not.toContain("Remote reads");
});

test.each([[1, 8192], [24, 4000]])("one failed merged lookup with complete search and %i peers", async (count, budget) => {
  const { merged, usage } = await target(1, false, true);
  const md = renderOverlap(comparison(count), budget, merged, undefined, { status: "available", terms: [] },
    undefined, undefined, undefined, undefined, undefined, usage);
  expect(md.match(/Remote reads/g) ?? []).toHaveLength(1);
  expect(md).toContain("1 of 32 used");
  expect(md).toContain("merged 1");
  expect(md.length).toBeLessThanOrEqual(budget);
});

test.each([[1, 8192], [24, 4000]])("one failed registry lookup without gh and %i peers", async (count, budget) => {
  for (const status of ["disabled", "healthy", "404"]) {
    const allowance = remoteAllowance();
    const registry = status === "disabled" ? null : dependencyRegistry(allowance, async url => {
      if (status === "404") return { code: "registry.http", reason: "HTTP 404" };
      return JSON.stringify(url.endsWith("/1.0.0") ? { name: "example", version: "1.0.0" }
        : { time: { "1.0.0": "2026-02-01T00:00:00Z" } });
    });
    const inputs = {
      dependencies: [{ name: "example", registry: "npm", manifest: "package.json", requested: "1", locked: { version: "1.0.0" } }],
      unavailableManifests: [],
    } as const;
    const evidence = await readDependencyRegistry(inputs, registry);
    const overlap = renderOverlap(comparison(count), budget, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, undefined, allowance.usage());
    const md = renderDependencyRegistry(evidence, 4096) + overlap;
    expect(overlap.length).toBeLessThanOrEqual(budget);
    expect(md.match(/Remote reads/g) ?? []).toHaveLength(status === "404" ? 1 : 0);
    if (status === "404") {
      expect(md).toContain("HTTP 404");
      expect(md).toContain("tests 0, symbols 0, patches 0, merged 0, pulls 0, issues 0, search 0, registry 1");
      expect(md).not.toContain("Some issue evidence");
    }
  }
});

test("failed reads from multiple consumers share one breakdown", async () => {
  const allowance = remoteAllowance();
  const { remote } = memoryGh({ allowance, linkedIssueFailure: { code: "gh.remote_failed", reason: "HTTP 404" } });
  await remote.content("a".repeat(40), "src/a.ts");
  await remote.pullIssueLinks(1);
  await remote.linkedIssues("o/r", [1]);
  await remote.searchOpenIssues("o/r", "src/a.ts");
  const md = renderOverlap(comparison(1), 8192, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, allowance.usage());
  expect(md.match(/Remote reads/g) ?? []).toHaveLength(1);
  expect(md).toContain("tests 0, symbols 1, patches 0, merged 0, pulls 1, issues 1, search 1, registry 0");
});

test("multiple registry refusals retain field status and independent failures", async () => {
  const allowance = remoteAllowance();
  allowance.finish("tests", "symbols", "patches", "merged");
  Array.from({ length: 22 }, () => allowance.tryRead("pulls"));
  Array.from({ length: 4 }, () => allowance.tryRead("issues"));
  Array.from({ length: 4 }, () => allowance.tryRead("search"));
  allowance.finish("pulls", "issues", "search");
  const registry = dependencyRegistry(allowance, async () => ({ code: "registry.http", reason: "HTTP 404" }));
  const evidence = await readDependencyRegistry({
    dependencies: ["first", "second", "third", "fourth"].map(name => ({
      name, registry: "npm" as const, manifest: "package.json", requested: "1", locked: { version: "1.0.0" },
    })), unavailableManifests: [],
  },
    registry,
  );
  const md = renderDependencyRegistry(evidence, 4096) + renderOverlap(comparison(1), 8192, undefined,
    undefined, undefined, undefined, undefined, undefined, undefined, undefined, allowance.usage());
  expect(md.match(/Exact npm release unavailable/g)).toHaveLength(4);
  expect(md).toContain("HTTP 404");
  expect(md).not.toContain("shared budget of");
  expect(md.match(/Remote reads/g)).toHaveLength(1);
  expect(md).toContain("registry 2");
  const wire = registryRecord("base..head", evidence).packages[3]?.limitations[0];
  expect(wire?.reason).toContain("shared budget of 32 remote reads");
  expect(wire).not.toHaveProperty("sharedAllowance");
});

test.each([
  { count: 1, budget: 16384, diagnostic: "head missing" },
  { count: 24, budget: 4000, diagnostic: "Symbol overlap undetermined" },
])("patch and symbol refusals keep other evidence with $count peers", ({ count, budget, diagnostic }) => {
  const allowance = remoteAllowance();
  Array.from({ length: 33 }, () => allowance.tryRead("symbols"));
  const overlap = comparison(count);
  const peer = { ...overlap, overlapping: overlap.overlapping.map(p => ({ ...p, symbolLevel: {
    level: "undetermined" as const, files: [{ path: "src/a.ts", level: "undetermined" as const,
      code: "gh.budget_spent" as const, reason: "No remote reads remained available for symbols.; locally: head missing" }],
  } })) };
  const patches = {
    requestLimit: 8, requestsAttempted: 2, listingTruncated: false, waveSubject: null, possibleSubjects: [],
    maxPatchBytes: 1024, scanned: [], hits: [], unavailable: [
      { number: 1, code: "gh.remote_budget_spent", reason: "No remote reads remained available for patches." },
      { number: 2, code: "gh.pull_patch_request_budget", reason: "Patch request cap reached" },
    ],
  };
  const md = renderOverlap(peer, budget, undefined, undefined, undefined, undefined, undefined,
    patches, undefined, undefined, allowance.usage());
  expect(md).not.toMatch(/No remote reads remained|gh\.(?:remote_)?budget_spent/);
  expect(md.match(/Remote reads/g)).toHaveLength(1);
  expect(md).toContain("Patch request cap reached");
  expect(md).toContain(diagnostic);
});
