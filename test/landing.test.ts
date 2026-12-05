// The landing plan: pure derivation over a changed-file list and the text of the documents a
// repository already uses to declare how a change lands. No network, no git: the fixture
// repositories under test/fixtures/landing/ carry the documents and a changed-file list.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  declaredSteps,
  guardsIn,
  landingPlan,
  readLandingDocs,
  type Landing,
} from "../src/landing.ts";
import { renderLanding } from "../src/render.ts";
import { parseNumstat } from "../src/footprint.ts";
import { memoryFiles } from "./fakes/system.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const FIXTURES = resolve(import.meta.dir, "fixtures/landing");

test("contract evidence lists matching changed paths including the destination of a rename", () => {
  const names = [
    "schemas/contracts/topic.json", "packages/ui/schemas/topic.json",
    "config/event.schema.json", "openapi.json", "docs/openapi.yaml", "api/openapi.yml",
    "proto/topic.proto", "src/api.graphql", "packages/example/.env.example",
  ];
  const controls = ["config/settings.json", "schemas/package-lock.json", "tests/fixtures/sample.proto",
    "testdata/schemas/record.json", "docs/guide.md", "src/not-openapi.yaml", "examples/.env.local"];
  const rename = parseNumstat("1\t0\t\0schemas/old.json\0schemas/new.json\0");
  const landing = landingPlan([...names, ...controls, ...rename.map(({ path }) => path)], []);
  expect(landing.before_merge.items).toContainEqual({
    kind: "contract", paths: [...names, "schemas/new.json"],
    says: expect.stringContaining("check compatibility"),
  });
  expect(landing.before_merge.guards).toEqual([]);
  expect(renderLanding(landing)).toContain("**Contract paths**");
  expect(renderLanding(landing)).not.toContain("schemas/old.json");
  expect(landingPlan(controls, []).before_merge.items.some(({ kind }) => kind === "contract")).toBe(false);
});

function fixtureFiles(dir: string) {
  return memoryFiles(Object.fromEntries(["AGENTS.md", "RELEASE.md"].flatMap((file) => {
    const path = join(dir, file);
    return existsSync(path) ? [[path, readFileSync(path, "utf8")]] : [];
  })));
}

