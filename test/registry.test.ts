import { expect, setDefaultTimeout, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { ISOLATED_GIT_ENV } from "./history.ts";
import type { DependencyInputs } from "../src/ports/dependencies.ts";
import { gitDependencyInputs } from "../src/adapters/dependency-input.ts";
import { registryRecord, REGISTRY_SCHEMA, REGISTRY_TYPE } from "../src/adapters/output.ts";
import { readDependencyRegistry } from "../src/dependency-registry.ts";
import { remoteAllowance } from "../src/remote.ts";
import { renderDependencyRegistry } from "../src/render.ts";
import { numberCaptions } from "../src/report-sources.ts";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { cargoLock, npmLock, pnpmLock, pypiLock } from "../src/adapters/dependency-locks.ts";
import { cargoOwners, cargoRelease, dependencyRegistry, npmRelease, pypiRelease } from "../src/adapters/registry.ts";

setDefaultTimeout(0);

function fixture(name: string): string {
  return readFileSync(join(import.meta.dir, "fixtures/registry", name + ".json"), "utf8");
}

test("decodes exact npm evidence and rejects a registry response for another version", () => {
  const text = fixture("npm-esbuild");
  expect(npmRelease(text, "esbuild", "0.28.1")).toMatchObject({
    licence: "MIT", installHooks: ["postinstall"], maintainers: 1,
    artifacts: [{ url: "https://registry.npmjs.org/esbuild/-/esbuild-0.28.1.tgz", digest: expect.stringMatching(/^sha512-/) }],
  });
  expect(npmRelease(text, "esbuild", "0.28.0")).toBeNull();
});

test("keeps crates.io release facts and current owners independent", () => {
  expect(cargoRelease(fixture("cargo-jsonschema"), "0.63.2")).toMatchObject({
    licence: "MIT", published: "2026-11-26T09:17:49.872533Z", checksum: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect(cargoOwners(fixture("cargo-jsonschema-owners"))).toEqual({ users: 1, teams: 0 });
});

test("decodes the earliest returned PyPI file, named roles and exact artifact hashes", () => {
  expect(pypiRelease(fixture("pypi-pypdf"), "pypdf", "6.21.4")).toMatchObject({
    licence: "BSD-3-Clause", published: "2026-10-28T17:00:53.146109Z", owners: 3, maintainers: 0,
    artifacts: [{ sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }, { sha256: expect.stringMatching(/^[a-f0-9]{64}$/) }],
  });
});

test("the npm and pnpm lock readers use the resolved importer version", () => {
  const npm = JSON.stringify({ packages: {
    "node_modules/@example/tool": { version: "1.2.0", integrity: "sha512-root" },
    "tools/demo/node_modules/@example/tool": { version: "2.3.4", integrity: "sha512-demo" },
  } });
  const pnpm = [
    "importers:",
    "  tools/demo:",
    "    dependencies:",
    "      '@example/tool': { specifier: '^2.0.0', version: '2.3.4(peer@3.0.0)' }",
    "packages:",
    "  '@example/tool@2.3.4':",
    "    resolution: { integrity: sha512-demo }",
  ].join("\n");
  expect(npmLock(npm, "tools/demo", "@example/tool")).toMatchObject({ version: "2.3.4", integrity: "sha512-demo" });
  expect(pnpmLock(pnpm, "tools/demo", "@example/tool")).toMatchObject({ version: "2.3.4", integrity: "sha512-demo" });
  expect(pnpmLock(pnpm, ".", "@example/tool")).toBeNull();
});

test("the Cargo lock reader uses the owner's exact direct dependency", () => {
  const lock = [
    "[[package]]", 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["example 1.2.3"]', "",
    "[[package]]", 'name = "example"', 'version = "1.2.3"', 'source = "registry+https://github.com/rust-lang/crates.io-index"',
    'checksum = "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef"', "",
    "[[package]]", 'name = "example"', 'version = "2.0.0"', 'source = "registry+https://github.com/rust-lang/crates.io-index"',
  ].join("\n");
  expect(cargoLock(lock, ["demo"], "example")).toMatchObject({
    version: "1.2.3", integrity: "1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef",
  });
});

test("the uv lock reader holds artifact paths and an exact registry version", () => {
  const lock = [
    "[[package]]", 'name = "example-name"', 'version = "2.3.4"', 'source = { registry = "https://pypi.org/simple" }',
    'wheels = [{ url = "https://files.pythonhosted.org/example_name-2.3.4.whl", hash = "sha256:abcdef" }]',
  ].join("\n");
  expect(pypiLock(lock, "Example_Name")).toMatchObject({
    version: "2.3.4", artifacts: [{ url: "https://files.pythonhosted.org/example_name-2.3.4.whl", digest: "sha256:abcdef" }],
  });
});

test("prefers a changed lockfile, resolves direct version changes and excludes transitive updates", async () => {
  const packageJson = JSON.stringify({ dependencies: { esbuild: "^0.28.0" } });
  const map = new Map([
    ["base:package.json", packageJson],
    ["head:package.json", JSON.stringify({ dependencies: { esbuild: "^0.28.0", external: "github:example/project" } })],
    ["base:package-lock.json", JSON.stringify({ packages: {
      "node_modules/esbuild": { version: "0.28.0" },
      "node_modules/hidden": { version: "0.1.0" },
    } })],
    ["head:package-lock.json", JSON.stringify({ packages: {
      "node_modules/esbuild": { version: "0.28.1" },
      "node_modules/hidden": { version: "0.2.0" },
    } })],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changed = ["package.json", "package-lock.json"].map((path) => ({ path, added: 2, removed: 1, binary: false }));
  const result = await gitDependencyInputs(reader).changedDependencies(changed, "base", "head", new Set());
  expect(result.dependencies).toEqual([
    { name: "esbuild", registry: "npm", manifest: "package.json", requested: "^0.28.0", lockfile: "package-lock.json",
      previousVersion: "0.28.0", locked: { version: "0.28.1" } },
    { name: "external", registry: "npm", manifest: "package.json", requested: "github:example/project",
      lockfile: "package-lock.json", reason: "non_registry_source" },
  ]);
});

test("uses the shared read allowance and records source URLs and unavailable packages", async () => {
  const allowance = remoteAllowance(3);
  expect(allowance.tryRead("symbols")).toBe(true);
  const calls: string[] = [];
  const registry = dependencyRegistry(allowance, async (url) => {
    calls.push(url);
    if (url.endsWith("/esbuild/0.28.1")) return fixture("npm-esbuild");
    return { code: "registry.http", reason: "Registry returned HTTP 404." };
  });
  const inputs: DependencyInputs = {
    dependencies: [
      { name: "esbuild", registry: "npm", manifest: "package.json", requested: "^0.28.0", locked: { version: "0.28.1" } },
      { name: "esbuild", registry: "npm", manifest: "nested/package.json", requested: "^0.28.0", locked: { version: "0.28.1" } },
      { name: "gone", registry: "npm", manifest: "package.json", requested: "1.0.0", locked: { version: "1.0.0" } },
      { name: "external", registry: "npm", manifest: "package.json", requested: "git+https://git.example/private", reason: "non_registry_source" },
    ],
    unavailableManifests: ["unreadable/package.json"],
  };
  const evidence = await readDependencyRegistry(inputs, registry);
  expect(calls).toEqual(["https://registry.npmjs.org/esbuild/0.28.1", "https://registry.npmjs.org/esbuild"]);
  const [esbuild, , gone, external] = evidence.packages;
  expect(esbuild?.facts).toContainEqual({
    label: "Declared install hooks", value: "postinstall", url: "https://registry.npmjs.org/esbuild/0.28.1", field: "scripts.preinstall, scripts.install, scripts.postinstall",
  });
  expect(esbuild?.limitations).toContainEqual({ field: "Published", reason: "Registry returned HTTP 404.", url: "https://registry.npmjs.org/esbuild" });
  expect(gone?.limitations[0]?.reason).toContain("shared budget of 3 remote reads");
  expect(external?.limitations[0]?.reason).toContain("outside the public registry");
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  const record = registryRecord("base..head", evidence);
  expect(ajv.validate(REGISTRY_SCHEMA, { ...record, t: 1, seq: 1, run: "fixture", _schema: REGISTRY_TYPE })).toBe(true);
  const markdown = numberCaptions(renderDependencyRegistry(evidence, 4096), true);
  expect(markdown.match(/\| `esbuild` \(npm\)/g)).toHaveLength(1);
  expect(markdown).toContain("[registry](https://registry.npmjs.org/esbuild/0.28.1)");
  expect(markdown).toContain("`gone` (npm)");
});

test("the offline CLI emits a distinct result and resolves the locked version", () => {
  const dir = mkdtempSync(join(tmpdir(), "footprint-registry-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: dir, env: ISOLATED_GIT_ENV, encoding: "utf8" });
  const commit = (message: string) => {
    git("add", ".");
    git("-c", "user.name=Footprint Fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", message);
  };
  git("init", "-q");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", dependencies: {} }));
  commit("base");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "fixture", dependencies: { esbuild: "^0.28.0" } }));
  writeFileSync(join(dir, "package-lock.json"), JSON.stringify({ packages: {
    "node_modules/esbuild": { version: "0.28.1" },
    "node_modules/hidden": { version: "0.2.0" },
  } }));
  commit("dependency");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const gitPath = Bun.which("git");
  if (gitPath === null) throw Error("Git fixture needs git");
  symlinkSync(gitPath, join(bin, "git"));
  const invoke = (...flags: string[]) => execFileSync(process.execPath, [
    join(import.meta.dir, "../src/cli.ts"), "HEAD^..HEAD", "--no-fetch", "--no-registry", ...flags,
  ], { cwd: dir, env: { ...ISOLATED_GIT_ENV, PATH: bin, FOOTPRINT_GRAFT: "/missing-graft" }, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  const results = invoke().trim().split("\n").map((line) => JSON.parse(line)).filter((line) => line.event === "result");
  expect(results.map((line) => line._schema.id)).toEqual([
    "footprint.composition", "footprint.landing", "footprint.blast_radius", "footprint.dependency_registry", "footprint.credential_evidence", "footprint.patch_comparisons", "footprint.overlap", "footprint.cochanges",
  ]);
  const record = results.find((line) => line._schema.id === REGISTRY_TYPE.id);
  const ajv = new Ajv2020({ strict: false });
  addFormats(ajv);
  expect(ajv.validate(REGISTRY_SCHEMA, record)).toBe(true);
  expect(record.packages).toEqual([{
    name: "esbuild", registry: "npm", manifest: "package.json", requested: "^0.28.0", lockfile: "package-lock.json",
    locked_version: "0.28.1", facts: [], limitations: [{ field: "Registry lookup", reason: "Registry lookups were disabled for this run." }],
  }]);
  const report = invoke("--human");
  expect(report).toContain("`esbuild` (npm) | `0.28.1`");
  expect(report).toContain("Registry evidence for changed dependencies.");
});

test("recognizes private scoped registry routing before looking up an omitted resolved URL", async () => {
  const map = new Map([
    ["head:package.json", JSON.stringify({ dependencies: { "@example/private-fixture": "^1.2.0" } })],
    ["head:package-lock.json", JSON.stringify({ packages: { "node_modules/@example/private-fixture": { version: "1.2.3" } } })],
    ["head:.npmrc", "@example:registry=https://packages.example.invalid/\nomit-lockfile-registry-resolved=true\n"],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "package.json", added: 1, removed: 0, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toMatchObject([{ name: "@example/private-fixture", reason: "non_registry_source" }]);
  expect(result.dependencies[0]?.locked).toBeUndefined();
});

test("npm shrinkwrap remains authoritative when an ignored package lock changes", async () => {
  const manifest = JSON.stringify({ dependencies: { example: "^1.0.0" } });
  const lock = (version: string) => JSON.stringify({ packages: { "node_modules/example": { version } } });
  const map = new Map([
    ["base:package.json", manifest], ["head:package.json", manifest],
    ["base:npm-shrinkwrap.json", lock("1.2.0")], ["head:npm-shrinkwrap.json", lock("1.2.0")],
    ["base:package-lock.json", lock("1.0.0")], ["head:package-lock.json", lock("1.3.0")],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "package-lock.json", added: 1, removed: 1, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toEqual([]);
});

test("an added lockfile alone does not prove an existing direct dependency changed", async () => {
  const manifest = JSON.stringify({ dependencies: { example: "^1.0.0" } });
  const map = new Map([
    ["base:package.json", manifest], ["head:package.json", manifest],
    ["head:package-lock.json", JSON.stringify({ packages: { "node_modules/example": { version: "1.3.0" } } })],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "package-lock.json", added: 1, removed: 0, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toEqual([]);
  expect(result.unavailableManifests).toEqual(["package.json"]);
});

test("resolves direct dependency changes declared by a virtual Cargo workspace", async () => {
  const manifest = '[workspace]\nmembers = ["crates/demo"]\n[workspace.dependencies]\nserde = "1"\n';
  const lock = (version: string) => [
    "[[package]]", 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["serde"]', "",
    "[[package]]", 'name = "serde"', 'version = "' + version + '"',
    'source = "registry+https://github.com/rust-lang/crates.io-index"',
  ].join("\n");
  const member = '[package]\nname = "demo"\n[dependencies]\nserde = { workspace = true }\n';
  const map = new Map([
    ["base:Cargo.toml", manifest], ["head:Cargo.toml", manifest],
    ["base:crates/demo/Cargo.toml", member], ["head:crates/demo/Cargo.toml", member],
    ["base:Cargo.lock", lock("1.0.0")], ["head:Cargo.lock", lock("1.0.1")],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "Cargo.lock", added: 1, removed: 1, binary: false }];
  const evidence = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(evidence).toEqual({
    dependencies: [{
      name: "serde", requested: "1", manifest: "Cargo.toml", registry: "crates.io",
      lockfile: "Cargo.lock", previousVersion: "1.0.0", locked: { version: "1.0.1" },
    }],
    unavailableManifests: [],
  });
});

test("quoted npmrc routing suppresses a public lookup", async () => {
  const map = new Map([
    ["head:package.json", JSON.stringify({ dependencies: { "@example/private-fixture": "^1.2.0" } })],
    ["head:package-lock.json", JSON.stringify({ packages: { "node_modules/@example/private-fixture": { version: "1.2.3" } } })],
    ["head:.npmrc", '"@example:registry" = "https://packages.example.invalid/npm/"\n"omit-lockfile-registry-resolved" = true\n'],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "package.json", added: 1, removed: 0, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toMatchObject([{ name: "@example/private-fixture", reason: "non_registry_source" }]);
  expect(result.dependencies[0]?.locked).toBeUndefined();
});

test("does not attach an unused workspace declaration to an unrelated Cargo member pin", async () => {
  const base = '[workspace]\nmembers = ["crates/demo"]\n';
  const lock = [
    "[[package]]", 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["syn"]', "",
    "[[package]]", 'name = "syn"', 'version = "2.0.111"',
    'source = "registry+https://github.com/rust-lang/crates.io-index"',
  ].join("\n");
  const member = '[package]\nname = "demo"\n[dependencies]\nsyn = "2"\n';
  const map = new Map([
    ["base:Cargo.toml", base], ["head:Cargo.toml", base + '[workspace.dependencies]\nsyn = "1.0.109"\n'],
    ["base:Cargo.lock", lock], ["head:Cargo.lock", lock],
    ["base:crates/demo/Cargo.toml", member], ["head:crates/demo/Cargo.toml", member],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "Cargo.toml", added: 2, removed: 0, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toMatchObject([{ name: "syn", reason: "exact_version_unavailable" }]);
  expect(result.dependencies[0]?.locked).toBeUndefined();
});

test("npm workspace configuration cannot override an observed private route", async () => {
  const map = new Map([
    ["head:package.json", JSON.stringify({ workspaces: ["apps/*"] })],
    ["head:.npmrc", "@example:registry=https://packages.example.invalid/\nomit-lockfile-registry-resolved=true\n"],
    ["head:apps/demo/.npmrc", "@example:registry=https://registry.npmjs.org/\n"],
    ["head:apps/demo/package.json", JSON.stringify({ dependencies: { "@example/private-fixture": "1.2.3" } })],
    ["head:package-lock.json", JSON.stringify({ packages: { "node_modules/@example/private-fixture": { version: "1.2.3" } } })],
  ]);
  const reader = { async readFile(commit: string, path: string) { return map.get(commit + ":" + path) ?? null; } };
  const changes = [{ path: "apps/demo/package.json", added: 1, removed: 0, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies).toMatchObject([{ name: "@example/private-fixture", reason: "exact_version_unavailable" }]);
  expect(result.dependencies[0]?.locked).toBeUndefined();
});

for (const fixture of [
  {
    lock: "package-lock.json", file: "package.json", registry: "npm",
    root: JSON.stringify({ workspaces: ["apps/*", "!apps/excluded/*"] }),
    member: JSON.stringify({ dependencies: { sample: "^1" } }), requested: "^1",
    pin: (version: string) => JSON.stringify({ packages: {
      "apps/demo": {}, "node_modules/sample": { version },
      "node_modules/other": {}, "vendor/other": {},
    } }),
  },
  {
    lock: "pnpm-lock.yaml", file: "package.json", registry: "npm",
    root: "{}", member: JSON.stringify({ dependencies: { sample: "^1" } }), requested: "^1",
    pin: (version: string) => "importers:\n  apps/demo:\n    dependencies:\n      sample: " + version,
  },
  {
    lock: "Cargo.lock", file: "Cargo.toml", registry: "crates.io",
    root: '[workspace]\nmembers = ["apps/*", "vendor/*"]\nexclude = ["vendor/other"]',
    member: '[package]\nname = "demo"\n[dependencies]\nsample = "1"', requested: "1",
    pin: (version: string) => [
      "[[package]]", 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["sample"]',
      "[[package]]", 'name = "sample"', 'version = "' + version + '"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
    ].join("\n"),
  },
  {
    lock: "uv.lock", file: "pyproject.toml", registry: "PyPI",
    root: '[tool.uv.workspace]\nmembers = ["apps/demo"]',
    member: '[project]\nname = "demo"\ndependencies = ["sample>=1"]', requested: "sample>=1",
    pin: (version: string) => [
      "[[package]]", 'name = "sample"', 'version = "' + version + '"',
      'source = { registry = "https://pypi.org/simple" }',
    ].join("\n"),
  },
] as const) {
  test("shared lockfile reports only the covered member pin for " + fixture.lock, async () => {
    const root = "repo/" + fixture.file;
    const manifest = "repo/apps/demo/" + fixture.file;
    const unrelated = "repo/vendor/other/" + fixture.file;
    const lockfile = "repo/" + fixture.lock;
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === lockfile) return fixture.pin(commit === "head" ? "1.1.0" : "1.0.0");
        if (path === root) return fixture.root;
        if (path === manifest || path === unrelated) return fixture.member;
        return null;
      },
      async targetCandidatePaths() { return [manifest, unrelated]; },
    };
    const changes = [{ path: lockfile, added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: [{
        manifest, lockfile, name: "sample", requested: fixture.requested, registry: fixture.registry,
        previousVersion: "1.0.0", locked: {
          version: "1.1.0", ...(fixture.registry === "PyPI" ? { artifacts: [] } : {}),
        },
      }],
      unavailableManifests: [],
    });
  });
}

async function npmWorkspaceChange(
  workspaces: readonly string[], lookup: "absent" | "present" | "failed" | "missing" = "absent",
) {
  const searched = new Set<string>();
  const manifests = new Map<string, Set<string>>();
  const reader = {
    ...(lookup === "missing" ? {} : {
      async targetCandidatePaths(commit: string) {
        if (searched.has(commit)) throw new Error("repeated ancestor search");
        searched.add(commit);
        if (lookup === "failed") return { code: "git.read_failed", reason: "fixture failure" };
        return ["package.json", "apps/demo/package.json", "apps/other/package.json", "apps/.hidden/package.json",
          "vendor/other/package.json", ...Array.from({ length: 22 }, (_, index) => "apps/lib" + index + "/package.json"),
          ...(lookup === "present" ? ["apps/package.json"] : [])];
      },
    }),
    async readFile(commit: string, path: string) {
      if (path.endsWith("package.json")) {
        const seen = manifests.get(commit) ?? new Set<string>();
        seen.add(path);
        if (seen.size > 24) throw new Error("exceeded manifest budget");
        manifests.set(commit, seen);
      }
      if (path === "package.json") return JSON.stringify({ workspaces });
      if (path === "apps/package.json" && lookup === "present") return JSON.stringify({ workspaces: ["demo"] });
      if (path.startsWith("apps/lib") && path.endsWith("/package.json")) return "{}";
      if (path === "package-lock.json") return JSON.stringify({ packages: {
        "apps/demo": {}, "apps/other": {}, "apps/.hidden": {}, "vendor/other": {},
        "node_modules/sample": { version: commit === "head" ? "1.1.0" : "1.0.0" },
      } });
      if (["apps/demo/package.json", "apps/other/package.json", "apps/.hidden/package.json", "vendor/other/package.json"].includes(path)) {
        return JSON.stringify({ name: path.split("/").slice(0, 2).join("-"), dependencies: { sample: "^1" } });
      }
      return null;
    },
  };
  const changes = [{ path: "package-lock.json", added: 1, removed: 1, binary: false }];
  return gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
}

for (const workspaces of [
  ["apps/*/", "!apps/other"],
  ["apps/*", "!apps/other/"],
  [...Array.from({ length: 22 }, (_, index) => "apps/lib" + index), "apps/lib0/", "apps/demo"],
]) {
  test("workspace directory slashes preserve membership and budget for " + workspaces[0], async () => {
    const result = await npmWorkspaceChange(workspaces);
    expect(result.dependencies.map(({ manifest }) => manifest)).toEqual(["apps/demo/package.json"]);
    expect(result.unavailableManifests).toEqual([]);
  });
}

for (const malformed of ["!", "apps/[", "!" + "*".repeat(65537)]) {
  test("workspace pattern failure leaves visible limitations for " + malformed.slice(0, 8), async () => {
    const result = await npmWorkspaceChange(["apps/*", malformed]);
    expect(result).toEqual({ dependencies: [], unavailableManifests: ["package.json"] });
  });
}

for (const [workspaces, expected] of [
  [["!(vendor)/*"], ["apps/demo/package.json", "apps/other/package.json"]],
  [["!(vendor)/*/", "!apps/other/"], ["apps/demo/package.json"]],
  [["!(vendor)/*", "!!(vendor)/other"], ["apps/demo/package.json"]],
] as const) {
  test("npm extglob includes workspace members for " + workspaces.join(", "), async () => {
    const result = await npmWorkspaceChange(workspaces);
    expect(result.dependencies.map(({ manifest }) => manifest)).toEqual([...expected]);
    expect(result.unavailableManifests).toEqual([]);
  });
}

async function memberPins(workspaces: readonly string[], directories: readonly string[], files = new Map<string, string>()) {
  const manifests = directories.map((dir) => dir + "/package.json");
  const reader = {
    async readFile(commit: string, path: string) {
      if (path === "package.json") return JSON.stringify({ workspaces });
      if (path === "package-lock.json") return JSON.stringify({ packages: {
        ...Object.fromEntries(directories.map((dir) => [dir, {}])),
        "node_modules/sample": { version: commit === "head" ? "1.1.0" : "1.0.0" },
      } });
      if (manifests.includes(path)) return JSON.stringify({ dependencies: { sample: "^1" } });
      return files.get(path) ?? null;
    },
  };
  const changes = [{ path: "package-lock.json", added: 1, removed: 1, binary: false }];
  return gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
}

for (const pattern of ["..demo", "..d*"]) {
  test("workspace child is distinct from a parent segment for " + pattern, async () => {
    const result = await memberPins([pattern, "../other"], ["..demo", "../other", "vendor/other"]);
    expect(result.dependencies.map(({ manifest }) => manifest)).toEqual(["..demo/package.json"]);
    expect(result.unavailableManifests).toEqual([]);
  });
}

test("workspace pins at seven and eight levels respect nearer locks and disclose deeper limits", async () => {
  const seven = "a/b/c/d/e/f/g";
  const eight = seven + "/h";
  const nested = seven + "/nested";
  const deeper = eight + "/i";
  const independent = seven + "/independent";
  const members = [seven, eight, nested, independent, deeper];
  const result = await memberPins(members, members, new Map([
    [nested + "/package-lock.json", "{}"],
    [independent + "/npm-shrinkwrap.json", "{}"],
  ]));
  expect(result.dependencies.map(({ manifest }) => manifest)).toEqual([
    seven + "/package.json", eight + "/package.json", nested + "/package.json",
  ]);
  expect(result.unavailableManifests).toEqual([deeper + "/package.json"]);
});

test("workspace pin at eight levels includes root registry routing", async () => {
  const member = "a/b/c/d/e/f/g/h";
  const members = [member];
  const publicResult = await memberPins(members, members, new Map([[".npmrc", "registry=https://registry.npmjs.org/"]]));
  expect(publicResult.dependencies.map(({ manifest }) => manifest)).toEqual([member + "/package.json"]);
  const privateResult = await memberPins(members, members, new Map([[".npmrc", "registry=https://private.example/"]]));
  expect(privateResult.dependencies).toEqual([]);
});

test("a workspace member discloses unavailable registry settings at the lock root", async () => {
  const members = ["a/b/c/d/e/f/g/h"];
  const result = await memberPins(members, members, new Map([[".npmrc", "registry="]]));
  expect(result).toEqual({ dependencies: [], unavailableManifests: ["a/b/c/d/e/f/g/h/package.json"] });
});

for (const edit of ["root only", "stale lock", "description", "standalone", "public", "equal"] as const) {
  test("registry disclosure for unchanged npm requirements with " + edit, async () => {
    const dir = "a/b/c/d/e/f/g/h";
    const manifest = edit === "standalone" ? "package.json" : dir + "/package.json";
    const local = dir + "/package-lock.json";
    const pin = (version: string) => JSON.stringify({ packages: { "node_modules/sample": { version } } });
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === ".npmrc") return edit === "public" || edit === "equal" ? "registry=https://registry.npmjs.org/" : "registry=";
        if (path === manifest) return JSON.stringify({
          dependencies: { sample: "^1" }, ...(edit === "description" ? { description: commit } : {}),
        });
        if (path === "package.json") return JSON.stringify({ workspaces: [dir] });
        if (path === "package-lock.json") return pin(commit === "head" && edit !== "equal" ? "1.1.0" : "1.0.0");
        if (path === local) return pin(commit === "head" && edit === "stale lock" ? "0.9.0" : "0.8.0");
        return null;
      },
    };
    const paths = ["package-lock.json"];
    if (edit === "stale lock") paths.push(local);
    if (edit === "description") paths.push(manifest);
    const changes = paths.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: edit === "public" ? [{
        name: "sample", registry: "npm", requested: "^1", manifest, lockfile: "package-lock.json",
        previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }] : [],
      unavailableManifests: edit === "public" || edit === "equal" ? [] : [manifest],
    });
  });
}

test("npm workspace pins use the root lock at both commits despite stale member locks", async () => {
  const member = "apps/demo";
  const stale = JSON.stringify({ packages: { "node_modules/sample": { version: "0.9.0" } } });
  const result = await memberPins([member], [member], new Map([[member + "/package-lock.json", stale]]));
  expect(result.dependencies).toEqual([{
    name: "sample", registry: "npm", requested: "^1", manifest: member + "/package.json",
    lockfile: "package-lock.json", previousVersion: "1.0.0", locked: { version: "1.1.0" },
  }]);
});

test("implicit Cargo members follow in-tree paths through cycles, inheritance and exclusions", async () => {
  const manifests = new Map([
    ["repo/Cargo.toml", '[workspace]\nmembers = ["apps/main"]\nexclude = ["skip"]\n[workspace.dependencies]\nbridge = { path = "lib/bridge" }'],
    ["repo/apps/main/Cargo.toml", '[package]\nname = "app"\n[dependencies]\nbridge = { workspace = true }'],
    ["repo/lib/bridge/Cargo.toml", '[package]\nname = "bridge"\n[build-dependencies]\ncore = { path = "../core" }\nskip = { path = "../../skip/one" }\nout = { path = "../../../outside" }'],
    ["repo/lib/core/Cargo.toml", '[package]\nname = "core"\n[dependencies]\nsample = "1"\napp = { path = "../../apps/main" }'],
    ["repo/skip/one/Cargo.toml", '[package]\nname = "skip"\n[dependencies]\nsample = "1"'],
    ["outside/Cargo.toml", '[package]\nname = "out"\n[dependencies]\nsample = "1"'],
  ]);
  const reader = {
    async readFile(commit: string, path: string) {
      if (path !== "repo/Cargo.lock") return manifests.get(path) ?? null;
      return [
        ...["core", "skip", "out"].flatMap((name) => ["[[package]]", 'name = "' + name + '"', 'version = "0.1.0"', 'dependencies = ["sample"]']),
        "[[package]]", 'name = "sample"', 'version = "' + (commit === "base" ? "1.0.0" : "1.1.0") + '"',
        'source = "registry+https://github.com/rust-lang/crates.io-index"',
      ].join("\n");
    },
  };
  const changes = [{ path: "repo/Cargo.lock", added: 1, removed: 1, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies.map(({ manifest, name, locked }) => [manifest, name, locked?.version]))
    .toEqual([["repo/lib/core/Cargo.toml", "sample", "1.1.0"]]);
  expect(result.unavailableManifests).toEqual([]);
});

for (const extra of [0, 1]) {
  test("implicit Cargo members respect the manifest budget with extra manifests: " + extra, async () => {
    const reader = {
      async readFile(_commit: string, path: string) {
        if (path === "Cargo.lock") return "";
        if (path === "Cargo.toml") return '[workspace]\nmembers = ["lib0"]\n[workspace.dependencies]\nserde = "1"';
        const index = /^lib(\d+)\/Cargo.toml$/.exec(path)?.[1];
        if (index === undefined) return null;
        if (Number(index) >= 23 - extra) throw new Error("read beyond the 24 manifest budget");
        return '[package]\nname = "lib' + index + '"\n[dependencies]\nnext = { path = "../lib' + (Number(index) + 1) + '" }';
      },
    };
    const changes = [{ path: "Cargo.lock", added: 1, removed: 1, binary: false }];
    if (extra) changes.push({ path: "other/package.json", added: 1, removed: 1, binary: false });
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.unavailableManifests).toEqual(["lib" + (23 - extra) + "/Cargo.toml"]);
  });
}

for (const rootVersion of ["1.1.0", "1.2.0"]) {
  test("joining an npm workspace compares the standalone pin with root " + rootVersion, async () => {
    const member = "apps/demo/package.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === "package.json") return JSON.stringify({
          workspaces: commit === "base" ? ["apps/*", "!apps/demo"] : ["apps/*"],
        });
        if (path === "apps/demo/package-lock.json") {
          return JSON.stringify({ packages: { "node_modules/sample": { version: "1.0.0" } } });
        }
        if (path === "package-lock.json") return JSON.stringify({ packages: {
          ...(commit === "head" ? { "apps/demo": {} } : {}),
          "node_modules/sample": { version: commit === "base" ? "1.1.0" : rootVersion },
        } });
        return null;
      },
    };
    const changes = ["package.json", "package-lock.json"].map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies).toEqual([{
      name: "sample", registry: "npm", requested: "^1", manifest: member,
      lockfile: "package-lock.json", previousVersion: "1.0.0", locked: { version: rootVersion },
    }]);
  });
}

for (const [root, version, rootLockChanged, reverse] of [
  ["", "1.2.0", true, false],
  ["", "1.2.0", false, true],
  ["repo/", "1.1.0", false, false],
  ["repo/", "1.2.0", true, true],
] as const) {
  test("departing npm member uses the workspace base pin for " + [root, version, rootLockChanged, reverse].join(" "), async () => {
    const member = root + "apps/demo/package.json";
    const localLock = root + "apps/demo/package-lock.json";
    const rootManifest = root + "package.json";
    const rootLock = root + "package-lock.json";
    const reader = {
      async targetCandidatePaths() { return [rootManifest, member]; },
      async readFile(commit: string, path: string) {
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === rootManifest) return JSON.stringify({
          workspaces: commit === "base" ? ["apps/*"] : ["apps/*", "!apps/demo"],
        });
        if (path === rootLock || path === localLock) {
          const pin = path === rootLock ? "1.1.0" : commit === "base" ? "1.0.0" : version;
          return JSON.stringify({ packages: {
            ...(path === rootLock && (commit === "base" || !rootLockChanged) ? { "apps/demo": {} } : {}),
            "node_modules/sample": { version: pin },
          } });
        }
        return null;
      },
    };
    const files = [rootManifest, ...(rootLockChanged ? [rootLock] : []), localLock];
    const changes = (reverse ? files.reverse() : files).map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: version === "1.1.0" ? [] : [{
        name: "sample", registry: "npm", requested: "^1", manifest: member,
        lockfile: localLock, previousVersion: "1.1.0", locked: { version },
      }],
      unavailableManifests: [],
    });
  });
}

test("an empty uv workspace keeps the root project's direct pin", async () => {
  const reader = {
    async readFile(commit: string, path: string) {
      if (path === "pyproject.toml") return '[project]\nname = "demo"\ndependencies = ["sample>=1"]\n[tool.uv.workspace]';
      if (path === "uv.lock") return [
        "[[package]]", 'name = "sample"', 'version = "' + (commit === "head" ? "1.1.0" : "1.0.0") + '"',
        'source = { registry = "https://pypi.org/simple" }',
      ].join("\n");
      return null;
    },
  };
  const changes = [{ path: "uv.lock", added: 1, removed: 1, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies.map(({ name, previousVersion, locked }) => [name, previousVersion, locked?.version]))
    .toEqual([["sample", "1.0.0", "1.1.0"]]);
  expect(result.unavailableManifests).toEqual([]);
});

// Membership checked against cargo metadata --offline --no-deps (Cargo 1.100.1).
for (const [members, exclude, expected] of [
  [["app", "crates/*"], ["vendor"], ["crates/.hidden"]],
  [["app", "vendor/*"], ["vendor"], []],
  [["app", "vendor/explicit"], ["vendor"], ["vendor/explicit", "vendor/explicit/inner"]],
  [["app", "vendor/helper"], ["vendor/helper"], ["vendor/helper"]],
  [["app"], ["vendor/*"], ["vendor/helper"]],
] as const) {
  test("Cargo membership for " + members.join(",") + " excluding " + exclude.join(","), async () => {
    const packages = new Map([
      ["crates/.hidden", "hidden"], ["vendor/helper", "helper"],
      ["vendor/explicit", "explicit"], ["vendor/explicit/inner", "inner"],
    ]);
    const reader = {
      async targetCandidatePaths() { return [...packages.keys()].map((dir) => dir + "/Cargo.toml"); },
      async readFile(commit: string, path: string) {
        if (path === "Cargo.toml") return "[workspace]\nmembers = " + JSON.stringify(members) + "\nexclude = " + JSON.stringify(exclude);
        if (path === "app/Cargo.toml") return '[package]\nname = "app"\n[dependencies]\nhelper = { path = "../vendor/helper" }';
        if (path === "Cargo.lock") return [
          ...[...packages.values()].flatMap((name) => ["[[package]]", 'name = "' + name + '"', 'version = "0.1.0"', 'dependencies = ["sample"]']),
          "[[package]]", 'name = "sample"', 'version = "' + (commit === "base" ? "1.0.0" : "1.1.0") + '"',
          'source = "registry+https://github.com/rust-lang/crates.io-index"',
        ].join("\n");
        const name = packages.get(path.replace(/\/Cargo\.toml$/, ""));
        if (name === undefined) return null;
        return '[package]\nname = "' + name + '"\n[dependencies]\nsample = "1"' +
          (name === "explicit" ? '\ninner = { path = "./inner" }' : "");
      },
    };
    const changes = [{ path: "Cargo.lock", added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies.map(({ manifest }) => manifest)).toEqual(expected.map((dir) => dir + "/Cargo.toml"));
    expect(result.unavailableManifests).toEqual([]);
  });
}

for (const scenario of ["descriptions", "join", "depart", "unreadable declaration", "unreadable lock"] as const) {
  test("unchanged npm locks use each tree's declaration for " + scenario, async () => {
    const member = "apps/demo/package.json";
    const localLock = "apps/demo/package-lock.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (commit === "head" && ((scenario === "unreadable declaration" && path === "package.json") ||
          (scenario === "unreadable lock" && path === "package-lock.json"))) {
          return { code: "git.read_failed", reason: "fixture unavailable" };
        }
        if (path === member) return JSON.stringify({ description: commit, dependencies: { sample: "^1" } });
        if (path === "package.json") {
          const standalone = (scenario === "join" && commit === "base") || (scenario === "depart" && commit === "head");
          return JSON.stringify({ description: commit, workspaces: standalone ? [] : ["apps/*"] });
        }
        if (path === "package-lock.json" || path === localLock) {
          return JSON.stringify({ packages: {
            ...(path === localLock ? {} : { "apps/demo": {} }),
            "node_modules/sample": { version: path === localLock ? "1.0.0" : "1.1.0" },
          } });
        }
        return null;
      },
    };
    const changes = ["package.json", member].map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    const join = scenario === "join";
    expect(result).toEqual({
      dependencies: join || scenario === "depart" ? [{
        name: "sample", registry: "npm", requested: "^1", manifest: member,
        lockfile: join ? "package-lock.json" : localLock,
        previousVersion: join ? "1.0.0" : "1.1.0", locked: { version: join ? "1.1.0" : "1.0.0" },
      }] : [],
      unavailableManifests: scenario === "unreadable declaration" ? [member, "package.json"]
        : scenario === "unreadable lock" ? [member] : [],
    });
  });
}

