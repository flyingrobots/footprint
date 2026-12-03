import { posix } from "node:path";
import { z } from "zod";
import type { FileChange } from "../footprint.ts";
import type { ChangedDependency, DependencyInputPort, LockedDependency, RegistryName } from "../ports/dependencies.ts";
import type { CommitId, HunkGitPort } from "../ports/git.ts";
import { cargoLock, npmLock, pnpmLock, pypiLock, pythonName, readToml } from "./dependency-locks.ts";

const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_MANIFESTS = 24;
const Strings = z.array(z.string());
const Specifiers = z.record(z.string(), z.string());
const NpmManifest = z.object({
  dependencies: Specifiers.optional(), devDependencies: Specifiers.optional(),
  optionalDependencies: Specifiers.optional(), peerDependencies: Specifiers.optional(),
});
const CargoSpecifier = z.union([z.string(), z.object({
  package: z.string().optional(), version: z.string().optional(), git: z.string().optional(),
  path: z.string().optional(), registry: z.string().optional(), workspace: z.boolean().optional(),
})]);
const CargoDeps = z.record(z.string(), CargoSpecifier);
const CargoTables = z.object({
  dependencies: CargoDeps.optional(), "dev-dependencies": CargoDeps.optional(), "build-dependencies": CargoDeps.optional(),
});
const CargoManifest = CargoTables.extend({
  package: z.object({ name: z.string().min(1) }),
  target: z.record(z.string(), CargoTables).optional(),
});
const PythonManifest = z.object({
  project: z.object({
    dependencies: Strings.optional(), "optional-dependencies": z.record(z.string(), Strings).optional(),
  }),
  tool: z.object({ uv: z.object({ sources: z.record(z.string(), z.unknown()).optional() }).optional() }).optional(),
  "dependency-groups": z.record(z.string(), z.array(z.union([z.string(), z.object({ "include-group": z.string() })]))).optional(),
});

interface Declaration {
  readonly name: string;
  readonly requested: string;
  readonly external: boolean;
}

interface Manifest {
  readonly declarations: readonly Declaration[];
  readonly owner?: string;
}

const LOCKS = {
  npm: ["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml"],
  "crates.io": ["Cargo.lock"],
  PyPI: ["uv.lock"],
} as const;

function typeOfManifest(path: string): RegistryName | null {
  switch (posix.basename(path)) {
    case "package.json": return "npm";
    case "Cargo.toml": return "crates.io";
    case "pyproject.toml": return "PyPI";
    default: return null;
  }
}

function manifestOfLock(path: string): string | null {
  const name = posix.basename(path);
  if (LOCKS.npm.some((file) => file === name)) return posix.join(posix.dirname(path), "package.json");
  if (name === "Cargo.lock") return posix.join(posix.dirname(path), "Cargo.toml");
  if (name === "uv.lock") return posix.join(posix.dirname(path), "pyproject.toml");
  return null;
}

