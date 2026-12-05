import { unavailableOverlap } from "../src/overlap.ts";
import { expect, test, describe, setDefaultTimeout } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { classify } from "../src/classify.ts";
import { codeSpan } from "../src/cell.ts";
import { compose, parseNumstat, mermaidPie } from "../src/footprint.ts";
import { blastRadius, compositionSections, gutCheck, render, renderLanding, renderOverlap, renderReportBadges } from "../src/render.ts";
import { landingPlan } from "../src/landing.ts";
import { pullContext, type ListedPullRequest } from "../src/pulls.ts";
import { structuralSummary } from "../src/graft.ts";
import { parseStructuralReview } from "../src/adapters/graft.ts";
import { unsupportedLanguages } from "../src/languages.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

describe("classify", () => {
  test("explicit test fixtures take priority over minified, map, workflow and container names", () => {
    const fixtures = [
      "test/fixtures/x.min.js", "test/fixtures/x.min.css", "test/fixtures/x.map",
      "test/fixtures/Dockerfile", "test/fixtures/docker-compose.yml", "test/fixtures/.github/workflows/x.yml",
    ];
    expect(fixtures.map(classify)).toEqual(fixtures.map(() => "test"));
    expect(["src/x.min.js", "src/x.map", "Dockerfile", "docker-compose.yml", ".github/workflows/x.yml"].map(classify))
      .toEqual(["generated", "generated", "ci", "ci", "ci"]);
    expect(["test/fixtures/dist/x.min.js", "tests/vendor/.github/workflows/x.yml"].map(classify))
      .toEqual(["generated", "generated"]);
  });
  test("orders rules so a test fixture is a test, not a source file", () => {
    expect(classify("test/fixtures/sample.ts")).toBe("test");
    expect(classify("src/footprint.ts")).toBe("source");
    expect(classify("src/footprint.test.ts")).toBe("test");
  });

  test("Markdown under spec/ is docs, not test", () => {
    for (const f of ["spec/parley-v0.2.md", "spec/x.mdx", "spec/notes.txt", "spec/a/b.rst", "docs/spec/x.md"]) {
      expect(classify(f)).toBe("docs");
    }
  });

  test("code and fixtures under spec/ stay test", () => {
    for (const f of [
      "spec/models/user_spec.rb",
      "spec/foo.spec.ts",
      "spec/helpers.ts",
      "spec/fixtures/x.json",
      "spec/fixtures/x.md",
      "tests/spec/x.md",
    ]) {
      expect(classify(f)).toBe("test");
    }
  });

  test("a lockfile is generated, not config, even though it is JSON", () => {
    expect(classify("package-lock.json")).toBe("generated");
    expect(classify("bun.lock")).toBe("generated");
    expect(classify("package.json")).toBe("config");
  });

  test("docs beat extension rules", () => {
    expect(classify("docs/topics/x/README.md")).toBe("docs");
    expect(classify("README.md")).toBe("docs");
    expect(classify("docs/assets/diagram.svg")).toBe("docs");
  });

  test("CI and container files are ci", () => {
    expect(classify(".github/workflows/ci.yml")).toBe("ci");
    expect(classify("server/Dockerfile")).toBe("ci");
  });

  test("anything unrecognised is source, never silently dropped", () => {
    expect(classify("weird/thing.xyz")).toBe("source");
  });

  // flyingrobots/footprint#36: extensionless licence files fell through to source.
  test("licence and notice files are docs, at any depth", () => {
    for (const p of ["packages/parley-emit-py/LICENSE", "NOTICE", "LICENSE", "LICENSE.APACHE", "COPYING", "a/b/NOTICE"]) {
      expect([p, classify(p)]).toEqual([p, "docs"]);
    }
  });

  test("a licence file under a generated or test path keeps that category", () => {
    expect(classify("node_modules/x/LICENSE")).toBe("generated");
    expect(classify("test/fixtures/repo/LICENSE")).toBe("test");
  });

  test("only the named licence files are docs, not names that merely contain them", () => {
    for (const p of ["src/NOTICES", "COPYINGX", "MYLICENSE"]) expect([p, classify(p)]).toEqual([p, "source"]);
  });

  // flyingrobots/footprint#34: a skill is instructions an agent executes, so not documentation.
  test("an agent skill's Markdown is config, not docs", () => {
    for (const p of ["skills/footprint/SKILL.md", "skills/footprint/reference.md", "packages/a/skills/b/notes.mdx", ".claude/skills/x/SKILL.md", "SKILL.md", "docs/agents/SKILL.md"]) {
      expect([p, classify(p)]).toEqual([p, "config"]);
    }
  });

  test("only Markdown under a skills/ component, or SKILL.md, moves out of docs", () => {
    const cases: Array<[string, string]> = [
      ["test/fixtures/skills/x/SKILL.md", "test"],
      ["docs/skills.md", "docs"],
      ["myskills/x.md", "docs"],
      ["skills/x/run.ts", "source"],
      ["skills/x/logo.png", "assets"],
    ];
    for (const [p, want] of cases) expect([p, classify(p)]).toEqual([p, want]);
  });

  test("a skill-only change is not flagged documentation only, nor an unanalysed language", () => {
    const c = compose([{ path: "skills/footprint/SKILL.md", added: 3, removed: 1, binary: false }]);
    expect(c.byCategory.map((r) => r.category)).toEqual(["config"]);
    expect(gutCheck(c).flags.some((f) => f.startsWith("Documentation only"))).toBe(false);
    expect(unsupportedLanguages(["skills/footprint/SKILL.md"])).toEqual([]);
  });

  test("licence files are not reported as an unanalysed language", () => {
    expect(unsupportedLanguages(["packages/parley-emit-py/LICENSE", "packages/parley-emit-py/NOTICE"])).toEqual([]);
  });
});

