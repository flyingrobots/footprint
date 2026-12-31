import { join, posix } from "node:path";
import picomatch from "picomatch";
import { parseDocument } from "yaml";
import { z } from "zod";
import type { FilesPort } from "../ports/files.ts";
import type { WorkspaceLayout, WorkspacePackage } from "../systems.ts";

const names = z.string().regex(/^(?:@[A-Za-z0-9._~-]+\/)?[A-Za-z0-9._~-]+$/);
const patterns = z.array(z.string());
const npm = z.object({
  name: names.optional(),
  workspaces: z.union([patterns, z.object({ packages: patterns })]).optional(),
});
const pnpm = z.object({ packages: patterns.optional() });

const dependency = z.union([z.string(), z.object({ path: z.string().optional(), workspace: z.boolean().optional() })]);
const dependencies = z.record(z.string(), dependency);
const cargoDependencies = z.object({
  dependencies: dependencies.optional(),
  "dev-dependencies": dependencies.optional(),
  "build-dependencies": dependencies.optional(),
});
const cargo = cargoDependencies.extend({
  package: z.object({ name: names.optional() }).optional(),
  workspace: z.object({
    members: patterns.optional(),
    exclude: patterns.optional(),
    dependencies: dependencies.optional(),
  }).optional(),
  target: z.record(z.string(), cargoDependencies).optional(),
});
type CargoManifest = z.infer<typeof cargo>;

export function npmWorkspacePatterns(patterns: readonly string[]) {
  // A leading !(...) is an extglob within an include pattern.
  const negative = (value: string): boolean => value.startsWith("!") && !value.startsWith("!(");
  return {
    members: patterns.filter((value) => !negative(value)),
    exclude: patterns.filter(negative).map((value) => value.slice(1)),
  };
}

export function normalizePattern(value: string): string {
  return posix.normalize(value).replace(/\/$/, "");
}

function patternGlobs(values: readonly string[]): readonly Bun.Glob[] {
  return values.map((value) => new Bun.Glob(normalizePattern(value)));
}

function directory(manifest: string): string {
  const result = posix.dirname(manifest);
  return result === "." ? "" : result;
}

function insideRepo(parent: string, path: string): string | undefined {
  if (posix.isAbsolute(path)) return undefined;
  const resolved = posix.join(parent, path);
  if (resolved === ".." || resolved.startsWith("../")) return undefined;
  return resolved === "." ? "" : resolved;
}

export function cargoPaths(manifest: CargoManifest, inherited: CargoManifest["workspace"]): readonly { path: string; inherited: boolean }[] {
  const groups = [manifest, ...Object.values(manifest.target ?? {})];
  const found: { path: string; inherited: boolean }[] = [];
  for (const group of groups) {
    for (const entries of [group.dependencies, group["dev-dependencies"], group["build-dependencies"]]) {
      for (const [name, entry] of Object.entries(entries ?? {})) {
        if (typeof entry === "string") continue;
        if (entry.path !== undefined) {
          found.push({ path: entry.path, inherited: false });
        } else if (entry.workspace) {
          const fromRoot = inherited?.dependencies?.[name];
          if (typeof fromRoot === "object" && fromRoot.path !== undefined) {
            found.push({ path: fromRoot.path, inherited: true });
          }
        }
      }
    }
  }
  return found;
}

/** Read workspace manifests from the same working tree and tracked paths as the identifier scan. */
export async function readWorkspaces(
  files: Pick<FilesPort, "readText">,
  root: string,
  paths: readonly string[],
): Promise<WorkspaceLayout> {
  const tracked = new Set(paths);
  const packages = new Map<string, WorkspacePackage>();
  const unavailable: WorkspaceLayout["unavailable"][number][] = [];
  async function read<T>(path: string, schema: z.ZodType<T>, decode: (text: string) => unknown): Promise<T | undefined> {
    if (!tracked.has(path)) return undefined;
    const input = await files.readText(join(root, path));
    if (typeof input !== "string") {
      unavailable.push({ path, reason: "The tracked manifest could not be read." });
      return undefined;
    }
    try {
      const parsed = schema.safeParse(decode(input.replace(/^\uFEFF/, "")));
      if (parsed.success) return parsed.data;
    } catch {
      // Keep parser-specific text and local paths out of the report.
    }
    unavailable.push({ path, reason: "The manifest's workspace fields could not be decoded." });
    return undefined;
  }

  const cargoRoot = await read("Cargo.toml", cargo, (text) => Bun.TOML.parse(text));
  const cargoWorkspace = cargoRoot?.workspace;
  if (cargoRoot !== undefined && cargoWorkspace !== undefined) {
    const include = patternGlobs(cargoWorkspace.members ?? []);
    const exclude = patternGlobs(cargoWorkspace.exclude ?? []);
    const pending = [""];
    const seen = new Set<string>();
    for (const path of tracked) {
      if (!path.endsWith("/Cargo.toml")) continue;
      const member = directory(path);
      if (include.some((pattern) => pattern.match(member))) pending.push(member);
    }
    for (const member of pending) {
      if (seen.has(member) || (member !== "" && exclude.some((pattern) => pattern.match(member)))) continue;
      seen.add(member);
      const manifest = member === "" ? cargoRoot : await read(`${member}/Cargo.toml`, cargo, (text) => Bun.TOML.parse(text));
      if (manifest === undefined) continue;
      const name = manifest.package?.name;
      if (name !== undefined) packages.set(member, { directory: member, name });
      for (const dependency of cargoPaths(manifest, cargoWorkspace)) {
        const target = insideRepo(dependency.inherited ? "" : member, dependency.path);
        if (target !== undefined) pending.push(target);
      }
    }
  }

  const npmRoot = await read("package.json", npm, (text) => JSON.parse(text));
  const pnpmManifest = await read("pnpm-workspace.yaml", pnpm, (text) => {
    const document = parseDocument(text);
    if (document.errors.length > 0) throw new Error("Invalid workspace YAML");
    return document.contents === null ? {} : document.toJS({ maxAliasCount: 20 });
  });
  const npmPatterns = npmRoot?.workspaces;
  let javascript = Array.isArray(npmPatterns) ? npmPatterns : npmPatterns?.packages;
  if (tracked.has("pnpm-workspace.yaml")) {
    javascript = pnpmManifest === undefined ? undefined : pnpmManifest.packages ?? [];
  }
  if (javascript !== undefined) {
    const patterns = npmWorkspacePatterns(javascript);
    const include = picomatch(patterns.members.map(normalizePattern), { dot: false });
    const exclude = picomatch(patterns.exclude.map(normalizePattern), { dot: false });
    if (npmRoot?.name !== undefined && !packages.has("")) packages.set("", { directory: "", name: npmRoot.name });
    for (const path of tracked) {
      if (!path.endsWith("/package.json")) continue;
      const member = directory(path);
      if (packages.has(member) || !include(member) || exclude(member)) continue;
      const manifest = await read(path, npm, (text) => JSON.parse(text));
      if (manifest?.name !== undefined) packages.set(member, { directory: member, name: manifest.name });
    }
  }
  return {
    packages: [...packages.values()],
    unavailable,
  };
}