for (const scenario of ["explicit", "implicit", "joining"] as const) {
  test("stale member Cargo.lock respects the workspace owner for " + scenario, async () => {
    const member = "repo/lib/Cargo.toml";
    const lock = (version: string) => [
      "[[package]]", 'name = "lib"', 'version = "0.1.0"', 'dependencies = ["sample"]',
      "[[package]]", 'name = "sample"', 'version = "' + version + '"',
      'source = "registry+https://github.com/rust-lang/crates.io-index"',
    ].join("\n");
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "repo/Cargo.toml") {
          if (scenario === "implicit") return '[workspace]\nmembers = ["app"]';
          if (scenario === "joining" && commit === "base") return '[workspace]\nmembers = []';
          return '[workspace]\nmembers = ["lib"]';
        }
        if (path === "repo/app/Cargo.toml") return '[package]\nname = "app"\n[dependencies]\nlib = { path = "../lib" }';
        if (path === member) return '[package]\nname = "lib"\n[dependencies]\nsample = "1"';
        if (path === "repo/Cargo.lock") return lock(commit === "base" ? "1.1.0" : "1.2.0");
        if (path === "repo/lib/Cargo.lock") return lock("1.0.0");
        return null;
      },
    };
    const files = scenario === "joining" ? ["repo/Cargo.toml", "repo/Cargo.lock"] : ["repo/Cargo.lock"];
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: [{
        name: "sample", registry: "crates.io", manifest: member, requested: "1", lockfile: "repo/Cargo.lock",
        previousVersion: scenario === "joining" ? "1.0.0" : "1.1.0", locked: { version: "1.2.0" },
      }],
      unavailableManifests: [],
    });
  });
}