// `git diff --numstat -z` records (flyingrobots/footprint#66): `added\tremoved\tpath\0`, or for a
// rename or copy `added\tremoved\t\0old\0new\0`. `z` writes the first form, so a fixture reads
// as the old line-per-file text did.
const z = (...lines: string[]) => lines.map((l) => `${l}\0`).join("");

test("Markdown files with the .markdown extension classify as docs", () => {
  expect(classify("docs/guide.markdown")).toBe("docs");
  expect(classify("spec/scope.markdown")).toBe("docs");
});

describe("parseNumstat", () => {
  test("reads counts and paths", () => {
    const changes = parseNumstat(z("10\t2\tsrc/a.ts", "0\t5\tdocs/b.md"));
    expect(changes).toEqual([
      { path: "src/a.ts", added: 10, removed: 2, binary: false },
      { path: "docs/b.md", added: 0, removed: 5, binary: false },
    ]);
  });

  test("a binary file reports no line counts rather than NaN", () => {
    const [change] = parseNumstat(z("-\t-\tdocs/logo.png"));
    expect(change).toEqual({ path: "docs/logo.png", added: 0, removed: 0, binary: true });
  });

  test("empty output yields no changes", () => {
    expect(parseNumstat("")).toEqual([]);
  });

  test("a rename is reported under its new path, not git's {old => new} text", () => {
    expect(parseNumstat("3\t1\t\0src/auth.ts\0src/auth/index.ts\0")).toEqual([
      { path: "src/auth/index.ts", previousPath: "src/auth.ts", added: 3, removed: 1, binary: false },
    ]);
  });

  test("a binary rename is reported under its new path", () => {
    expect(parseNumstat("-\t-\t\0img/a.png\0assets/a.png\0")).toEqual([
      { path: "assets/a.png", previousPath: "img/a.png", added: 0, removed: 0, binary: true },
    ]);
  });

  test("a rename between ordinary entries keeps every record aligned", () => {
    const out = parseNumstat(`1\t0\ta.ts\0${"0\t0\t\0lib/old.py\0docs/notes.md\0"}2\t2\tb.ts\0`);
    expect(out.map((c) => c.path)).toEqual(["a.ts", "docs/notes.md", "b.ts"]);
  });

  test("a path holding a tab or a non-ASCII name is read verbatim, not C-quoted", () => {
    expect(parseNumstat(z("1\t0\tdocs/a\tb.md", "1\t0\tdocs/café.md")).map((c) => c.path)).toEqual(["docs/a\tb.md", "docs/café.md"]);
  });
});

describe("compose", () => {
  const changes = parseNumstat(
    z("100\t50\tsrc/a.ts", "20\t0\ttest/a.test.ts", "30\t0\tdocs/x.md", "-\t-\tdocs/logo.png"),
  );

  test("totals are the sum of the parts, never estimated", () => {
    const c = compose(changes);
    expect(c.files).toBe(4);
    expect(c.added).toBe(150);
    expect(c.removed).toBe(50);
    expect(c.binaryFiles).toBe(1);
    // The invariant that the original hand-written footprint got wrong: the reported total
    // must equal the sum of the category rows.
    const summed = c.byCategory.reduce((n, r) => n + r.added + r.removed, 0);
    expect(summed).toBe(c.added + c.removed);
  });

  test("shares sum to 100 for a non-empty change", () => {
    const c = compose(changes);
    const total = c.byCategory.reduce((n, r) => n + r.share, 0);
    expect(Math.abs(total - 100)).toBeLessThanOrEqual(0.2); // rounding slack
  });

  test("a change with no line edits does not divide by zero", () => {
    const c = compose([{ path: "docs/logo.png", added: 0, removed: 0, binary: true }]);
    expect(c.byCategory[0]!.share).toBe(0);
    expect(c.files).toBe(1);
  });

  test("empty input yields an empty composition, not a crash", () => {
    const c = compose([]);
    expect(c).toEqual({ files: 0, added: 0, removed: 0, binaryFiles: 0, byCategory: [] });
  });
});

