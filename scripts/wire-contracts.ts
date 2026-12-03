import { deepStrictEqual } from "node:assert";
import { mkdir, mkdtemp, readFile, readdir, rm, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pkg from "../package.json" with { type: "json" };

const root = fileURLToPath(new URL("..", import.meta.url));
const generator = resolve(root, "tools/wire-contracts");
const contracts = resolve(root, "src/adapters/wire-contracts");
const schemas = resolve(root, "schemas");
const operation = process.argv[2];
if (operation !== "check" && operation !== "generate") {
  throw new Error("Expected check or generate");
}

const manifest = await readFile(join(generator, "Cargo.toml"), "utf8");
for (const crate of ["wesley-core", "wesley-ir"]) {
  const declaration = manifest.split("\n").find((line) => line.startsWith(`${crate} = `));
  if (!declaration?.includes(`rev = "${pkg.config.wesley}"`)) {
    throw new Error(`${crate} must use the Wesley revision in package.json config.wesley`);
  }
}

const temporary = await mkdtemp(join(tmpdir(), "footprint-wire-contracts-"));
const destination = join(temporary, "generated");
try {
  const cargo = Bun.spawn(
    ["cargo", "run", "--locked", "--quiet", "--", resolve(root, "spec/footprint.graphql"), destination],
    { cwd: generator, stdout: "inherit", stderr: "inherit" },
  );
  if (await cargo.exited !== 0) throw new Error("Wesley wire contract generation failed");

  await mkdir(contracts, { recursive: true });
  const generatedFiles = (await readdir(destination)).sort();
  for (const file of generatedFiles) {
    const schema = file.endsWith(".schema.json");
    const generated = await readFile(join(destination, file), "utf8");
    const target = join(schema ? schemas : contracts, file);
    const current = await readFile(target, "utf8").catch((error: { code?: string }) => {
      if (error.code !== "ENOENT") throw error;
      return undefined;
    });
    // Preserve the exact contents of already published schemas when their AST is unchanged.
    const same = schema && current !== undefined
      ? Bun.deepEquals(JSON.parse(current), JSON.parse(generated))
      : generated === current;
    if (same) continue;
    if (operation === "check") throw new Error(`Stale wire contract ${file}`);
    if (schema && current !== undefined) {
      const prior: { $id?: string } = JSON.parse(current);
      const next: { $id?: string } = JSON.parse(generated);
      if (prior.$id === next.$id) {
        throw new Error(`A published schema cannot change in place: ${file}`);
      }
    }
    await writeFile(target, generated);
  }
  const checkedIn = (await readdir(contracts)).filter((file) => /^footprint\..+\.generated\.(types|zod)\.ts$/.test(file)).sort();
  deepStrictEqual(generatedFiles.filter((file) => file.endsWith(".ts")), checkedIn, "Generated TypeScript file set");
} finally {
  const detached = await readdir(destination).catch((error: { code?: string }) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
  if (detached !== undefined) {
    for (const file of detached) await rm(join(destination, file));
    await rmdir(destination);
  }
  await rmdir(temporary);
}