for (const join of [false, true]) {
  for (const rootChanged of [false, true]) {
    for (const effectiveChange of [false, true]) {
      test("moving npm package " + (join ? "into" : "out of") + " an unchanged glob, root lock changed " +
        rootChanged + ", effective change " + effectiveChange, async () => {
        const from = join ? "independent/demo" : "apps/demo";
        const to = join ? "apps/demo" : "independent/demo";
        const path = to + "/package.json";
        const rootLock = "package-lock.json";
        const localLock = to + "/package-lock.json";
        const before = join && effectiveChange ? "1.0.0" : "1.1.0";
        const after = !join && effectiveChange ? "1.2.0" : "1.1.0";
        const reader = {
          async targetCandidatePaths() { return ["package.json", path]; },
          async readFile(commit: string, file: string) {
            const dir = commit === "base" ? from : to;
            if (file === "package.json") return JSON.stringify({ workspaces: ["apps/*"] });
            if (file === dir + "/package.json") return JSON.stringify({ dependencies: { sample: "^1" } });
            if (file === rootLock) return JSON.stringify({ packages: {
              ...((rootChanged ? dir : from) === "apps/demo" ? { "apps/demo": {} } : {}),
              "node_modules/sample": { version: "1.1.0" },
            } });
            if (file === dir + "/package-lock.json") return JSON.stringify({ packages: {
              "node_modules/sample": { version: dir === "apps/demo" ? "1.0.0" : join ? before : after },
            } });
            return null;
          },
        };
        const counts = { added: 1, removed: 1, binary: false };
        const changes = [
          { ...counts, path, previousPath: from + "/package.json" },
          { ...counts, path: localLock, previousPath: from + "/package-lock.json" },
          ...(rootChanged ? [{ ...counts, path: rootLock }] : []),
        ];
        const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
        expect(result).toEqual({
          dependencies: effectiveChange ? [{
            name: "sample", registry: "npm", requested: "^1", manifest: path,
            lockfile: join ? rootLock : localLock, previousVersion: before, locked: { version: after },
          }] : [],
          unavailableManifests: [],
        });
      });
    }
  }
}