async function fixture(name: string): Promise<Landing> {
  const dir = join(FIXTURES, name);
  const paths = readFileSync(join(dir, "changed-files.txt"), "utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  return landingPlan(paths, await readLandingDocs(fixtureFiles(dir), dir));
}

describe("after merge: steps read from the repository's own documents", () => {
  test("a repository with a RELEASE.md yields its steps, each citing file and heading", async () => {
    const l = await fixture("with-release");
    expect(l.after_merge.declared).toBe(true);
    expect(l.after_merge.nothing_to_do).toBe(false);
    expect(l.after_merge.steps).toEqual([
      { step: "Update both changelogs.", file: "RELEASE.md", heading: "Release" },
      { step: "Bump the version in `package.json`.", file: "RELEASE.md", heading: "Release" },
      { step: "Tag the commit and push the tag.", file: "RELEASE.md", heading: "Release" },
      { step: "Create the GitHub release from the tag.", file: "RELEASE.md", heading: "Afterwards" },
      { step: "Confirm `sync-agents --check` is clean.", file: "RELEASE.md", heading: "Afterwards" },
    ]);
    expect(l.after_merge.read.find((r) => r.file === "RELEASE.md")).toMatchObject({ present: true });
    expect(l.after_merge.read.find((r) => r.file === "AGENTS.md")).toMatchObject({ present: true, headings: [] });
    expect(l.after_merge.statement).toContain("RELEASE.md");
  });

  test("a heading is never a step, and neither is a line in a fenced code block", async () => {
    const text = readFileSync(join(FIXTURES, "with-release/RELEASE.md"), "utf8");
    const steps = declaredSteps("RELEASE.md", text).map((s) => s.step);
    expect(steps).not.toContain("Release");
    expect(steps).not.toContain("Afterwards");
    expect(steps.some((s) => s.includes("bun run release"))).toBe(false);
    expect(steps.some((s) => s.includes("not a landing section"))).toBe(false);
  });

  test("no RELEASE.md and an AGENTS.md with no landing section is a stated fallback", async () => {
    const l = await fixture("no-release");
    expect(l.after_merge.declared).toBe(false);
    expect(l.after_merge.steps).toEqual([]);
    expect(l.after_merge.nothing_to_do).toBe(false);
    expect(l.after_merge.statement).toMatch(/`RELEASE\.md` is absent/);
    expect(l.after_merge.statement).toMatch(/AGENTS\.md/);
    expect(l.after_merge.statement).toMatch(/states none rather than inventing/);
  });

  test("an empty RELEASE.md, and a landing heading with nothing under it, declare nothing", async () => {
    const l = await fixture("empty-release");
    expect(l.after_merge.declared).toBe(false);
    expect(l.after_merge.steps).toEqual([]);
    expect(l.after_merge.read.find((r) => r.file === "RELEASE.md")).toMatchObject({ present: true, headings: [] });
    expect(l.after_merge.read.find((r) => r.file === "AGENTS.md")).toMatchObject({ present: true, headings: ["Releasing"] });
    expect(l.after_merge.statement).toMatch(/states none rather than inventing/);
  });

  test("a documentation-only change says nothing to do after merge, plainly", async () => {
    const l = await fixture("docs-only");
    expect(l.after_merge.nothing_to_do).toBe(true);
    expect(l.after_merge.statement.toLowerCase()).toContain("nothing to do after merge");
    expect(l.after_merge.steps).toEqual([]);
    expect(l.after_merge.read.find((r) => r.file === "RELEASE.md")?.headings).toEqual(["Release", "Afterwards"]);
  });

  test("a range that changes no file says nothing to do after merge", async () => {
    const dir = join(FIXTURES, "with-release");
    const l = landingPlan([], await readLandingDocs(fixtureFiles(dir), dir));
    expect(l.after_merge.nothing_to_do).toBe(true);
    expect(l.after_merge.statement.toLowerCase()).toContain("nothing to do after merge");
  });
});

describe("before merge: the guard rule is path patterns, computed", () => {
  test("a source change with no migration, flag or version entry is unguarded", async () => {
    const l = await fixture("no-release");
    expect(l.before_merge.unguarded).toBe(true);
    expect(l.before_merge.guards).toEqual([]);
    expect(l.before_merge.unguarded_because).toMatch(/migration/);
    expect(l.before_merge.unguarded_because).toMatch(/flag/);
  });

  test("a changelog entry among the changed files satisfies the guard rule", async () => {
    const l = await fixture("with-release");
    expect(l.before_merge.unguarded).toBe(false);
    expect(l.before_merge.guards).toEqual([{ path: "CHANGELOG.md", kind: "version" }]);
  });

  test("a change touching no source file is not unguarded, because nothing needs a guard", async () => {
    const l = await fixture("docs-only");
    expect(l.before_merge.unguarded).toBe(false);
    expect(l.before_merge.unguarded_because).toMatch(/no source file/);
  });

  test("guardsIn classifies migrations, flags and version entries by path", async () => {
    expect(guardsIn(["db/migrations/0003_add_index.sql"])).toEqual([{ path: "db/migrations/0003_add_index.sql", kind: "migration" }]);
    expect(guardsIn(["migrations/0001_init.ts"])).toEqual([{ path: "migrations/0001_init.ts", kind: "migration" }]);
    expect(guardsIn(["src/flags/checkout.ts"])).toEqual([{ path: "src/flags/checkout.ts", kind: "flag" }]);
    expect(guardsIn(["config/feature-flags.yaml"])).toEqual([{ path: "config/feature-flags.yaml", kind: "flag" }]);
    expect(guardsIn(["CHANGELOG.md"])).toEqual([{ path: "CHANGELOG.md", kind: "version" }]);
    expect(guardsIn(["package.json"])).toEqual([{ path: "package.json", kind: "version" }]);
    expect(guardsIn(["src/app.ts", "docs/README.md"])).toEqual([]);
  });

  test("a migration in the diff is named with its ordering constraint", async () => {
    const l = await fixture("with-migration");
    const item = l.before_merge.items.find((i) => i.kind === "migration");
    expect(item?.paths).toEqual(["db/migrations/0003_add_index.sql"]);
    expect(item?.says).toContain("db/migrations/0003_add_index.sql");
    expect(item?.says.toLowerCase()).toContain("order");
    expect(l.before_merge.unguarded).toBe(false);
  });

  test("a manifest changed with no lockfile beside it is an artifact to regenerate", async () => {
    const l = landingPlan(["package.json", "src/app.ts"], []);
    const item = l.before_merge.items.find((i) => i.kind === "regenerate");
    expect(item?.paths).toEqual(["package.json"]);
    expect(item?.says).toContain("package.json");
    expect(landingPlan(["package.json", "bun.lock", "src/app.ts"], []).before_merge.items.some((i) => i.kind === "regenerate")).toBe(false);
  });

  test("generated files in the diff are reported as generated, not judged", async () => {
    const l = landingPlan(["dist/bundle.js", "src/app.ts", "CHANGELOG.md"], []);
    const item = l.before_merge.items.find((i) => i.kind === "generated");
    expect(item?.paths).toEqual(["dist/bundle.js"]);
  });
});

describe("the two --human sections", () => {
  test("a missing path-pattern guard is a NOTE without an empty after-merge section", async () => {
    const md = renderLanding(await fixture("no-release"));
    expect(md).toContain("## Landing");
    expect(md).not.toContain("### After merge");
    expect(md.split("<details>", 1)[0]).toContain("> [!NOTE]\n> 1 source file changed and no changed file is a migration");
    expect(md).not.toContain("> [!WARNING]");
  });

  test("a failed landing-file read remains visible without declared steps", async () => {
    const docs = await readLandingDocs(memoryFiles({ "/r/RELEASE.md": null }), "/r");
    const report = renderLanding(landingPlan(["src/app.ts"], docs));
    expect(report).toContain("Could not read `RELEASE.md`");
    expect(report).not.toContain("### After merge");
  });

  test("a migration ordering WARNING appears before the fold", async () => {
    const md = renderLanding(await fixture("with-migration"));
    expect(md.split("<details>", 1)[0]).toMatch(/^> \[!WARNING\]\n> .*`db\/migrations\/0003_add_index.sql`.*confirm the migration is applied before the code/m);
    expect(md).not.toContain("> [!NOTE]");
  });

  test("a manifest without its lockfile is named in a WARNING", () => {
    const md = renderLanding(landingPlan(["src/app.ts", "package.json"], []));
    expect(md.split("<details>", 1)[0]).toMatch(/^> \[!WARNING\]\n> .*`package.json` changed and no lockfile is in this change/m);
    expect(md).not.toContain("> [!NOTE]");
  });

  test("the Landing renderer can display its NOTE and WARNING together outside the fold", async () => {
    const sourceOnly = await fixture("no-release");
    const migration = await fixture("with-migration");
    // A migration path satisfies the real guard rule. Supply both findings to test their layout.
    const md = renderLanding({
      ...sourceOnly,
      before_merge: { ...sourceOnly.before_merge, items: migration.before_merge.items },
    });
    expect(md.split("<details>", 1)[0]?.match(/^> \[!(?:NOTE|WARNING)\]$/gm)).toEqual(["> [!NOTE]", "> [!WARNING]"]);
  });

  test("every after-merge step is rendered with the file and heading it was read from", async () => {
    const md = renderLanding(await fixture("with-release"));
    expect(md).toContain("Update both changelogs.");
    expect(md).toContain("`RELEASE.md` › Release");
    expect(md).toContain("`RELEASE.md` › Afterwards");
    expect(md).not.toContain("> [!WARNING]");
  });

  test("a docs-only change omits Landing when its declared steps do not apply", async () => {
    const md = renderLanding(await fixture("docs-only"));
    expect(md).toBe("");
  });
});
