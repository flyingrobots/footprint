import { expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cargoLock, npmLock, pnpmLock, pypiLock } from "../src/adapters/dependency-locks.ts";
import { cargoOwners, cargoRelease, npmRelease, pypiRelease } from "../src/adapters/registry.ts";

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
  expect(cargoLock(lock, "demo", "example")).toMatchObject({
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