for (const limit of ["depth", "manifest count", "unreadable parent"]) {
  test("moving npm package discloses incomplete ownership from " + limit, async () => {
    const path = "new/demo/package.json";
    const previousPath = (limit === "depth" ? "a/b/c/d/e/f/g/h/i" : "old/demo") + "/package.json";
    const reader = {
      async readFile(commit: string, file: string) {
        if (file === (commit === "base" ? previousPath : path)) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (limit === "unreadable parent" && file === "old/package.json") return { code: "git.read_failed", reason: "unavailable" };
        if (limit === "manifest count" && file === "old/package.json") throw new Error("manifest budget exceeded");
        return null;
      },
    };
    const counts = { added: 1, removed: 1, binary: false };
    const changes = [
      { ...counts, path, previousPath },
      ...Array.from({ length: limit === "manifest count" ? 23 : 0 }, (_, i) => ({ ...counts, path: "p" + i + "/package.json" })),
    ];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({ dependencies: [], unavailableManifests: [path] });
  });
}

for (const [disable, version] of [[true, "1.2.0"], [true, "1.1.0"], [false, "1.2.0"]] as const) {
  test("member lock alone checks ancestor ownership, root disabled " + disable + ", local pin " + version, async () => {
    const manifest = "apps/demo/package.json";
    const lockfile = "apps/demo/package-lock.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === manifest) return JSON.stringify({ dependencies: { sample: "^1" } });
        const root = disable && commit === "head" ? "package.json.disabled" : "package.json";
        if (path === root) return JSON.stringify({ workspaces: ["apps/*"] });
        if (path === "package-lock.json" || path === lockfile) {
          const pin = path === lockfile ? commit === "base" ? "1.0.0" : version : "1.1.0";
          return JSON.stringify({ packages: { "node_modules/sample": { version: pin } } });
        }
        return null;
      },
    };
    const counts = { added: 1, removed: 1, binary: false };
    const changes = [
      { ...counts, path: lockfile },
      ...(disable ? [{ ...counts, path: "package.json.disabled", previousPath: "package.json" }] : []),
    ];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: disable && version !== "1.1.0" ? [{
        name: "sample", registry: "npm", requested: "^1", manifest, lockfile,
        previousVersion: "1.1.0", locked: { version },
      }] : [],
      unavailableManifests: [],
    });
  });
}

function cargoSamplePin(version: string, owner = "lib") {
  return [
    "[[package]]", 'name = "' + owner + '"', 'version = "0.1.0"', 'dependencies = ["sample"]',
    "[[package]]", 'name = "sample"', 'version = "' + version + '"',
    'source = "registry+https://github.com/rust-lang/crates.io-index"',
  ].join("\n");
}

for (const failure of ["unreadable", "budget", "complete"] as const) {
  test("Cargo base membership via an implicit chain with traversal " + failure, async () => {
    const manifest = "lib/Cargo.toml";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "Cargo.toml") return commit === "base" ? '[workspace]\nmembers = ["lib0"]' : '[workspace]\nmembers = ["lib"]';
        if (path === manifest) return '[package]\nname = "lib"\n[dependencies]\nsample = "1"';
        if (path === "Cargo.lock") return cargoSamplePin(commit === "base" ? "1.1.0" : "1.2.0");
        if (path === "lib/Cargo.lock") return cargoSamplePin("1.0.0");
        const index = /^lib(\d+)\/Cargo.toml$/.exec(path)?.[1];
        if (index === undefined) return null;
        if (failure === "unreadable") return { code: "git.read_failed", reason: "unavailable" };
        if (Number(index) >= 22) throw new Error("exceeded manifest budget");
        const target = failure === "complete" ? "lib" : "lib" + (Number(index) + 1);
        return '[package]\nname = "lib' + index + '"\n[dependencies]\nnext = { path = "../' + target + '" }';
      },
    };
    const changes = ["Cargo.toml", "Cargo.lock"].map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies.map(({ previousVersion }) => previousVersion)).toEqual(failure === "complete" ? ["1.1.0"] : []);
    expect(result.unavailableManifests).toEqual(failure === "complete" ? [] : [manifest]);
  });
}

for (const changedLocks of [true, false]) {
  test("moving a crate resolves both Cargo roots, changed locks " + changedLocks, async () => {
    const path = "b/crates/lib/Cargo.toml";
    const previousPath = "a/crates/lib/Cargo.toml";
    const reader = {
      async targetCandidatePaths(commit: string) { return [commit === "base" ? previousPath : path]; },
      async readFile(commit: string, file: string) {
        if (file === "a/Cargo.toml" || file === "b/Cargo.toml") return '[workspace]\nmembers = ["crates/*"]';
        if (file === (commit === "base" ? previousPath : path)) return '[package]\nname = "lib"\n[dependencies]\nsample = "1"';
        if (file === "a/Cargo.lock" || file === "b/Cargo.lock") {
          if (changedLocks && (commit === "base") !== file.startsWith("a/")) return "";
          return cargoSamplePin(file.startsWith("a/") ? "1.1.0" : "1.2.0");
        }
        if (file.endsWith("/lib/Cargo.lock")) return cargoSamplePin("1.0.0");
        return null;
      },
    };
    const counts = { added: 1, removed: 1, binary: false };
    const changes = [
      { path, previousPath, ...counts },
      ...(changedLocks ? ["a/Cargo.lock", "b/Cargo.lock"].map((path) => ({ path, ...counts })) : []),
    ];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: [{
        name: "sample", registry: "crates.io", requested: "1", manifest: path, lockfile: "b/Cargo.lock",
        previousVersion: "1.1.0", locked: { version: "1.2.0" },
      }],
      unavailableManifests: [],
    });
  });
}

