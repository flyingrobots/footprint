import { deepStrictEqual } from "node:assert";
import { mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "../package.json" with { type: "json" };
import fixture from "../test/fixtures/wire-contract-boundaries.json" with { type: "json" };

const root = fileURLToPath(new URL("..", import.meta.url));
const generator = resolve(root, "tools/wire-contracts");
const contracts = resolve(root, "src/adapters/wire-contracts");
const schemas = resolve(root, "schemas");
const [operation, option, comparison, ...extra] = process.argv.slice(2);
if ((operation !== "check" && operation !== "generate") || extra.length > 0
    || (option !== undefined && (operation !== "check" || option !== "--base" || comparison === undefined))) {
  throw new Error("Expected generate, check, or check --base <commit>");
}

const manifest = await readFile(join(generator, "Cargo.toml"), "utf8");
for (const crate of ["wesley-core", "wesley-ir"]) {
  const declaration = manifest.split("\n").find((line) => line.startsWith(`${crate} = `));
  if (!declaration?.includes(`rev = "${pkg.config.wesley}"`)) {
    throw new Error(`${crate} must use the Wesley revision in package.json config.wesley`);
  }
}

function git(...args: string[]): string {
  const result = Bun.spawnSync(["git", ...args], { cwd: root });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString();
}

const publishedBase = comparison === undefined
  ? undefined
  : git("rev-parse", "--verify", "--end-of-options", `${comparison}^{commit}`).trim();
const baseline = publishedBase === undefined
  ? new Set<string>()
  : new Set(git("ls-tree", "-r", "--name-only", publishedBase, "schemas", "src/adapters/wire-contracts").trim().split("\n"));

function identity(schema: {
  $id?: string;
  title?: string;
  properties?: { _schema?: { properties?: { id?: { const?: string }; version?: { const?: string } } } };
}, file: string): string {
  const fields = schema.properties?._schema?.properties;
  const version = fields?.version?.const;
  const id = fields?.id?.const;
  if (id !== file.replace(/\.schema\.json$/, "") || typeof version !== "string"
      || !/^\d+\.\d+\.\d+$/.test(version)
      || schema.title !== `${id} ${version}`
      || schema.$id !== `https://flyingrobots.dev/footprint/schemas/${id}/${version}`) {
    throw new Error(`Document identity does not match the wire ID and version in ${file}`);
  }
  return `${id}@${version}`;
}

const temporary = await mkdtemp(join(tmpdir(), "footprint-wire-contracts-"));
const destination = join(temporary, "generated");
try {
  const cargo = Bun.spawn(
    ["cargo", "run", "--locked", "--quiet", "--", resolve(root, "spec/footprint.graphql"), destination],
    { cwd: generator, stdout: "inherit", stderr: "inherit" },
  );
  if (await cargo.exited !== 0) throw new Error("Wesley wire contract generation failed");

  const generatedFiles = (await readdir(destination)).sort();
  const requiredSchemas = new Set(fixture.captured.map((record) => `${record._schema.id}.schema.json`));
  for (const path of baseline) {
    const generatedType = path.match(/^src\/adapters\/wire-contracts\/(footprint\.[a-z_]+)\.generated\.types\.ts$/);
    if (generatedType?.[1] !== undefined) requiredSchemas.add(`${generatedType[1]}.schema.json`);
  }
  deepStrictEqual([...requiredSchemas].filter((file) => !generatedFiles.includes(file)), [], "Missing generated wire contracts");
  const generatedTypes = generatedFiles.filter((file) => file.endsWith(".ts"));
  const checkedIn = (await readdir(contracts)).filter((file) => /^footprint\..+\.generated\.(types|zod)\.ts$/.test(file)).sort();
  const staleFiles = checkedIn.filter((file) => !generatedTypes.includes(file));
  deepStrictEqual(staleFiles, [], "Unexpected generated TypeScript files");
  const updates: { path: string; content: string }[] = [];
  for (const file of generatedFiles) {
    const schema = file.endsWith(".schema.json");
    const generated = await readFile(join(destination, file), "utf8");
    const target = join(schema ? schemas : contracts, file);
    const current = await readFile(target, "utf8").catch((error: { code?: string }) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    if (schema) {
      const next = JSON.parse(generated);
      const nextIdentity = identity(next, file);
      const path = `schemas/${file}`;
      if (publishedBase !== undefined && baseline.has(path)) {
        const published = JSON.parse(git("show", `${publishedBase}:${path}`));
        if (identity(published, file) === nextIdentity && !Bun.deepEquals(published, next)) {
          throw new Error(`A published schema cannot change in place: ${file}`);
        }
      }
      if (current !== undefined) {
        const prior = JSON.parse(current);
        // Preserve the exact contents of already published schemas when their AST is unchanged.
        if (Bun.deepEquals(prior, next)) continue;
        if (identity(prior, file) === nextIdentity) {
          throw new Error(`A published schema cannot change in place: ${file}`);
        }
      }
    } else if (generated === current) {
      continue;
    }
    if (operation === "check") throw new Error(`Stale wire contract ${file}`);
    updates.push({ path: target, content: generated });
  }
  for (const { path, content } of updates) await writeFile(path, content);
} finally {
  const generated = await readdir(destination).catch((error: { code?: string }) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (generated !== undefined) {
    for (const file of generated) await rm(join(destination, file));
    await rmdir(destination);
  }
  await rmdir(temporary);
}