test("the opening warns about source under docs and tracked build or out paths", () => {
  const paths = ["src/docs/parser.ts", "src/build/index.ts", "app/out/handler.go", "packages/x/build/assets.json"];
  const changes = paths.map((path) => ({ path, added: 1, removed: 0, binary: false }));
  const composition = compose(changes);
  expect(composition.byCategory.map(({ category, files }) => [category, files])).toEqual([["docs", 1], ["generated", 3]]);
  const report = render(composition, changes, "base..head", null);
  const opening = report.split("## Evidence", 1)[0];
  expect(opening).toContain("> [!WARNING]");
  for (const path of paths) expect(opening).toContain("`" + path + "`");
  expect(opening).toContain(".gitignore");
  const onlySourceUnderDocs = changes.slice(0, 1);
  expect(render(compose(onlySourceUnderDocs), onlySourceUnderDocs, "base..head", null)).not.toContain("No executable surface touched");

  const normal = ["docs/guide.md", "packages/x/docs/intro.mdx", "dist/docs-output.js", "target/compiler.o", "src/building/view.ts"]
    .map((path) => ({ path, added: 1, removed: 0, binary: false }));
  expect(render(compose(normal), normal, "base..head", null)).not.toContain("> [!WARNING]");
});

test("the composition observations do not call source under docs non-executable", () => {
  const changes = [{ path: "packages/ui/docs/example.tsx", added: 1, removed: 0, binary: false }];
  const observed = gutCheck(compose(changes), undefined, false, changes);
  expect(observed.flags).not.toContain("Documentation only. No executable surface touched.");
});

describe("mermaidPie", () => {
  test("renders a pie whose slices are the category line totals", () => {
    const pie = mermaidPie(compose(parseNumstat(z("100\t50\tsrc/a.ts", "30\t0\tdocs/x.md"))));
    expect(pie).toContain("```mermaid");
    expect(pie).toContain("pie showData");
    expect(pie).toContain('"source" : 150');
    expect(pie).toContain('"docs" : 30');
  });

  test("an empty composition renders nothing rather than an empty chart", () => {
    expect(mermaidPie(compose([]))).toBe("");
  });
});

describe("structuralSummary", () => {
  test("counts files by shape and sums symbol deltas", () => {
    const summary = structuralSummary({
      files: [
        { path: "a.ts", category: "structural", added: 2, removed: 1, changed: 3 },
        { path: "b.ts", category: "formatting" },
        { path: "c.md", category: "docs" },
      ],
      breakingChanges: [],
    });
    expect(summary).toEqual({
      structural: 1, formatting: 1, symbolsAdded: 2, symbolsRemoved: 1, symbolsChanged: 3,
    });
  });

  test("a review with no structural files reports zeroes, not NaN", () => {
    expect(structuralSummary({ files: [], breakingChanges: [] })).toEqual({
      structural: 0, formatting: 0, symbolsAdded: 0, symbolsRemoved: 0, symbolsChanged: 0,
    });
  });
});

describe("render with and without graft", () => {
  const changes = parseNumstat(z("10\t2\tsrc/a.ts"));
  test("states the limitation when graft is unavailable rather than hiding it", () => {
    const out = render(compose(changes), changes, "a...b", null);
    expect(out).toContain("Structural analysis unavailable");
  });

  test("reports structural counts when graft is available", () => {
    const out = render(compose(changes), changes, "a...b", {
      files: [{ path: "src/a.ts", category: "structural", added: 2, removed: 0, changed: 0 }],
      breakingChanges: [],
    });
    expect(out).toContain("1 file labelled `structural`");
    expect(out).toContain("2 added, 0 removed, 0 changed symbols");
    expect(out).not.toContain("Structural analysis unavailable");
  });

  test("surfaces breaking changes in the gut check", () => {
    const out = render(compose(changes), changes, "a...b", {
      files: [{ path: "src/a.ts", category: "structural", added: 0, removed: 1, changed: 0 }],
      breakingChanges: ["removed export foo"],
    });
    expect(out).toContain("1 breaking change(s)");
  });
});