for (const ecosystem of ["npm", "Cargo"] as const) {
  for (const inward of [true, false]) {
    for (const version of ["1.1.0", "1.2.0"]) {
      for (const edit of [false, true]) {
        const direction = inward ? "inward" : "outward";
        test(ecosystem + " workspace transfer " + direction + " to " + version + ", description edit " + edit, async () => {
          const npm = ecosystem === "npm";
          const file = npm ? "package.json" : "Cargo.toml";
          const lock = npm ? "package-lock.json" : "Cargo.lock";
          const member = "apps/demo/" + file;
          const reader = {
            async targetCandidatePaths() { return [file, "apps/" + file, member]; },
            async readFile(commit: string, path: string) {
              const head = commit === "head";
              const owner = head === inward ? "apps/" : "";
              if (path === member) {
                const description = edit ? commit : "unchanged";
                return npm ? JSON.stringify({ description, dependencies: { sample: "^1" } })
                  : '[package]\nname = "lib"\ndescription = "' + description + '"\n[dependencies]\nsample = "1"';
              }
              if (path === file || path === "apps/" + file) {
                const members = path === owner + file ? [owner === "" ? "apps/*" : "demo"] : [];
                return npm ? JSON.stringify({ workspaces: members }) : "[workspace]\nmembers = " + JSON.stringify(members);
              }
              if (path === lock || path === "apps/" + lock || path === "apps/demo/" + lock) {
                const pin = path === owner + lock ? (head ? version : "1.1.0") : "1.0.0";
                return npm ? JSON.stringify({ packages: { "node_modules/sample": { version: pin } } }) : cargoSamplePin(pin);
              }
              return null;
            },
          };
          const files = [file, "apps/" + file, lock, "apps/" + lock, ...(edit ? [member] : [])];
          const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
          const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
          expect(result).toEqual({
            dependencies: version === "1.1.0" ? [] : [{
              manifest: member, registry: npm ? "npm" : "crates.io", requested: npm ? "^1" : "1",
              name: "sample", lockfile: (inward ? "apps/" : "") + lock, previousVersion: "1.1.0", locked: { version },
            }],
            unavailableManifests: [],
          });
        });
      }
    }
  }
}

for (const kind of ["npm", "shrinkwrap", "Cargo"] as const) {
  for (const entering of [false, true]) {
    for (const move of [false, true]) {
      test(kind + " ignores unrelated intermediate lock on " + (entering ? "entry" : "departure") +
        (move ? " across hierarchies" : " in place"), async () => {
        const cargo = kind === "Cargo";
        const file = cargo ? "Cargo.toml" : "package.json";
        const lock = cargo ? "Cargo.lock" : "package-lock.json";
        const unrelated = kind === "shrinkwrap" ? "npm-shrinkwrap.json" : lock;
        const independent = move ? "other/demo/" : "apps/demo/";
        const member = move ? "repo/apps/demo/" : "apps/demo/";
        const root = move ? "repo/" : "";
        const pin = (version: string) => cargo ? cargoSamplePin(version)
          : JSON.stringify({ packages: { "node_modules/sample": { version } } });
        const reader = {
          async readFile(commit: string, path: string) {
            const covered = (commit === "head") === entering;
            if (path === root + file) {
              const members = covered || move ? ["apps/demo"] : [];
              return cargo ? "[workspace]\nmembers = " + JSON.stringify(members) : JSON.stringify({ workspaces: members });
            }
            if (path === root + lock) return pin("1.1.0");
            if (path === (move ? "other/" : "apps/") + file) return cargo ? '[package]\nname = "other"' : "{}";
            if (path === (move ? "other/" : "apps/") + unrelated) return pin("1.2.0");
            if (path === (covered ? member : independent) + file) {
              return cargo ? '[package]\nname = "lib"\n[dependencies]\nsample = "1"' : JSON.stringify({ dependencies: { sample: "^1" } });
            }
            if (covered && path === member + lock) return pin("1.0.0");
            return null;
          },
        };
        const counts = { added: 1, removed: 1, binary: false };
        const path = (entering ? member : independent) + file;
        const changes = move ? [{ ...counts, path, previousPath: (entering ? independent : member) + file }]
          : [{ ...counts, path: file }, { ...counts, path: member + lock }];
        const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
        expect(result).toEqual({ dependencies: [], unavailableManifests: [path] });
      });
    }
  }
}

test("verified npm owner without a lock cannot borrow a higher package lock", async () => {
  const member = "apps/demo/package.json";
  const reader = {
    async readFile(commit: string, path: string) {
      if (path === "apps/package.json") return JSON.stringify({ workspaces: ["demo"] });
      if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
      if (path === "npm-shrinkwrap.json") return JSON.stringify({ packages: {
        "node_modules/sample": { version: commit === "base" ? "1.0.0" : "1.2.0" },
      } });
      return null;
    },
  };
  const changes = [{ path: member, added: 1, removed: 1, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result).toEqual({ dependencies: [], unavailableManifests: [member] });
});

test("pnpm importer still identifies the owner past an unrelated package lock", async () => {
  const member = "apps/demo/package.json";
  const reader = {
    async readFile(commit: string, path: string) {
      if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
      if (path === "apps/package-lock.json") return JSON.stringify({ packages: { "node_modules/sample": { version: "1.0.0" } } });
      if (path === "pnpm-lock.yaml") return "importers:\n  apps/demo:\n    dependencies:\n      sample: " +
        (commit === "base" ? "1.1.0" : "1.2.0");
      return null;
    },
  };
  const changes = [{ path: member, added: 1, removed: 1, binary: false }];
  const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
  expect(result.dependencies.map(({ lockfile, previousVersion, locked }) => [lockfile, previousVersion, locked?.version]))
    .toEqual([["pnpm-lock.yaml", "1.1.0", "1.2.0"]]);
});

for (const edit of ["none", "inner", "member", "both locks", "inner lock"] as const) {
  test("nearest npm workspace supplies the pin for overlapping declarations with edit " + edit, async () => {
    const member = "apps/demo/package.json";
    const innerChanges = edit === "both locks" || edit === "inner lock";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "package.json") return JSON.stringify({ workspaces: ["apps/demo"] });
        if (path === "apps/package.json") return JSON.stringify({
          workspaces: ["demo"], description: edit === "inner" ? commit : "inner",
        });
        if (path === member) return JSON.stringify({
          dependencies: { sample: "^1" }, description: edit === "member" ? commit : "member",
        });
        if (path === "package-lock.json" || path === "apps/package-lock.json") {
          const outer = commit === "head" && edit !== "inner lock" ? "1.1.0" : "1.0.0";
          const inner = commit === "head" && innerChanges ? "1.6.0" : "1.5.0";
          return JSON.stringify({ packages: { "node_modules/sample": { version: path === "package-lock.json" ? outer : inner } } });
        }
        return null;
      },
    };
    const files = [
      ...(innerChanges ? ["apps/package-lock.json"] : []),
      ...(edit !== "inner lock" ? ["package-lock.json"] : []),
      ...(edit === "inner" ? ["apps/package.json"] : []),
      ...(edit === "member" ? [member] : []),
    ];
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: innerChanges ? [{
        name: "sample", registry: "npm", requested: "^1", manifest: member, lockfile: "apps/package-lock.json",
        previousVersion: "1.5.0", locked: { version: "1.6.0" },
      }] : [],
      unavailableManifests: [],
    });
  });
}

for (const lookup of ["present", "failed", "missing"] as const) {
  test("nearest npm owner stays unknown at capacity with ancestor lookup " + lookup, async () => {
    const members = [...Array.from({ length: 22 }, (_, index) => "apps/lib" + index), "apps/demo"];
    const result = await npmWorkspaceChange(members, lookup);
    expect(result.dependencies).toEqual([]);
    expect(result.unavailableManifests).toContain("apps/demo/package.json");
  });
}

for (const invalid of ["base", "head", "neither", "root"] as const) {
  test("pnpm shared lock distinguishes missing importer from invalid " + invalid, async () => {
    const member = "apps/demo/package.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === "apps/pnpm-lock.yaml") return commit === invalid ? "importers: [" : "importers: {other: {}}";
        if (path === "pnpm-lock.yaml") {
          if (invalid === "root" && commit === "head") return "packages: {}";
          return "importers:\n  apps/demo:\n    dependencies:\n      sample: " + (commit === "base" ? "1.0.0" : "1.1.0");
        }
        return null;
      },
    };
    const changes = [{ path: "pnpm-lock.yaml", added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies.map(({ previousVersion, locked }) => [previousVersion, locked?.version]))
      .toEqual(invalid === "neither" ? [["1.0.0", "1.1.0"]] : []);
    expect(result.unavailableManifests).toEqual(invalid === "neither" ? [] : [invalid === "root" ? "package.json" : member]);
  });
}

for (const cargo of [true, false]) {
  for (const escaped of [true, false]) {
    const file = cargo ? "Cargo.toml" : "pyproject.toml";
    test(file + " glob membership with escaped table name " + escaped, async () => {
      const member = "crates/lib/" + file;
      const lock = cargo ? "Cargo.lock" : "uv.lock";
      const table = cargo ? escaped ? '"p\\u0061ckage"' : "package" : escaped ? '"pr\\u006fject"' : "project";
      const text = "[" + table + ']\nname = "lib"\n' +
        (cargo ? '[dependencies]\nsample = "1"' : 'dependencies = ["sample>=1"]');
      const reader = {
        async targetCandidatePaths(_commit: string, literals: readonly string[]) {
          return literals.some((literal) => text.includes(literal)) ? [member] : [];
        },
        async readFile(commit: string, path: string) {
          if (path === file) return (cargo ? "[workspace]" : "[tool.uv.workspace]") + '\nmembers = ["crates/*"]';
          if (path === member) return text;
          if (path !== lock) return null;
          const version = commit === "base" ? "1.0.0" : "1.1.0";
          return cargo ? cargoSamplePin(version) : '[[package]]\nname = "sample"\nversion = "' + version +
            '"\nsource = { registry = "https://pypi.org/simple" }';
        },
      };
      const changes = [{ path: lock, added: 1, removed: 1, binary: false }];
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result.dependencies.map(({ manifest, previousVersion, locked }) => [manifest, previousVersion, locked?.version]))
        .toEqual([[member, "1.0.0", "1.1.0"]]);
      expect(result.unavailableManifests).toEqual([]);
    });
  }
}

