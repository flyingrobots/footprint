import { expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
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