function readManifest(registry: RegistryName, text: string): Manifest | null {
  if (registry === "npm") {
    try {
      const parsed = NpmManifest.safeParse(JSON.parse(text));
      if (!parsed.success) return null;
      const sections = [parsed.data.peerDependencies, parsed.data.devDependencies, parsed.data.dependencies, parsed.data.optionalDependencies];
      const dependencies = new Map(sections.flatMap((section) => Object.entries(section ?? {})));
      return { declarations: [...dependencies].map(([name, requested]) => ({
        name, requested, external: /^(?:[a-z][\w+.-]*:|[\w.-]+\/[\w.-]+(?:#|$))/i.test(requested),
      })) };
    } catch {
      return null;
    }
  }
  if (registry === "crates.io") {
    const parsed = CargoManifest.safeParse(readToml(text));
    if (!parsed.success) return null;
    const tables = [parsed.data, ...Object.values(parsed.data.target ?? {})];
    const declarations = tables.flatMap((table) => [table.dependencies, table["dev-dependencies"], table["build-dependencies"]]
      .flatMap((section) => Object.entries(section ?? {}).map(([key, value]) => typeof value === "string"
        ? { name: key, requested: value, external: false }
        : {
          name: value.package ?? key,
          requested: value.version ?? (value.workspace ? "workspace" : value.git ?? value.path ?? value.registry ?? ""),
          external: value.git !== undefined || value.path !== undefined || (value.registry !== undefined && value.registry !== "crates-io"),
        })));
    return { declarations, owner: parsed.data.package.name };
  }
  const parsed = PythonManifest.safeParse(readToml(text));
  if (!parsed.success) return null;
  const { project, tool } = parsed.data;
  const groups = Object.values(parsed.data["dependency-groups"] ?? {}).flatMap((group) =>
    group.filter((item) => typeof item === "string"));
  const specs = [...(project.dependencies ?? []), ...Object.values(project["optional-dependencies"] ?? {}).flat(), ...groups];
  const localSources = new Set(Object.keys(tool?.uv?.sources ?? {}).map(pythonName));
  return { declarations: specs.flatMap((requested) => {
    const name = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(requested)?.[1];
    if (name === undefined) return [];
    const key = pythonName(name);
    return [{ name: key, requested, external: /^(?:\[[^\]]*\])?\s*@/.test(requested.trimStart().slice(name.length)) || localSources.has(key) }];
  }) };
}

export function dependencyManifestPaths(changes: readonly FileChange[]): readonly string[] {
  return [...new Set(changes.flatMap(({ path }) => typeOfManifest(path) !== null ? [path] : manifestOfLock(path) ?? []))].sort();
}

function locate(
  text: string, lockfile: string, manifest: string, declaration: Declaration, owner?: string,
): LockedDependency | null {
  switch (posix.basename(lockfile)) {
    case "package-lock.json":
    case "npm-shrinkwrap.json":
      return npmLock(text, posix.relative(posix.dirname(lockfile), posix.dirname(manifest)) || ".", declaration.name);
    case "pnpm-lock.yaml":
      return pnpmLock(text, posix.relative(posix.dirname(lockfile), posix.dirname(manifest)) || ".", declaration.name);
    case "Cargo.lock":
      return owner === undefined ? null : cargoLock(text, owner, declaration.name);
    case "uv.lock":
      return pypiLock(text, declaration.name);
    default: return null;
  }
}

export function gitDependencyInputs(git: Pick<HunkGitPort, "readFile">): DependencyInputPort {
  return {
    async changedDependencies(changes, base, head, ambiguous) {
      const changedPaths = new Set(changes.flatMap(({ path, previousPath }) => previousPath === undefined ? [path] : [path, previousPath]));
      const reads = new Map<string, ReturnType<HunkGitPort["readFile"]>>();
      function read(commit: CommitId, path: string) {
        const key = commit + "\0" + path;
        const stored = reads.get(key);
        if (stored !== undefined) return stored;
        const result = git.readFile(commit, path, MAX_INPUT_BYTES);
        reads.set(key, result);
        return result;
      }
      async function lockAt(commit: CommitId, manifest: string, registry: RegistryName) {
        let dir = posix.dirname(manifest);
        for (let level = 0; level < 8; level += 1) {
          const names = [...LOCKS[registry]].sort((left, right) =>
            Number(changedPaths.has(posix.join(dir, right))) - Number(changedPaths.has(posix.join(dir, left))));
          for (const name of names) {
            const path = posix.join(dir, name);
            const text = await read(commit, path);
            if (typeof text === "string") return { path, text };
            if (text !== null) return null;
          }
          if (dir === ".") return null;
          dir = posix.dirname(dir);
        }
        return null;
      }
      const paths = dependencyManifestPaths(changes);
      const unavailableManifests = paths.slice(MAX_MANIFESTS);
      const dependencies: ChangedDependency[] = [];
      for (const manifest of paths.slice(0, MAX_MANIFESTS)) {
        const registry = typeOfManifest(manifest);
        if (registry === null) continue;
        if (ambiguous.has(manifest)) {
          unavailableManifests.push(manifest);
          continue;
        }
        const previousPath = changes.find(({ path }) => path === manifest)?.previousPath ?? manifest;
        const nextText = await read(head, manifest);
        const prevText = await read(base, previousPath);
        if (nextText === null) continue;
        const next = typeof nextText === "string" ? readManifest(registry, nextText) : null;
        const previous = prevText === null ? { declarations: [] } :
          typeof prevText === "string" ? readManifest(registry, prevText) : null;
        if (next === null || previous === null) {
          unavailableManifests.push(manifest);
          continue;
        }
        const nextLock = await lockAt(head, manifest, registry);
        const prevLock = previous.declarations.length === 0 ? null : await lockAt(base, previousPath, registry);
        const old = new Map(previous.declarations.map((declaration) => [declaration.name, declaration]));
        const seen = new Set<string>();
        for (const declaration of next.declarations) {
          const { name, requested, external } = declaration;
          if (seen.has(name + "\0" + requested)) continue;
          seen.add(name + "\0" + requested);
          const before = old.get(name);
          const locked = nextLock === null || external ? null : locate(nextLock.text, nextLock.path, manifest, declaration, next.owner);
          const prior = prevLock === null || before === undefined || before.external ? null :
            locate(prevLock.text, prevLock.path, previousPath, before, previous.owner);
          if (before?.requested === requested && (locked === null || locked.version === prior?.version)) continue;
          if (before !== undefined && locked !== null && locked.version === prior?.version) continue;
          dependencies.push({
            name, requested, manifest, registry,
            ...(nextLock === null ? {} : { lockfile: nextLock.path }),
            ...(locked === null ? { reason: external ? "non_registry_source" : "exact_version_unavailable" } : { locked }),
            ...(prior === null ? {} : { previousVersion: prior.version }),
          });
        }
      }
      return { dependencies, unavailableManifests };
    },
  };
}