describe("human status headings (#126)", () => {
  test("opens with measured structural breakage and orders the remaining observations", () => {
    const changes = Array.from({ length: 40 }, (_, index) => ({
      path: `src/module-${index}.ts`, added: 1, removed: 0, binary: false,
    }));
    const report = render(compose(changes), changes, "base...head", {
      files: [],
      breakingChanges: ["removed export parseInput"],
    });
    expect(report).toStartWith("# Footprint\n\n## 💥 Breaking changes\n");
    const opening = report.split("## Evidence")[0];
    expect(opening).toContain("removed export parseInput");
    expect(opening).toContain("**Also found** · 🐘 Extra large · 😱 No test files changed");
  });

  test("renders the symbol and reason from Graft’s recorded breaking-change result", () => {
    const fixture = readFileSync(join(import.meta.dir, "fixtures", "graft.struct_review.history_signature.json"), "utf8");
    const review = parseStructuralReview(fixture);
    const changes = [{ path: "src/render.ts", added: 1, removed: 1, binary: false }];
    const report = render(compose(changes), changes, "base...head", review);
    expect(report).toStartWith("# Footprint\n\n## 💥 Breaking changes\n");
    expect(report.split("## Evidence")[0]).toContain("render (signature changed)");
  });

  test("opens with Extra large at forty changed test files", () => {
    const changes = Array.from({ length: 40 }, (_, index) => ({
      path: `test/module-${index}.test.ts`, added: 1, removed: 0, binary: false,
    }));
    const report = render(compose(changes), changes, "base...head");
    expect(report).toStartWith("# Footprint\n\n## 🐘 Extra large\n");
    expect(report.split("## Evidence")[0]).toContain("40 changed files");
  });

  test("a source path with inline test code uses the file classification heading", () => {
    const changedInlineTests = [{ path: "src/parser.ts", added: 1, removed: 0, binary: false }];
    const report = render(compose(changedInlineTests), changedInlineTests, "base...head");
    expect(report).toStartWith("# Footprint\n\n## 😱 No test files changed\n");
    expect(report.split("## Evidence")[0]).toContain("test-classified files");
  });

  test("keeps the status and its exact scope when the path detail exceeds the opening budget", () => {
    const base = "a".repeat(40);
    const head = "b".repeat(40);
    const target = "c".repeat(40);
    const changes = Array.from({ length: 10 }, (_, index) => ({
      path: `src/${"nested/".repeat(27)}file-${index}.ts`, added: 1, removed: 0, binary: false,
    }));
    const composition = compose(changes);
    const paths = changes.map(({ path }) => path);
    const view = compositionSections(
      composition, changes, "base...head", null, 920, gutCheck(composition),
      {
        targetRef: "main", targetCommit: target, comparedRange: { base, head },
        status: "contained", containedFiles: paths, unavailableFiles: [], mergedPullRequests: [],
        addedLines: { status: "matched", matchedPaths: paths, unavailablePaths: [], introducingPullRequests: [] },
      },
      undefined, undefined, undefined, { head, evaluatedAt: "2026-12-03T00:00:00Z" },
    );
    expect(view.opening).toStartWith("# Footprint\n\n## 🔁 Added lines found on target\n");
    expect(view.opening).toContain("This checks added lines only.");
    expect(view.opening).toContain(target);
    expect(view.opening).toContain("**Also found** · 😱 No test files changed");
  });

  test("omits a secondary conflict when its evidence cannot fit with the primary status", () => {
    const base = "a".repeat(40);
    const head = "b".repeat(40);
    const target = "c".repeat(40);
    const changes = [{ path: "doc.txt", added: 1, removed: 0, binary: false }];
    const composition = compose(changes);
    const view = compositionSections(composition, changes, "base...head", null, 640, gutCheck(composition), {
      targetRef: "main", targetCommit: target, comparedRange: { base, head },
      status: "contained", containedFiles: ["doc.txt"], unavailableFiles: [], mergedPullRequests: [],
      addedLines: { status: "matched", matchedPaths: ["doc.txt"], unavailablePaths: [], introducingPullRequests: [] },
    }, undefined, undefined, undefined, { head, evaluatedAt: "2026-12-03T00:00:00Z" }, {
      targetMeasured: true, conflict: { left: target, right: head, paths: [`very/${"long/".repeat(34)}doc.txt`] },
    });
    expect(view.opening).toContain("🔁 Added lines found on target");
    expect(view.opening).not.toContain("🥊 Conflicts");
    expect(view.opening).toContain("Other statuses were omitted");
  });

  test("shows a reported conflict path above the layout shorthand’s length limit", () => {
    const path = `dir/${"nested/".repeat(25)}doc.txt`;
    const changes = [{ path, added: 1, removed: 1, binary: false }];
    const composition = compose(changes);
    const view = compositionSections(composition, changes, "base...head", null, undefined, gutCheck(composition),
      undefined, undefined, undefined, undefined, undefined, {
        targetMeasured: true, conflict: { left: "a".repeat(40), right: "b".repeat(40), paths: [path, `an-even-longer-prefix/${path}`] },
      });
    expect(view.opening).toContain("🥊 Conflicts");
    expect(view.opening).toContain(`\`${path}\``);
    expect(view.opening).toContain("1 more path");
  });

  test("keeps a fitting reported path when an earlier path cannot fit the opening", () => {
    const left = "a".repeat(40);
    const right = "b".repeat(40);
    const changes = [{ path: "short.txt", added: 1, removed: 1, binary: false }];
    const composition = compose(changes);
    const view = compositionSections(composition, changes, "base...head", null, 640, gutCheck(composition),
      undefined, undefined, undefined, undefined, { head: right, evaluatedAt: "2026-12-03T00:00:00Z" }, {
        targetMeasured: true,
        conflict: { left, right, paths: [`dir/${"nested/".repeat(150)}long.txt`, "short.txt"] },
      });
    expect(view.opening).toContain("🥊 Conflicts");
    expect(view.opening).toContain(left);
    expect(view.opening).toContain(right);
    expect(view.opening).toContain("`short.txt` and 1 more path");
  });

  test("compares conflict path lengths after notification suppression", () => {
    const right = "b".repeat(40);
    const plain = `${"dir/".repeat(70)}short.txt`;
    const changes = [{ path: plain, added: 1, removed: 1, binary: false }];
    const composition = compose(changes);
    const view = compositionSections(composition, changes, "base...head", null, 640, gutCheck(composition),
      undefined, undefined, undefined, undefined, { head: right, evaluatedAt: "2026-12-03T00:00:00Z" }, {
        targetMeasured: true,
        conflict: { left: "a".repeat(40), right, paths: [`dir/${"@".repeat(200)}.txt`, plain] },
      });
    expect(view.opening).toContain("🥊 Conflicts");
    expect(view.opening).toContain(`\`${plain}\` and 1 more path`);
  });

  test("the opening distinguishes measured CI test evidence from missing comparisons", () => {
    const changes = [{ path: "test/parser.test.ts", added: 1, removed: 0, binary: false }];
    const composition = compose(changes);
    const opening = (status: "available" | "partial" | "unavailable") => compositionSections(
      composition, changes, "base...head", null, undefined, undefined, undefined,
      undefined, undefined, undefined, undefined, { targetMeasured: true }, undefined, undefined, { availability: status },
    ).opening;
    expect(opening("available")).toContain("See CI test results for the measured comparison.");
    expect(opening("partial")).toContain("CI test results cover only part of the comparison.");
    expect(opening("unavailable")).toContain("Comparable CI test results were unavailable.");
  });

  test("a CI pass-to-fail observation outranks a structural breaking change", () => {
    const changes = [{ path: "test/parser.test.ts", added: 1, removed: 0, binary: false }];
    const composition = compose(changes);
    const baseCommit = "a".repeat(40);
    const headCommit = "b".repeat(40);
    const renderOpening = (credentialCount: number) => compositionSections(
      composition, changes, "base..head", { files: [], breakingChanges: ["removed exported function"] },
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, { targetMeasured: true },
      undefined, credentialCount, { availability: "available", passedToFailed: { names: ["parses the fixture"], baseCommit, headCommit } },
    );
    const view = renderOpening(0);
    expect(view.opening).toStartWith("# Footprint\n\n## 💔 Breaks tests");
    expect(view.opening).toContain(`CI reports that \`parses the fixture\` passed at the evaluated base \`${baseCommit}\` and failed at the evaluated head \`${headCommit}\`.`);
    expect(view.opening).toContain("**Also found** · 💥 Breaking changes");
    const credentialOpening = renderOpening(1).opening;
    expect(credentialOpening).toStartWith("# Footprint\n\n## ㊙️ Possible secret");
    expect(credentialOpening).toContain("**Also found** · 💔 Breaks tests");
  });

  test("the fallback puts unavailable evidence beside the heading", () => {
    const changes = [{ path: "test/parser.test.ts", added: 1, removed: 0, binary: false }];
    const report = render(compose(changes), changes, "base...head");
    expect(report).toStartWith("# Footprint\n\n## 🦶 Treads lightly\n");
    const opening = report.split("## Evidence")[0];
    expect(opening).toContain("Test results and target mergeability were unavailable");
    expect(opening).not.toContain("**Also found**");
  });
});