for (const layout of ["intermediate", "local", "root", "relocated"] as const) {
  test("nested npm workspace resolves nearest sample copy for " + layout, async () => {
    const member = "apps/demo/package.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "package.json") return JSON.stringify({ workspaces: ["apps", "apps/*"] });
        if (path === "apps/package.json") return "{}";
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path !== "package-lock.json") return null;
        const version = commit === "base" ? "1.0.0" : "1.1.0";
        return JSON.stringify({ packages: {
          apps: {}, "apps/demo": {},
          "node_modules/sample": { version: layout === "root" ? version : "2.0.0" },
          ...(layout === "root" ? {} : { "apps/node_modules/sample": { version } }),
          ...(layout === "local" || (layout === "relocated" && commit === "head")
            ? { "apps/demo/node_modules/sample": { version: layout === "local" ? "1.3.0" : version } } : {}),
        } });
      },
    };
    const changes = [{ path: "package-lock.json", added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies.map(({ manifest, previousVersion, locked }) => [manifest, previousVersion, locked?.version]))
      .toEqual(layout === "local" ? [] : [[member, "1.0.0", "1.1.0"]]);
    expect(result.unavailableManifests).toEqual([]);
  });
}

for (const local of ["malformed", "valid", "updated"] as const) {
  test("outer pnpm lock respects a member-local lock that is " + local, async () => {
    const member = "apps/demo/package.json";
    const lockfile = "apps/demo/pnpm-lock.yaml";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === lockfile) {
          if (local === "malformed") return "importers: [";
          const version = local === "updated" && commit === "head" ? "1.4.0" : "1.3.0";
          return "importers:\n  .:\n    dependencies:\n      sample: " + version;
        }
        if (path === "pnpm-lock.yaml") return "importers:\n  apps/demo:\n    dependencies:\n      sample: " +
          (commit === "base" ? "1.0.0" : "1.1.0");
        return null;
      },
    };
    const files = local === "updated" ? ["pnpm-lock.yaml", lockfile] : ["pnpm-lock.yaml"];
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: local === "updated" ? [{
        name: "sample", requested: "^1", registry: "npm", manifest: member, lockfile,
        previousVersion: "1.3.0", locked: { version: "1.4.0" },
      }] : [],
      unavailableManifests: local === "malformed" ? [member] : [],
    });
  });
}

function uvSamplePin(version: string) {
  return '[[package]]\nname = "sample"\nversion = "' + version + '"\nsource = { registry = "https://pypi.org/simple" }';
}

const uvMember = '[project]\nname = "demo"\ndependencies = ["sample>=1"]';

for (const exclude of [false, true]) {
  test("uv matches dot-prefixed directories in " + (exclude ? "exclusions" : "inclusions"), async () => {
    const member = "apps/.hidden/pyproject.toml";
    const reader = {
      async targetCandidatePaths() { return [member]; },
      async readFile(commit: string, path: string) {
        if (path === member) return uvMember;
        if (path === "pyproject.toml") return '[tool.uv.workspace]\nmembers = ' +
          (exclude ? '["apps/.hidden"]\nexclude = ["apps/*hidden"]' : '["apps/*"]');
        if (path === "uv.lock") return uvSamplePin(commit === "base" ? "1.0.0" : "1.1.0");
        return null;
      },
    };
    const changes = [{ path: "uv.lock", added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result.dependencies.map(({ manifest, previousVersion, locked }) => [manifest, previousVersion, locked?.version]))
      .toEqual(exclude ? [] : [[member, "1.0.0", "1.1.0"]]);
    expect(result.unavailableManifests).toEqual([]);
  });
}

for (const [before, after] of [
  ["", ""], ["", "apps/"], ["apps/", ""], ["apps/", "apps/demo/"], ["apps/demo/", "apps/"],
] as const) {
  for (const direct of [true, false]) {
    test("uv workspace ownership " + (before || "root") + " to " + (after || "root") + ", direct " + direct, async () => {
      const member = "apps/demo/pyproject.toml";
      const reader = {
        async readFile(commit: string, path: string) {
          const owner = commit === "base" ? before : after;
          if (path === member) return uvMember + (direct ? '\ndescription = "' + commit + '"' : "");
          if (path === "pyproject.toml" || path === "apps/pyproject.toml") {
            const pattern = path === "pyproject.toml" ? "apps/demo" : "demo";
            return "[tool.uv.workspace]\nmembers = " + JSON.stringify(path === owner + "pyproject.toml" ? [pattern] : []);
          }
          if (path === owner + "uv.lock") return uvSamplePin(commit === "base" ? "1.1.0" : "1.2.0");
          if (path === "apps/demo/uv.lock") return uvSamplePin("1.0.0");
          return null;
        },
      };
      const files = new Set([before + "uv.lock", after + "uv.lock"]);
      if (direct) files.add(member);
      if (before !== after) {
        files.add("pyproject.toml");
        files.add("apps/pyproject.toml");
      }
      const changes = [...files].map((path) => ({ path, added: 1, removed: 1, binary: false }));
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result).toEqual({
        dependencies: [{
          name: "sample", registry: "PyPI", requested: "sample>=1", manifest: member,
          lockfile: after + "uv.lock", previousVersion: "1.1.0", locked: { version: "1.2.0", artifacts: [] },
        }],
        unavailableManifests: [],
      });
    });
  }
}

for (const toPnpm of [false, true]) {
  for (const edit of ["untouched", "description", "stale lock"] as const) {
    test("shared npm and pnpm lock transition to pnpm " + toPnpm + ", member " + edit, async () => {
      const member = "apps/demo/package.json";
      const reader = {
        async readFile(commit: string, path: string) {
          const head = commit === "head";
          const pnpm = head === toPnpm;
          const version = head ? "1.1.0" : "1.0.0";
          if (path === "package.json") return JSON.stringify({ workspaces: ["apps/*"] });
          if (path === member) return JSON.stringify({ description: edit === "description" ? commit : "demo", dependencies: { sample: "^1" } });
          if (edit === "stale lock" && path === "apps/demo/package-lock.json") {
            return JSON.stringify({ packages: { "node_modules/sample": { version: "0.9.0" } } });
          }
          if (pnpm && path === "pnpm-lock.yaml") return "importers:\n  apps/demo:\n    dependencies:\n      sample: " + version;
          if (!pnpm && path === "package-lock.json") return JSON.stringify({ packages: {
            "apps/demo": {}, "node_modules/sample": { version },
          } });
          return null;
        },
      };
      const files = ["package-lock.json", "pnpm-lock.yaml", ...(edit === "description" ? [member] : [])];
      const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result).toEqual({
        dependencies: [{
          name: "sample", registry: "npm", requested: "^1", manifest: member,
          lockfile: toPnpm ? "pnpm-lock.yaml" : "package-lock.json", previousVersion: "1.0.0", locked: { version: "1.1.0" },
        }],
        unavailableManifests: [],
      });
    });
  }
}

for (const shared of [false, true]) {
  for (const ancestor of ["tools only", "invalid TOML", "invalid workspace", "unreadable"] as const) {
    test("uv " + (shared ? "shared" : "standalone") + " pin under ancestor with " + ancestor, async () => {
      const member = "repo/apps/demo/pyproject.toml";
      const lockfile = shared ? "repo/uv.lock" : "repo/apps/demo/uv.lock";
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === member) return uvMember;
          if (path === "repo/apps/pyproject.toml") {
            if (ancestor === "invalid TOML") return "[tool.uv.workspace";
            if (ancestor === "invalid workspace") return '[tool.uv.workspace]\nmembers = "demo"';
            if (ancestor === "unreadable") return { code: "git.read_failed", reason: "unavailable" };
            return "[tool.ruff]\nline-length = 88";
          }
          if (shared && path === "repo/pyproject.toml") return '[tool.uv.workspace]\nmembers = ["apps/demo"]';
          if (path === lockfile) return uvSamplePin(commit === "base" ? "1.0.0" : "1.1.0");
          return null;
        },
      };
      const changes = [{ path: lockfile, added: 1, removed: 1, binary: false }];
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result).toEqual({
        dependencies: ancestor === "tools only" ? [{
          name: "sample", registry: "PyPI", requested: "sample>=1", manifest: member,
          lockfile, previousVersion: "1.0.0", locked: { version: "1.1.0", artifacts: [] },
        }] : [],
        unavailableManifests: ancestor === "tools only" ? [] : [member],
      });
    });
  }
}

for (const nearer of ["none", "package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"] as const) {
  test("pnpm importer above an npm workspace with nearer lock " + nearer, async () => {
    const member = "apps/demo/package.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "apps/package.json") return JSON.stringify({ workspaces: ["demo"] });
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === "pnpm-lock.yaml") return "importers:\n  apps/demo:\n    dependencies:\n      sample: " +
          (commit === "base" ? "1.0.0" : "1.1.0");
        if (nearer !== "none" && path === "apps/" + nearer) {
          if (nearer === "pnpm-lock.yaml") return "importers:\n  demo:\n    dependencies:\n      sample: 1.4.0";
          return JSON.stringify({ packages: { "node_modules/sample": { version: "1.4.0" } } });
        }
        return null;
      },
    };
    const changes = [{ path: "pnpm-lock.yaml", added: 1, removed: 1, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: nearer === "none" ? [{
        name: "sample", registry: "npm", requested: "^1", manifest: member, lockfile: "pnpm-lock.yaml",
        previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }] : [],
      unavailableManifests: [],
    });
  });
}

for (const prior of ["absent", "no dependencies", "existing", "unreadable head"] as const) {
  test("uv ownership with an unreadable ancestor and prior manifest " + prior, async () => {
    const member = "apps/demo/pyproject.toml";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) {
          if (commit === "head" || prior === "existing") return uvMember;
          return prior === "no dependencies" ? '[project]\nname = "demo"' : null;
        }
        if (path === "pyproject.toml") {
          if (commit === "base" || prior === "unreadable head") return { code: "git.read_failed", reason: "unavailable" };
          return '[tool.uv.workspace]\nmembers = ["apps/demo"]';
        }
        if (path === "uv.lock") return uvSamplePin(commit === "base" ? "1.0.0" : "1.1.0");
        return null;
      },
    };
    const changes = [{ path: member, added: 1, removed: 0, binary: false }];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    const knownNew = prior === "absent" || prior === "no dependencies";
    expect(result).toEqual({
      dependencies: knownNew ? [{
        name: "sample", registry: "PyPI", requested: "sample>=1", manifest: member, lockfile: "uv.lock",
        locked: { version: "1.1.0", artifacts: [] },
      }] : [],
      unavailableManifests: knownNew ? [] : [member],
    });
  });
}

for (const sibling of ["package-lock.json", "npm-shrinkwrap.json"]) {
  for (const scenario of ["untouched", "description", "npm member", "nearer pnpm", "malformed", "unreadable"] as const) {
    test("pnpm discovery beside " + sibling + " with " + scenario, async () => {
      const manifest = "repo/apps/demo/package.json";
      const lockfile = "repo/pnpm-lock.yaml";
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === "repo/package.json") {
            return scenario === "npm member" ? JSON.stringify({ workspaces: ["apps/*"] }) : "{}";
          }
          if (path === "repo/" + sibling) return JSON.stringify({ packages: { "node_modules/sample": { version: "1.4.0" } } });
          if (path === manifest || path === "repo/vendor/other/package.json") {
            return JSON.stringify({ dependencies: { sample: "^1" }, description: scenario === "description" ? commit : "demo" });
          }
          if (scenario === "nearer pnpm" && path === "repo/apps/pnpm-lock.yaml") {
            return "importers:\n  demo:\n    dependencies:\n      sample: 1.3.0";
          }
          if (path !== lockfile) return null;
          if (scenario === "malformed") return "importers: [";
          if (scenario === "unreadable") return { code: "git.read_failed", reason: "unavailable" };
          return "importers:\n  apps/demo:\n    dependencies:\n      sample: " + (commit === "base" ? "1.0.0" : "1.1.0");
        },
      };
      const files = scenario === "description" ? [lockfile, manifest] : [lockfile];
      const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result).toEqual({
        dependencies: scenario === "untouched" || scenario === "description" ? [{
          name: "sample", requested: "^1", registry: "npm", manifest, lockfile,
          previousVersion: "1.0.0", locked: { version: "1.1.0" },
        }] : [],
        unavailableManifests: scenario === "malformed" || scenario === "unreadable" ? ["repo/package.json"] : [],
      });
    });
  }
}

for (const scenario of ["delete", "equal", "ignored", "both", "rename"] as const) {
  test("shared shrinkwrap precedence after lock change " + scenario, async () => {
    const member = "apps/demo/package.json";
    const shrinkwrap = "npm-shrinkwrap.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "package.json") return JSON.stringify({ workspaces: ["apps/*"] });
        if (path === member || path === "vendor/other/package.json") return JSON.stringify({ dependencies: { sample: "^1" } });
        if (path === shrinkwrap && commit === "head" && scenario !== "ignored") return null;
        if (path !== shrinkwrap && path !== "package-lock.json") return null;
        const fallback = scenario === "equal" ? "1.0.0" : "1.1.0";
        const version = path === shrinkwrap ? "1.0.0" : commit === "base" && (scenario === "ignored" || scenario === "both") ? "1.0.1" : fallback;
        return JSON.stringify({ packages: { "apps/demo": {}, "vendor/other": {}, "node_modules/sample": { version } } });
      },
    };
    const changes = scenario === "rename"
      ? [{ path: "old-lock.txt", previousPath: shrinkwrap, added: 0, removed: 0, binary: false }]
      : [
        ...(scenario === "ignored" ? [] : [{ path: shrinkwrap, added: 0, removed: 1, binary: false }]),
        ...(scenario === "ignored" || scenario === "both" ? [{ path: "package-lock.json", added: 1, removed: 1, binary: false }] : []),
      ];
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: scenario === "ignored" || scenario === "equal" ? [] : [{
        name: "sample", requested: "^1", registry: "npm", manifest: member, lockfile: "package-lock.json",
        previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }],
      unavailableManifests: [],
    });
  });
}

for (const scenario of ["deleted lock", "removed importer", "equal", "missing fallback", "missing fallback with edit"] as const) {
  test("pnpm previously covered importer after " + scenario, async () => {
    const member = "apps/demo/package.json";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member || path === "vendor/other/package.json") return JSON.stringify({
          dependencies: { sample: "^1" }, description: scenario === "missing fallback with edit" ? commit : "demo",
        });
        if (path === "apps/pnpm-lock.yaml") {
          if (commit === "base") return "importers:\n  demo:\n    dependencies:\n      sample: 1.0.0";
          return scenario === "deleted lock" ? null : "importers: {}";
        }
        if (path === "pnpm-lock.yaml" && !scenario.startsWith("missing fallback")) {
          return "importers:\n  apps/demo:\n    dependencies:\n      sample: " + (scenario === "equal" ? "1.0.0" : "1.1.0");
        }
        return null;
      },
    };
    const changes = [{ path: "apps/pnpm-lock.yaml", added: 0, removed: 1, binary: false }];
    if (scenario === "missing fallback with edit") changes.push({ path: member, added: 1, removed: 1, binary: false });
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: scenario === "equal" || scenario.startsWith("missing fallback") ? [] : [{
        name: "sample", requested: "^1", registry: "npm", manifest: member, lockfile: "pnpm-lock.yaml",
        previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }],
      unavailableManifests: scenario.startsWith("missing fallback") ? [member] : [],
    });
  });
}

for (const edge of ["direct", "workspace", "same request"] as const) {
  test("Cargo independent declaration owners for sample, updating " + edge, async () => {
    const major = edge === "same request" ? "1" : "2";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "Cargo.toml") return [
          '[package]', 'name = "root"', '[dependencies]', 'sample = "1"', 'demo = { path = "demo" }',
          '[workspace.dependencies]', 'sample = "' + major + '"',
        ].join("\n");
        if (path === "demo/Cargo.toml") return '[package]\nname = "demo"\n[dependencies]\nsample.workspace = true';
        if (path !== "Cargo.lock") return null;
        const direct = commit === "head" && edge === "direct" ? "1.1.0" : "1.0.0";
        const inherited = major + (commit === "head" && edge !== "direct" ? ".1.0" : edge === "same request" ? ".2.0" : ".0.0");
        return [
          '[[package]]', 'name = "root"', 'version = "0.1.0"', 'dependencies = ["demo", "sample ' + direct + '"]',
          '[[package]]', 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["sample ' + inherited + '"]',
          ...[direct, inherited].flatMap((version) => [
            '[[package]]', 'name = "sample"', 'version = "' + version + '"',
            'source = "registry+https://github.com/rust-lang/crates.io-index"',
          ]),
        ].join("\n");
      },
    };
    const changes = [{ path: "Cargo.lock", added: 1, removed: 1, binary: false }];
    expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
      dependencies: [{
        name: "sample", registry: "crates.io", manifest: "Cargo.toml", lockfile: "Cargo.lock",
        requested: edge === "direct" ? "1" : major,
        previousVersion: edge === "direct" ? "1.0.0" : edge === "same request" ? "1.2.0" : "2.0.0",
        locked: { version: edge === "direct" ? "1.1.0" : major + ".1.0" },
      }],
      unavailableManifests: [],
    });
  });
}

for (const cargo of [true, false]) {
  const root = cargo ? "Cargo.toml" : "pyproject.toml";
  const lock = cargo ? "Cargo.lock" : "uv.lock";
  const pin = cargo ? cargoSamplePin : uvSamplePin;
  const member = "apps/lib/" + root;
  for (const scenario of ["departure", "equal", "deleted", "over limit", "malformed", "wrong shape", "readable"] as const) {
    test(lock + " surviving shared lock with " + scenario, async () => {
      const unavailable = scenario === "over limit" || scenario === "malformed" || scenario === "wrong shape";
      const leaves = !unavailable && scenario !== "readable";
      const reader = {
        async targetCandidatePaths() { return [member]; },
        async readFile(commit: string, path: string) {
          if (path === root) return (cargo ? "[workspace]" : "[tool.uv.workspace]") +
            '\nmembers = ["apps/*"]' + (leaves && commit === "head" ? '\nexclude = ["apps/lib"]' : "");
          if (path === member) {
            if (scenario === "deleted" && commit === "head") return null;
            return cargo ? '[package]\nname = "lib"\n[dependencies]\nsample = "1"' : uvMember;
          }
          if (path === lock) {
            if (commit === "base") return pin("1.0.0");
            if (scenario === "over limit") return { code: "git.hunk_content_too_large", reason: "Read limit exceeded." };
            if (scenario === "malformed") return "[[package";
            if (scenario === "wrong shape") return "package = 3";
            return pin("1.1.0");
          }
          if (leaves && path === "apps/lib/" + lock) return pin(scenario === "equal" ? "1.0.0" : "1.2.0");
          return null;
        },
      };
      const changes = (leaves ? [root, lock] : [lock]).map((path) => ({ path, added: 1, removed: 1, binary: false }));
      expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
        dependencies: scenario === "departure" || scenario === "readable" ? [{
          name: "sample", registry: cargo ? "crates.io" : "PyPI", manifest: member, requested: cargo ? "1" : "sample>=1",
          lockfile: leaves ? "apps/lib/" + lock : lock, previousVersion: "1.0.0",
          locked: { version: leaves ? "1.2.0" : "1.1.0", ...(cargo ? {} : { artifacts: [] }) },
        }] : [],
        unavailableManifests: unavailable ? [root] : [],
      });
    });
  }
}

for (const inherit of [false, true]) {
  for (const bump of [false, true]) {
    test("Cargo package requirement switch to " + (inherit ? "inherited" : "direct") + ", pin changed " + bump, async () => {
      const member = "demo/Cargo.toml";
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === "Cargo.toml") return '[workspace]\nmembers = ["demo"]\n[workspace.dependencies]\nsample = "1"';
          if (path === member) return '[package]\nname = "demo"\n[dependencies]\n' +
            ((commit === "head") === inherit ? "sample.workspace = true" : 'sample = "1"');
          if (path === "Cargo.lock") return cargoSamplePin(commit === "head" && bump ? "1.1.0" : "1.0.0", "demo");
          return null;
        },
      };
      const changes = (bump ? [member, "Cargo.lock"] : [member]).map((path) => ({ path, added: 1, removed: 1, binary: false }));
      const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
      expect(result.dependencies).toEqual(bump ? [{
        name: "sample", requested: inherit ? "workspace" : "1", manifest: member, registry: "crates.io",
        lockfile: "Cargo.lock", previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }] : []);
      expect(result.unavailableManifests).toEqual([]);
    });
  }
}

for (const lock of ["package-lock.json", "npm-shrinkwrap.json"]) {
  for (const failure of ["both oversized", "malformed head", "wrong shape", "shadowed", "unrelated"] as const) {
    if (lock === "npm-shrinkwrap.json" && failure === "shadowed") continue;
    test("changed shared npm lock disclosure for " + lock + " " + failure, async () => {
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === "package.json") return failure === "unrelated" ? "{}" : '{"workspaces":["apps/demo"]}';
          if (path === "apps/demo/package.json") return '{"dependencies":{"sample":"^1"}}';
          if (failure === "shadowed" && path === "npm-shrinkwrap.json") return "{}";
          if (path !== lock) return null;
          if (failure === "both oversized" || failure === "shadowed") {
            return { code: "git.hunk_content_too_large", reason: "File exceeds 2097152 bytes." };
          }
          if (commit === "base") return '{"packages":{"node_modules/sample":{"version":"1.0.0"}}}';
          return failure === "wrong shape" ? '{"packages":[]}' : "{";
        },
      };
      const changes = [{ path: lock, added: 1, removed: 1, binary: false }];
      expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
        dependencies: [], unavailableManifests: failure === "shadowed" || failure === "unrelated" ? [] : ["package.json"],
      });
    });
  }
}

for (const scenario of ["shrinkwrap removed", "departing member", "shadowed", "stale local"] as const) {
  test("malformed npm fallback with " + scenario, async () => {
    const member = "apps/demo/package.json";
    const local = scenario === "departing member" || scenario === "stale local";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return '{"dependencies":{"sample":"^1"}}';
        if (path === "package.json") return scenario === "departing member" && commit === "head"
          ? "{}" : '{"workspaces":["apps/demo"]}';
        if (path === (local ? "apps/demo/package-lock.json" : "package-lock.json")) return "{";
        if (path === (local ? "package-lock.json" : "npm-shrinkwrap.json")) {
          if (scenario === "shrinkwrap removed" && commit === "head") return null;
          return JSON.stringify({ packages: { "node_modules/sample": { version: commit === "head" ? "1.1.0" : "1.0.0" } } });
        }
        return null;
      },
    };
    const paths = local ? ["package-lock.json"] : ["npm-shrinkwrap.json"];
    if (scenario === "departing member") paths.push("package.json");
    const changes = paths.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const measured = scenario === "shadowed" || scenario === "stale local";
    expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
      dependencies: measured ? [{
        name: "sample", requested: "^1", manifest: member, registry: "npm",
        lockfile: local ? "package-lock.json" : "npm-shrinkwrap.json", previousVersion: "1.0.0", locked: { version: "1.1.0" },
      }] : [],
      unavailableManifests: measured ? [] : [member],
    });
  });
}

for (const failure of ["oversized", "malformed", "empty project"] as const) {
  test("standalone uv lock disclosure for " + failure, async () => {
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === "pyproject.toml") return failure === "empty project" ? '[project]\nname = "demo"' : uvMember;
        if (path !== "uv.lock") return null;
        if (commit === "base") return uvSamplePin("1.0.0");
        return failure === "malformed" ? "[[package" : { code: "git.hunk_content_too_large", reason: "Read limit exceeded." };
      },
    };
    const changes = [{ path: "uv.lock", added: 1, removed: 1, binary: false }];
    expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
      dependencies: [], unavailableManifests: failure === "empty project" ? [] : ["pyproject.toml"],
    });
  });
}

for (const scenario of ["outer only", "local only", "tools", "new boundary", "removed boundary"] as const) {
  test("uv intervening project with " + scenario, async () => {
    const member = "apps/demo/pyproject.toml";
    const local = "apps/demo/uv.lock";
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return uvMember;
        if (path === "pyproject.toml") return '[tool.uv.workspace]\nmembers = ["apps/demo"]';
        if (path === "apps/pyproject.toml") {
          if (scenario === "tools") return "[tool.ruff]\nline-length = 88";
          if (scenario === "new boundary" && commit === "base" || scenario === "removed boundary" && commit === "head") return null;
          return '[project]\nname = "apps"\nversion = "0.1.0"';
        }
        if (path === "uv.lock") return uvSamplePin(commit === "base" || scenario === "local only" ? "1.0.0" : "1.1.0");
        if (path === local) return uvSamplePin(commit === "head" && scenario === "local only" ? "1.3.0" : "1.2.0");
        return null;
      },
    };
    const files = [scenario === "local only" ? local : "uv.lock"];
    if (scenario.endsWith("boundary")) files.push("apps/pyproject.toml");
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const shared = scenario === "tools" || scenario === "removed boundary";
    expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
      dependencies: scenario === "outer only" ? [] : [{
        name: "sample", requested: "sample>=1", manifest: member, registry: "PyPI", lockfile: shared ? "uv.lock" : local,
        previousVersion: scenario === "removed boundary" || scenario === "local only" ? "1.2.0" : "1.0.0",
        locked: { version: shared ? "1.1.0" : scenario === "local only" ? "1.3.0" : "1.2.0", artifacts: [] },
      }],
      unavailableManifests: [],
    });
  });
}

for (const inherit of [true, false]) {
  for (const bump of [true, false]) {
    test("Cargo repeated build dependency switches inheritance " + inherit + " with bump " + bump, async () => {
      const member = "demo/Cargo.toml";
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === "Cargo.toml") return '[workspace]\nmembers = ["demo"]\n[workspace.dependencies]\nsample = "1"';
          if (path === member) return [
            '[package]', 'name = "demo"', '[dependencies]',
            (commit === "head") === inherit ? 'sample.workspace = true' : 'sample = "1"',
            '[build-dependencies]', 'sample = "1"',
          ].join("\n");
          if (path === "Cargo.lock") return cargoSamplePin(commit === "head" && bump ? "1.1.0" : "1.0.0", "demo");
          return null;
        },
      };
      const changes = (bump ? [member, "Cargo.lock"] : [member]).map((path) => ({ path, added: 1, removed: 1, binary: false }));
      expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
        dependencies: bump ? [{
          name: "sample", requested: inherit ? "workspace" : "1", manifest: member, registry: "crates.io",
          lockfile: "Cargo.lock", previousVersion: "1.0.0", locked: { version: "1.1.0" },
        }] : [],
        unavailableManifests: [],
      });
    });
  }
}

for (const scenario of [
  "default", "malformed local", "direct", "local only", "yaml off", "npmrc off", "npmrc on", "invalid config",
  "excluded", "absent local", "nested", "enable", "disable", "versioned npmrc", "quoted on", "excluded conflict",
  "yaml on", "broken stale edit",
] as const) {
  test("pnpm verified workspace ownership with " + scenario, async () => {
    const member = "apps/demo/package.json";
    const local = "apps/demo/pnpm-lock.yaml";
    const root = "pnpm-lock.yaml";
    const workspace = "pnpm-workspace.yaml";
    const excluded = scenario === "excluded" || scenario === "excluded conflict";
    const localChange = scenario === "local only" || scenario === "yaml off" || excluded;
    const pin = (dir: string, version: string) => "importers:\n  " + dir + ":\n    dependencies:\n      sample: " + version;
    const reader = {
      async readFile(commit: string, path: string) {
        if (path === member) return JSON.stringify({ dependencies: { sample: "^1" },
          ...(scenario === "direct" ? { description: commit } : {}) });
        if (path === "package.json" && scenario === "versioned npmrc") return '{"packageManager":"pnpm@12.26.0"}';
        if (path === workspace) {
          if (scenario === "invalid config") return "packages: [";
          if (scenario === "yaml on") return 'packages: ["apps/*"]\nsharedWorkspaceLockfile: true';
          if (excluded) return 'packages: ["apps/*", "!apps/demo"]';
          const disabled = scenario === "yaml off" || scenario === "absent local" ||
            (scenario === "enable" && commit === "base") || (scenario === "disable" && commit === "head");
          return 'packages: ["apps/*"]' + (disabled ? "\nsharedWorkspaceLockfile: false" : "");
        }
        if (path === ".npmrc") {
          if (scenario === "npmrc on") return "shared-workspace-lockfile=true";
          if (scenario === "quoted on") return 'shared-workspace-lockfile = "true" ; comment';
          if (scenario === "npmrc off" || scenario === "versioned npmrc" || scenario === "excluded conflict" || scenario === "yaml on") {
            return "shared-workspace-lockfile=false";
          }
        }
        if (path === "apps/" + workspace && scenario === "nested") return 'packages: ["demo"]';
        if (path === "apps/" + root && scenario === "nested") return pin("demo", "1.4.0");
        if (path === root) return pin("apps/demo", commit === "head" && scenario !== "local only" ? "1.1.0" : "1.0.0");
        if (path === local) {
          if (scenario === "malformed local" || (scenario === "broken stale edit" && commit === "head")) return "importers: [";
          if (scenario === "absent local") return null;
          return pin(".", localChange && commit === "head" ? "1.3.0" : "1.2.0");
        }
        return null;
      },
    };
    const files = scenario === "local only" ? [] : [root];
    if (localChange || scenario === "broken stale edit") files.push(local);
    if (scenario === "direct") files.push(member);
    if (scenario === "enable" || scenario === "disable") files.push(workspace);
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const unknown = scenario === "invalid config" || scenario === "npmrc off" || scenario === "versioned npmrc";
    const ignored = scenario === "nested" || scenario === "local only" || scenario === "absent local";
    const standalone = scenario === "yaml off" || excluded || scenario === "disable";
    expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
      dependencies: unknown || ignored ? [] : [{
        name: "sample", requested: "^1", manifest: member, registry: "npm", lockfile: standalone ? local : root,
        previousVersion: scenario === "enable" || localChange ? "1.2.0" : "1.0.0",
        locked: { version: standalone ? localChange ? "1.3.0" : "1.2.0" : "1.1.0" },
      }],
      unavailableManifests: unknown ? [member] : [],
    });
  });
}

test("pnpm workspace ownership probes stop at the manifest budget", async () => {
  const importers = Array.from({ length: 25 }, (_, index) => "  lib" + index + ": {}");
  const reader = {
    async readFile(_commit: string, path: string) {
      if (path === "pnpm-lock.yaml") return ["importers:", ...importers].join("\n");
      if (path === "pnpm-workspace.yaml") return 'packages: ["lib*"]';
      if (/^lib2[34]\//.test(path)) throw new Error("probed a member past the manifest budget");
      if (path.endsWith("package.json")) return "{}";
      return null;
    },
  };
  const changes = [{ path: "pnpm-lock.yaml", added: 1, removed: 1, binary: false }];
  expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
    dependencies: [], unavailableManifests: ["lib23/package.json", "lib24/package.json"],
  });
});

test("Cargo package alias alone preserves the same resolved crate", async () => {
  const reader = {
    async readFile(commit: string, path: string) {
      if (path === "Cargo.toml") return '[package]\nname = "lib"\n[dependencies]\n' +
        (commit === "base" ? 'alias = { package = "sample", version = "1" }' : 'sample = "1"');
      if (path === "Cargo.lock") return cargoSamplePin("1.0.0");
      return null;
    },
  };
  const changes = [{ path: "Cargo.toml", added: 1, removed: 1, binary: false }];
  expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
    dependencies: [], unavailableManifests: [],
  });
});

for (const cargo of [true, false]) {
  for (const reverse of [false, true]) {
    const root = cargo ? "Cargo.toml" : "pyproject.toml";
    const lock = cargo ? "Cargo.lock" : "uv.lock";
    test(lock + " keeps same-name alternatives independent of another member bump, reversed " + reverse, async () => {
      const requirements = cargo ? [
        'one = { package = "sample", version = "1" }',
        'two = { package = "sample", version = "2" }',
      ] : ["sample==1.0.0; python_version < '3.10'", "sample==2.0.0; python_version >= '3.10'"];
      if (reverse) requirements.reverse();
      const reader = {
        async readFile(commit: string, path: string) {
          if (path === root) return (cargo ? "[workspace]" : "[tool.uv.workspace]") + '\nmembers = ["demo", "lib"]';
          if (path === "demo/" + root) return cargo
            ? '[package]\nname = "demo"\n[dependencies]\n' + requirements.join("\n")
            : '[project]\nname = "demo"\ndependencies = ' + JSON.stringify(requirements);
          if (path === "lib/" + root) return cargo ? '[package]\nname = "lib"\n[dependencies]\nother = "3"'
            : '[project]\nname = "lib"\ndependencies = ["other>=3"]';
          if (path !== lock) return null;
          const version = commit === "head" ? "3.1.0" : "3.0.0";
          if (!cargo) return [uvSamplePin("1.0.0"), uvSamplePin("2.0.0"), uvSamplePin(version).replace("sample", "other")].join("\n");
          return [
            '[[package]]', 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["sample 1.0.0", "sample 2.0.0"]',
            '[[package]]', 'name = "lib"', 'version = "0.1.0"', 'dependencies = ["other"]',
            ...[["sample", "1.0.0"], ["sample", "2.0.0"], ["other", version]].flatMap(([name, pin]) => [
              '[[package]]', 'name = "' + name + '"', 'version = "' + pin + '"',
              'source = "registry+https://github.com/rust-lang/crates.io-index"',
            ]),
          ].join("\n");
        },
      };
      const changes = [{ path: lock, added: 1, removed: 1, binary: false }];
      expect(await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set())).toEqual({
        dependencies: [{
          name: "other", requested: cargo ? "3" : "other>=3", manifest: "lib/" + root,
          registry: cargo ? "crates.io" : "PyPI", lockfile: lock, previousVersion: "3.0.0",
          locked: { version: "3.1.0", ...(cargo ? {} : { artifacts: [] }) },
        }],
        unavailableManifests: [],
      });
    });
  }
}

for (const scenario of ["alias only", "bump", "second alias", "direct switch", "new consumer"] as const) {
  test("verified Cargo workspace alias rename with " + scenario, async () => {
    const directory = scenario === "second alias" ? "A-demo" : "demo";
    const member = directory + "/Cargo.toml";
    const bump = scenario === "bump" || scenario === "second alias" || scenario === "direct switch";
    const reader = {
      async readFile(commit: string, path: string) {
        const head = commit === "head";
        const alias = head || scenario === "direct switch" ? "newAlias" : "oldAlias";
        if (path === "Cargo.toml") return [
          '[workspace]', 'members = ["' + directory + '", "sibling"]', '[workspace.dependencies]',
          alias + ' = { package = "sample", version = "1" }',
          ...(scenario === "second alias" ? ['stable = { package = "sample", version = "1" }'] : []),
        ].join("\n");
        if (path === member) return [
          '[package]', 'name = "demo"', '[dependencies]',
          scenario === "direct switch" && !head ? 'sample = "1"' : alias + '.workspace = true',
        ].join("\n");
        if (path === "sibling/Cargo.toml") return '[package]\nname = "sibling"\n[dependencies]\n' +
          (scenario === "second alias" ? 'stable.workspace = true' : scenario === "new consumer"
            ? head ? alias + '.workspace = true' : 'sample = "1"' : "");
        if (path !== "Cargo.lock") return null;
        const version = head && bump ? "1.1.0" : "1.0.0";
        return [
          '[[package]]', 'name = "demo"', 'version = "0.1.0"', 'dependencies = ["sample ' + version + '"]',
          '[[package]]', 'name = "sibling"', 'version = "0.1.0"',
          ...(scenario === "second alias" ? ['dependencies = ["sample 1.2.0"]'] : []),
          ...(scenario === "new consumer" ? ['dependencies = ["sample 1.0.0"]'] : []),
          ...(scenario === "second alias" ? [version, "1.2.0"] : [version]).flatMap((pin) => [
            '[[package]]', 'name = "sample"', 'version = "' + pin + '"',
            'source = "registry+https://github.com/rust-lang/crates.io-index"',
          ]),
        ].join("\n");
      },
    };
    const files = [member, ...(scenario === "direct switch" ? [] : ["Cargo.toml"]),
      ...(bump ? ["Cargo.lock"] : []), ...(scenario === "new consumer" ? ["sibling/Cargo.toml"] : [])];
    const changes = files.map((path) => ({ path, added: 1, removed: 1, binary: false }));
    const result = await gitDependencyInputs(reader).changedDependencies(changes, "base", "head", new Set());
    expect(result).toEqual({
      dependencies: scenario === "alias only" ? [] : [{
        name: "sample", registry: "crates.io", lockfile: "Cargo.lock",
        manifest: scenario === "direct switch" ? member : "Cargo.toml",
        requested: scenario === "direct switch" ? "workspace" : "1",
        ...(bump ? { previousVersion: "1.0.0" } : {}),
        locked: { version: bump ? "1.1.0" : "1.0.0" },
      }],
      unavailableManifests: [],
    });
  });
}