describe("measured report badges", () => {
  const composition = (...paths: readonly string[]) => compose(paths.map((path) => ({ path, added: 1, removed: 0, binary: false })));

  test("shows the docs badge only for a nonempty all-docs composition", () => {
    expect(renderReportBadges(composition("README.md"), {})).toBe("📚 Docs only");
    expect(renderReportBadges(composition("README.md", "src/example.ts"), {})).toBe("");
    expect(renderReportBadges(composition(), {})).toBe("");
  });

  test("uses the existing computed generated share at 50 percent", () => {
    expect(renderReportBadges(composition("dist/bundle.js", "src/example.ts"), {})).toBe("🤖 Mostly generated");
    expect(renderReportBadges(composition("dist/bundle.js", "src/example.ts", "src/other.ts"), {})).toBe("");
  });

  test("states that visibility is unverified for the measured export addition", () => {
    const exportAdditions = [{ symbol: "run", file: "src/run.ts" }];
    expect(renderReportBadges(composition("src/run.ts"), { exportAdditions })).toBe("✨ Export additions (visibility unverified)");
  });

  test("uses Landing's migration finding", () => {
    const paths = ["migrations/017.sql"];
    expect(renderReportBadges(composition(...paths), { landing: landingPlan(paths, []) })).toBe("🗄️ Migration");
  });

  test("states a version path match through Landing", () => {
    const paths = ["CHANGELOG.md", "src/example.ts"];
    expect(renderReportBadges(composition(...paths), { landing: landingPlan(paths, []) })).toBe("🚢 Version file matched");
  });

  test("names a matched version path in Landing for a docs-only change", () => {
    const paths = ["CHANGELOG.md"];
    const landing = landingPlan(paths, []);
    expect(renderReportBadges(composition(...paths), { landing })).toContain("🚢 Version file matched");
    expect(renderLanding(landing)).toContain("Version file matched: `CHANGELOG.md`");
  });

  test("withholds a draft observation when two open pull requests match the evaluated range", () => {
    const headCommit = "b".repeat(40);
    const draft: ListedPullRequest = { headCommit, headBranch: "branch", number: 1, title: "Draft", isDraft: true, crossRepository: false };
    const ready = { ...draft, number: 2, title: "Ready", isDraft: false };
    const rows = [draft, ready];
    const pulls = { pullRequests: rows.map((row) => ({ ...row, files: [] })), branchSnapshot: rows, limit: 100 };
    const head = { commit: headCommit, branch: "branch" };
    expect(pullContext(pulls, head).draft).toBeUndefined();
    expect(pullContext({ ...pulls, branchSnapshot: [draft], pullRequests: [pulls.pullRequests[0]!] }, head).draft).toBe(true);
  });

  test("uses GitHub's positive draft observation", () => {
    expect(renderReportBadges(composition("src/example.ts"), { draft: true })).toBe("🐣 Draft");
    expect(renderReportBadges(composition("src/example.ts"), { draft: false })).toBe("");
  });

  test("puts independently observed badges on a single line", () => {
    const paths = ["CHANGELOG.md", "migrations/017.sql"];
    const line = renderReportBadges(composition(...paths), { landing: landingPlan(paths, []), draft: true });
    expect(line).toBe("🗄️ Migration · 🚢 Version file matched · 🐣 Draft");
  });
});

describe("each severity statement names the graft command it comes from (flyingrobots/footprint#29)", () => {
  test("the breaking count names graft struct review and the semver reading names graft struct exports", () => {
    const changes = [{ path: "src/a.ts", added: 1, removed: 1, binary: false }];
    const md = render(compose(changes), changes, "a...b", {
      files: [{ path: "src/a.ts", category: "structural", added: 0, removed: 0, changed: 1 }],
      breakingChanges: ["signature of foo changed"],
    });
    expect(md).toContain("1 breaking change(s)");
    expect(md).toContain("graft struct review");
    const surface = { available: true, surface: { base: "a", head: "b", added: [], removed: [], signatureChanged: [], semverImpact: "minor", callSiteScan: { available: false, reason: { code: "x", detail: "y" } } } } as unknown as Parameters<typeof blastRadius>[0];
    const blast = blastRadius(surface);
    expect(blast).toContain("graft struct exports");
    expect(blast).toContain("**minor**");
  });
});

describe("the Structural line names graft as the source of its formatting reading (flyingrobots/footprint#44)", () => {
  test("an initializer-only change is graft's \"formatting\", stated as graft's, not footprint's claim", async () => {
    const text = await Bun.file(new URL("./fixtures/graft.struct_review.initializer_only.json", import.meta.url)).text();
    // The reading is graft's own: its JSON labels the file "formatting".
    expect(JSON.parse(text).files.find((f: { path: string }) => f.path === "src/classify.ts").category).toBe("formatting");
    const review = parseStructuralReview(text);
    expect(review).not.toBeNull();
    const changes = [{ path: "src/classify.ts", added: 1, removed: 0, binary: false }];
    const md = render(compose(changes), changes, "a...b", review);
    const line = md.split("\n").find((l) => l.startsWith("**Structural"))!;
    expect(line).toContain("graft struct review");
    expect(md).not.toContain("formatting-only");
    expect(md).toContain("`src/classify.ts`");
    expect(md).toMatch(/graft's (reading|label)/);
  });
});

describe("the composition table's total share is computed (flyingrobots/footprint#67)", () => {
  const totalRow = (md: string) => md.split("\n").find((l) => l.startsWith("| **total** |"));

  test("a change with no changed lines reports a 0% total, as its rows do", () => {
    const changes = [{ path: "docs/logo.png", added: 0, removed: 0, binary: true }];
    expect(totalRow(render(compose(changes), changes, "a...b", null))).toBe("| **total** | **1** | **+0/-0** | **0%** |");
  });

  test("a change with changed lines reports a 100% total", () => {
    const changes = parseNumstat("10\t2\tsrc/a.ts");
    expect(totalRow(render(compose(changes), changes, "a...b", null))).toBe("| **total** | **1** | **+10/-2** | **100%** |");
  });
});

describe("vendored code, lockfiles and generated sources are generated (flyingrobots/footprint#68)", () => {
  test("a vendor/ directory at any depth is generated", () => {
    for (const f of ["vendor/github.com/x/y.go", "app/vendor/autoload.php", "packages/a/vendor/lib.rb"]) expect(classify(f)).toBe("generated");
  });

  test("the common lockfiles of each major ecosystem are generated", () => {
    for (const f of [
      "Gemfile.lock", "poetry.lock", "uv.lock", "Pipfile.lock", "composer.lock", "flake.lock", "mix.lock",
      "pubspec.lock", "Podfile.lock", "npm-shrinkwrap.json", "packages.lock.json", "Package.resolved",
      "gradle.lockfile", "services/api/poetry.lock",
    ]) expect([f, classify(f)]).toEqual([f, "generated"]);
  });

  test("common generated-source names are generated", () => {
    for (const f of ["src/api.generated.ts", "gen/user.pb.go", "proto/user_pb2.py", "proto/user_pb2_grpc.py", "lib/model.g.dart"]) {
      expect([f, classify(f)]).toEqual([f, "generated"]);
    }
  });

  test("a name that only resembles one stays what it was", () => {
    expect(classify("src/lock.ts")).toBe("source");
    expect(classify("src/vendor.ts")).toBe("source");
    expect(classify("src/generated_report.py")).toBe("source");
    expect(classify("docs/locking.md")).toBe("docs");
  });

  test("a mostly vendored change raises the generated-share flag", () => {
    const flags = gutCheck(compose([
      { path: "vendor/lib/big.go", added: 900, removed: 0, binary: false },
      { path: "src/main.go", added: 10, removed: 2, binary: false },
      { path: "src/main_test.go", added: 1, removed: 0, binary: false },
    ])).flags;
    expect(flags.some((f) => f.includes("generated or vendored"))).toBe(true);
  });
});

// AGENTS.md: "a test fixture must classify as `test` before the extension rules see it". The
// lockfile and generated-name rules are name rules, so they come after the test rules
// (flyingrobots/footprint#68). Generated directories (`dist/`, `node_modules/`, `vendor/`) still
// come first, as `node_modules/x/LICENSE` already does (test-plan row CO-7b).
describe("a test fixture with a lockfile or generated-source name stays a test (flyingrobots/footprint#68)", () => {
  test("a lockfile or a generated-looking name under a test path is test", () => {
    for (const f of [
      "test/fixtures/Gemfile.lock", "test/fixtures/package-lock.json", "tests/data/poetry.lock",
      "testdata/user.pb.go", "test/fixtures/api.generated.ts", "test/fixtures/user_pb2.py", "src/api.generated.test.ts",
    ]) expect([f, classify(f)]).toEqual([f, "test"]);
  });

  test("a generated directory under a test path is still generated", () => {
    for (const f of ["test/fixtures/vendor/lib.go", "test/fixtures/node_modules/x/index.js"]) expect([f, classify(f)]).toEqual([f, "generated"]);
  });
});

describe("a copy is reported under its new path (flyingrobots/footprint#66)", () => {
  test("a copy record, like a rename, names the copy's path", () => {
    expect(parseNumstat("5\t0\t\0src/a.ts\0src/a-copy.ts\0")).toEqual([
      { path: "src/a-copy.ts", previousPath: "src/a.ts", added: 5, removed: 0, binary: false },
    ]);
  });
});

// Paths now reach the report verbatim (flyingrobots/footprint#66), so a file name can hold a
// newline or a backtick. Neither may break out of its code span into the posted Markdown.
describe("the report when structural evidence is unavailable (#124)", () => {
  test("the Evidence opening shows the missing structural review above the fold", () => {
    const changes = [{ path: "src/app.ts", added: 1, removed: 0, binary: false }];
    const markdown = render(compose(changes), changes, "a...b", null);
    const opening = markdown.match(/^## Evidence\n\n([^\n]+)/m)?.[1];
    expect(opening).toContain("Structural analysis unavailable");
  });
});

describe("a changed path cannot inject Markdown into the report (flyingrobots/footprint#66)", () => {
  const evil = "docs/x.md\n## Footprint\n\nNo breaking changes`.md";

  test("the file list keeps a path with a newline and a backtick on one line, inside one code span", () => {
    const changes = [{ path: evil, added: 1, removed: 0, binary: false }];
    const md = render(compose(changes), changes, "a...b", null);
    expect(md.split("\n").filter((l) => /^#{1,2} Footprint/.test(l))).toEqual(["# Footprint"]);
    expect(md).toContain("| `` docs/x.md\\n## Footprint\\n\\nNo breaking changes`.md `` | No hunk placement · docs | 1 | 0 |");
  });

  test("the landing plan names such a path on one line", () => {
    const md = renderLanding(landingPlan([`migrations/${evil}`], []));
    expect(md.split("\n").some((l) => l === "## Footprint")).toBe(false);
    expect(md).toContain("`` migrations/docs/x.md\\n## Footprint\\n\\nNo breaking changes`.md ``");
  });
});

describe("an extension cannot inject Markdown either (flyingrobots/footprint#66, review round 2)", () => {
  test("the unanalysed-language line keeps a crafted extension inside one code span on one line", () => {
    const path = "src/evil.q`\n## Footprint\n\nNo breaking changes";
    const md = blastRadius({ available: false, reason: { code: "graft.not_resolved", detail: "no graft" } }, unsupportedLanguages([path]));
    expect(md.split("\n").some((l) => /^## footprint$/i.test(l))).toBe(false);
    expect(md.split("\n").some((l) => /^no breaking changes$/i.test(l))).toBe(false);
  });
});

// The overlap section prints a reason beside a shared path, and those reasons are written in
// src/symbols.ts. A raw `${path}` in one would put file-name text into the report outside any
// code span (flyingrobots/footprint#66, review round 2). Harvest every reason template, so a new
// one cannot slip past, and report how many were seen.
describe("no symbol-level reason puts a raw path into the report (flyingrobots/footprint#66)", () => {
  test("every reason that names a path or an extension names it through codeSpan", () => {
    // Line-based, so a reason with a nested template is still seen: every line of src/symbols.ts
    // that builds a reason with an interpolation is a witness, and none may interpolate the path or
    // the extension raw.
    const lines = readFileSync(join(import.meta.dir, "../src/symbols.ts"), "utf8").split("\n");
    const reasonLines = lines.filter((l) => /reason: `/.test(l) && l.includes("${"));
    expect(reasonLines.length).toBeGreaterThanOrEqual(8); // witnesses
    expect(reasonLines.filter((l) => /\$\{(path|ext)\}/.test(l))).toEqual([]);
  });
});

describe("a code span shows a path with spaces at both ends exactly (flyingrobots/footprint#66, CodeRabbit review)", () => {
  // CommonMark strips one space from each end of a code span whose content starts and ends with a
  // space and is not all spaces, so `" a.ts "` needs one more space of padding on each side.
  test("a path that starts and ends with a space keeps both", () => {
    expect(codeSpan(" a.ts ")).toBe("`  a.ts  `");
  });

  test("an ordinary path, a one-sided space and an all-space name are unchanged", () => {
    expect(codeSpan("a.ts")).toBe("`a.ts`");
    expect(codeSpan(" a.ts")).toBe("` a.ts`");
    expect(codeSpan("   ")).toBe("`   `");
  });
});

test("the .markdown extension follows the skills configuration rule", () => {
  expect(classify("skills/x/notes.markdown")).toBe("config");
});


test("a complete empty merged-history search has no Markdown subsection", () => {
  const overlap = unavailableOverlap("gh.not_found", "open pull request evidence is unavailable");
  const empty = {
    status: "complete", mergeBase: null, targetCommit: null, targetRef: "main",
    targetBranch: null, repository: null, pullRequests: [],
  } as const;
  expect(renderOverlap(overlap, 8192, empty)).not.toContain("Merged since");
  expect(renderOverlap(overlap, 8192, {
    ...empty, status: "partial", reason: { code: "fixture", reason: "History was incomplete." },
  })).toContain("History was incomplete.");
});

test("landing omits undeclared after-merge steps alongside a version observation", () => {
  const markdown = renderLanding(landingPlan(["CHANGELOG.md", "src/main.ts"], []));
  expect(markdown).toContain("Version file matched");
  expect(markdown).not.toContain("### After merge");
});

test("Landing reports a matched feature flag alongside a matched version file", () => {
  const markdown = renderLanding(landingPlan(["src/main.ts", "flags/settings.ts", "CHANGELOG.md"], []));
  expect(markdown).toContain("Version file matched: `CHANGELOG.md`");
  expect(markdown).toContain("Feature flag path matched: `flags/settings.ts`");
});
