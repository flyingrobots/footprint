import { posix } from "node:path";
import { z } from "zod";
import picomatch from "picomatch";
import { cargoPaths, normalizePattern, npmWorkspacePatterns } from "./workspaces.ts";
import type { FileChange } from "../footprint.ts";
import type { ChangedDependency, DependencyInputPort, LockedDependency, RegistryName } from "../ports/dependencies.ts";
import type { CommitId, HunkGitPort, TargetIdentifierGitPort } from "../ports/git.ts";
import {
  cargoLock, npmLock, npmPackagePaths, pnpmImporters, pnpmLock, pnpmWorkspace, pypiLock, pythonName, readableTomlLock, readToml,
} from "./dependency-locks.ts";

const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_MANIFESTS = 24;
const MAX_PARENT_DEPTH = 8;

function workspaceChild(path: string): boolean {
  return path !== "" && path !== "." && path !== ".." && !path.startsWith("../") && !posix.isAbsolute(path);
}
const Strings = z.array(z.string());
const Specifiers = z.record(z.string(), z.string());
const NpmManifest = z.object({
  workspaces: z.union([Strings, z.object({ packages: Strings })]).optional(),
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
  package: z.object({ name: z.string().min(1) }).optional(),
  workspace: z.object({
    dependencies: CargoDeps.optional(), members: Strings.optional(), exclude: Strings.optional(),
  }).optional(),
  target: z.record(z.string(), CargoTables).optional(),
});
const PythonManifest = z.object({
  project: z.object({
    dependencies: Strings.optional(), "optional-dependencies": z.record(z.string(), Strings).optional(),
  }).optional(),
  tool: z.object({ uv: z.object({
    sources: z.record(z.string(), z.unknown()).optional(),
    workspace: z.object({ members: Strings.optional(), exclude: Strings.optional() }).optional(),
  }).optional() }).optional(),
  "dependency-groups": z.record(z.string(), z.array(z.union([z.string(), z.object({ "include-group": z.string() })]))).optional(),
});

interface Declaration {
  readonly name: string;
  readonly requested: string;
  readonly external: boolean;
  readonly workspaceKey?: string;
  readonly inheritedKey?: string;
}

// The same crate can appear in multiple dependency tables. Inheritance
// and aliases preserve the package owner and its resolved crate name.
function declarationId({ name, workspaceKey }: Declaration): string {
  if (workspaceKey !== undefined) return "workspace\0" + workspaceKey + "\0" + name;
  return "direct\0" + name;
}

interface Manifest {
  readonly uvProject?: boolean;
  readonly cargo?: z.infer<typeof CargoManifest>;
  readonly declarations: readonly Declaration[];
  readonly owner?: string;
  readonly members?: readonly string[];
  readonly exclude?: readonly string[];
}

const LOCKS = {
  npm: ["npm-shrinkwrap.json", "package-lock.json", "pnpm-lock.yaml"],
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

function readManifest(registry: RegistryName, text: string, role: "input" | "ancestor" = "input"): Manifest | null {
  if (registry === "npm") {
    try {
      const parsed = NpmManifest.safeParse(JSON.parse(text));
      if (!parsed.success) return null;
      const sections = [parsed.data.peerDependencies, parsed.data.devDependencies, parsed.data.dependencies, parsed.data.optionalDependencies];
      const dependencies = new Map(sections.flatMap((section) => Object.entries(section ?? {})));
      const workspaces = parsed.data.workspaces;
      const patterns = Array.isArray(workspaces) ? workspaces : workspaces?.packages ?? [];
      return {
        ...npmWorkspacePatterns(patterns),
        declarations: [...dependencies].map(([name, requested]) => ({
          name, requested, external: /^(?:[a-z][\w+.-]*:|[\w.-]+\/[\w.-]+(?:#|$))/i.test(requested),
        })),
      };
    } catch {
      return null;
    }
  }
  if (registry === "crates.io") {
    const parsed = CargoManifest.safeParse(readToml(text));
    if (!parsed.success || (parsed.data.package === undefined && parsed.data.workspace === undefined)) return null;
    const tables = [parsed.data, ...Object.values(parsed.data.target ?? {})];
    const declarations = (section: z.infer<typeof CargoDeps>, workspace: boolean) =>
      Object.entries(section).map(([key, value]): Declaration => typeof value === "string"
        ? { name: key, requested: value, external: false, ...(workspace ? { workspaceKey: key } : {}) }
        : {
          name: value.package ?? key,
          requested: value.version ?? (value.workspace ? "workspace" : value.git ?? value.path ?? value.registry ?? ""),
          external: value.git !== undefined || value.path !== undefined || (value.registry !== undefined && value.registry !== "crates-io"),
          ...(workspace ? { workspaceKey: key } : {}),
          ...(value.workspace === true && !workspace ? { inheritedKey: key } : {}),
        });
    const direct = tables.flatMap((table) => [table.dependencies, table["dev-dependencies"], table["build-dependencies"]]
      .flatMap((section) => declarations(section ?? {}, false)));
    const workspace = declarations(parsed.data.workspace?.dependencies ?? {}, true);
    const owner = parsed.data.package?.name;
    return {
      cargo: parsed.data,
      declarations: [...direct, ...workspace],
      ...(owner === undefined ? {} : { owner }),
      members: parsed.data.workspace?.members ?? [],
      exclude: parsed.data.workspace?.exclude ?? [],
    };
  }
  const parsed = PythonManifest.safeParse(readToml(text));
  if (!parsed.success) return null;
  const { project, tool } = parsed.data;
  const workspace = tool?.uv?.workspace;
  // A valid tools-only pyproject.toml cannot own a member. Keep looking
  // for an outer declaration without treating this file as a project input.
  if (project === undefined && workspace === undefined) {
    return role === "ancestor" ? { declarations: [] } : null;
  }
  const groups = Object.values(parsed.data["dependency-groups"] ?? {}).flatMap((group) =>
    group.filter((item) => typeof item === "string"));
  const specs = [...(project?.dependencies ?? []), ...Object.values(project?.["optional-dependencies"] ?? {}).flat(), ...groups];
  const localSources = new Set(Object.keys(tool?.uv?.sources ?? {}).map(pythonName));
  return { uvProject: project !== undefined, members: workspace?.members ?? [], exclude: workspace?.exclude ?? [], declarations: specs.flatMap((requested) => {
    const name = /^\s*([A-Za-z0-9][A-Za-z0-9._-]*)/.exec(requested)?.[1];
    if (name === undefined) return [];
    const key = pythonName(name);
    return [{ name: key, requested, external: /^(?:\[[^\]]*\])?\s*@/.test(requested.trimStart().slice(name.length)) || localSources.has(key) }];
  }) };
}

export function dependencyManifestPaths(changes: readonly FileChange[]): readonly string[] {
  const paths = new Set<string>();
  for (const { path, previousPath } of changes) {
    const current = typeOfManifest(path) !== null ? path : manifestOfLock(path);
    if (current !== null) paths.add(current);
    const former = previousPath === undefined ? null : manifestOfLock(previousPath);
    if (former !== null) paths.add(former);
  }
  return [...paths].sort();
}

function locate(
  text: string, lockfile: string, manifest: string, declaration: Declaration, owners: readonly string[],
): LockedDependency | null {
  switch (posix.basename(lockfile)) {
    case "package-lock.json":
    case "npm-shrinkwrap.json":
      return npmLock(text, posix.relative(posix.dirname(lockfile), posix.dirname(manifest)) || ".", declaration.name);
    case "pnpm-lock.yaml":
      return pnpmLock(text, posix.relative(posix.dirname(lockfile), posix.dirname(manifest)) || ".", declaration.name);
    case "Cargo.lock": {
      const locked = cargoLock(text, owners, declaration.name);
      if (locked === null || declaration.workspaceKey === undefined) return locked;
      const constraint = declaration.requested.split(",").map((part) => {
        const trimmed = part.trim();
        return /^\d+(?:\.\d+(?:\.\d+(?:-[\w.-]+)?)?)?$/.test(trimmed) ? "^" + trimmed : trimmed;
      }).join(" ");
      return constraint !== "" && Bun.semver.satisfies(locked.version, constraint) ? locked : null;
    }
    case "uv.lock":
      return pypiLock(text, declaration.name);
    default: return null;
  }
}

function unquote(value: string): string {
  if (value.length > 1 && (value[0] === '"' || value[0] === "'") && value[0] === value.at(-1)) {
    return value.slice(1, -1);
  }
  return value;
}

function cargoExclusions(members: readonly string[], exclude: readonly string[]) {
  // Cargo compares literal path prefixes here, even when the member list also
  // contains globs. An explicit member subtree takes precedence over exclusions.
  const explicit = new Set(members);
  const excluded = new Set(exclude.map(normalizePattern));
  return (member: string): boolean => {
    let match = false;
    for (let dir = member; dir !== "." && dir !== "/"; dir = posix.dirname(dir)) {
      if (explicit.has(dir)) return false;
      if (excluded.has(dir)) match = true;
    }
    return match;
  };
}

function workspacePatterns(manifest: Manifest, registry: RegistryName) {
  const members = manifest.members ?? [];
  const exclude = manifest.exclude ?? [];
  if (members.includes("") || exclude.includes("")) return null;
  try {
    const patterns = members.map(normalizePattern);
    const options = { dot: registry !== "npm", strictBrackets: true };
    const included = picomatch(patterns, options);
    const exact = patterns.filter((pattern) => !picomatch.scan(pattern).isGlob);
    const excluded = registry === "crates.io" ? cargoExclusions(exact, exclude)
      : picomatch(exclude.map(normalizePattern), options);
    return { included, excluded, exact, hasGlobs: exact.length !== patterns.length };
  } catch {
    // Invalid or oversized patterns leave membership unmeasured.
    return null;
  }
}

export function gitDependencyInputs(
  git: Pick<HunkGitPort, "readFile"> & Partial<Pick<TargetIdentifierGitPort, "targetCandidatePaths">>,
): DependencyInputPort {
  return {
    async changedDependencies(changes, base, head, ambiguous) {
      const reads = new Map<string, ReturnType<HunkGitPort["readFile"]>>();
      function read(commit: CommitId, path: string) {
        const key = commit + "\0" + path;
        const stored = reads.get(key);
        if (stored !== undefined) return stored;
        const result = git.readFile(commit, path, MAX_INPUT_BYTES);
        reads.set(key, result);
        return result;
      }
      // Discovery and owner lookup may inspect the same shared lock many
      // times. Cache its validity and directories once per pinned path.
      const directories = new Map<string, readonly string[] | null>();
      function lockDirectories(commit: CommitId, path: string, registry: RegistryName, text: string) {
        const key = commit + "\0" + path;
        const cached = directories.get(key);
        if (cached !== undefined) return cached;
        const result = registry !== "npm" ? (readableTomlLock(registry, text) ? [] : null)
          : posix.basename(path) === "pnpm-lock.yaml" ? pnpmImporters(text) : npmPackagePaths(text);
        directories.set(key, result);
        return result;
      }
      type PnpmRule = (directory: string) => string | null;
      const pnpmRules = new Map<string, PnpmRule>();
      async function pnpmRule(commit: CommitId, root: string, text: string): Promise<PnpmRule> {
        const config = pnpmWorkspace(text);
        if (config === null) return () => null;
        const sharing = config.sharedWorkspaceLockfile;
        if (sharing === false || sharing === "false") return (directory) => directory;
        const patterns = npmWorkspacePatterns(config.packages ?? []);
        const rules = workspacePatterns({ declarations: [], ...patterns }, "npm");
        if (rules === null) return () => null;
        let shared: string | null = root;
        if (sharing === undefined) {
          // Versions differ on whether .npmrc can disable the default.
          // Only covered members depend on this setting.
          const settings = await read(commit, posix.join(root, ".npmrc"));
          if (settings !== null && (typeof settings !== "string" || settings.split("\n").some((line) => {
            const entry = /^\s*["']?shared-workspace-lockfile["']?\s*=\s*([^;#]*)/i.exec(line);
            return entry !== null && unquote(entry[1]?.trim() ?? "").toLowerCase() !== "true";
          }))) shared = null;
        }
        return (directory) => {
          const relative = posix.relative(root, directory);
          return rules.included(relative) && !rules.excluded(relative) ? shared : directory;
        };
      }
      // Undefined preserves importer-based discovery without a workspace
      // file. Null means the workspace owner could not be established.
      async function pnpmOwner(commit: CommitId, directory: string): Promise<string | null | undefined> {
        let root = directory;
        for (let depth = 0; depth <= MAX_PARENT_DEPTH; depth += 1) {
          const path = posix.join(root, "pnpm-workspace.yaml");
          if (ambiguous.has(path)) return null;
          const text = await read(commit, path);
          if (text !== null) {
            if (typeof text !== "string") return null;
            if (root === directory) return root;
            const key = commit + "\0" + path;
            const rule = pnpmRules.get(key) ?? await pnpmRule(commit, root, text);
            pnpmRules.set(key, rule);
            return rule(directory);
          }
          if (root === ".") return undefined;
          root = posix.dirname(root);
        }
        return null;
      }
      async function lockAt(
        commit: CommitId, manifest: string, registry: RegistryName,
        workspaceRoot?: string, requiredBy?: string,
      ) {
        const directory = posix.dirname(manifest);
        const owner = workspaceRoot ?? directory;
        function selected(path: string, text: Awaited<ReturnType<typeof read>>) {
          if (text === null) return null;
          if (requiredBy !== undefined &&
            (typeof text !== "string" || lockDirectories(commit, path, registry, text) === null)) {
            unavailableManifests.push(requiredBy);
            return null;
          }
          return typeof text === "string" ? { path, text } : null;
        }
        // Cargo and uv use the verified workspace lock even when a
        // member retains a lock from standalone development.
        if (registry !== "npm") {
          const path = posix.join(owner, LOCKS[registry][0]);
          return selected(path, await read(commit, path));
        }
        let dir = directory;
        for (let level = 0; level <= MAX_PARENT_DEPTH; level += 1) {
          for (const name of LOCKS[registry]) {
            // Hoisting is evidence only inside the package's own project.
            if (name === "package-lock.json" && dir !== owner) continue;
            if (name === "npm-shrinkwrap.json" && dir !== owner && dir !== directory) continue;
            const path = posix.join(dir, name);
            const text = await read(commit, path);
            if (text === null) continue;
            if (name === "pnpm-lock.yaml") {
              const shared = await pnpmOwner(commit, directory);
              if (shared === null) {
                unavailableManifests.push(requiredBy ?? manifest);
                return null;
              }
              if (shared !== undefined && shared !== dir) continue;
              if (typeof text !== "string") return selected(path, text);
              const importers = lockDirectories(commit, path, registry, text);
              if (importers === null) {
                unavailableManifests.push(manifest);
                return null;
              }
              if (dir !== directory && !importers.includes(posix.relative(dir, directory))) continue;
            }
            return selected(path, text);
          }
          // An npm workspace declaration does not bound pnpm importers.
          // The ownership checks above still restrict npm locks to their project.
          if (dir === ".") return null;
          dir = posix.dirname(dir);
        }
        return null;
      }
      async function npmSettings(commit: CommitId, manifest: string): Promise<ReadonlyMap<string, ReadonlySet<string>> | null> {
        const paths: string[] = [];
        let dir = posix.dirname(manifest);
        for (let level = 0; level <= MAX_PARENT_DEPTH; level += 1) {
          paths.push(posix.join(dir, ".npmrc"));
          if (dir === ".") break;
          dir = posix.dirname(dir);
        }
        const settings = new Map<string, Set<string>>();
        for (const path of paths) {
          const text = await read(commit, path);
          if (text === null) continue;
          if (typeof text !== "string") return null;
          for (const line of text.split("\n")) {
            const content = line.trim();
            if (content === "" || /^[;#]/.test(content)) continue;
            const setting = /^([^=]+)=(.*)$/.exec(content);
            const key = unquote(setting?.[1]?.trim() ?? content).toLowerCase();
            if (!/^(registry|@[\w.-]+:registry|omit-lockfile-registry-resolved)$/.test(key)) {
              if (/registry/i.test(key) && !/^(?:\/\/|[^:]+-registry$)/.test(key)) return null;
              continue;
            }
            const value = setting?.[2]?.trim().match(/^(?:"[^"]*"|'[^']*'|[^\s;#]+)(?=\s*(?:[;#]|$))/)?.[0];
            if (value === undefined) return null;
            const values = settings.get(key) ?? new Set<string>();
            values.add(unquote(value));
            settings.set(key, values);
          }
        }
        return settings;
      }

      const direct = dependencyManifestPaths(changes);
      const paths = new Set(direct.slice(0, MAX_MANIFESTS));
      const unavailableManifests = direct.slice(MAX_MANIFESTS);
      // Reserve the same slots for discovery and Cargo inheritance on each pinned tree.
      const headSlots = new Set(paths);
      const baseSlots = new Set([...paths].map((path) => changes.find((change) => change.path === path)?.previousPath ?? path));
      function reserve(commit: CommitId, path: string) {
        const slots = commit === head ? headSlots : baseSlots;
        if (slots.has(path)) return true;
        if (slots.size >= MAX_MANIFESTS) return false;
        slots.add(path);
        return true;
      }

      // A pinned search can rule out a manifest candidate without reading
      // another manifest. JSON objects require "{". A TOML workspace uses
      // a table header or an assignment, even with escaped keys.
      const candidatePaths = new Map<CommitId, ReadonlySet<string> | null>();
      async function manifestCandidates(commit: CommitId) {
        let candidates = candidatePaths.get(commit);
        if (candidates === undefined) {
          const result = await git.targetCandidatePaths?.(commit, ["{", "[", "="]);
          candidates = Array.isArray(result) ? new Set<string>(result) : null;
          candidatePaths.set(commit, candidates);
        }
        return candidates;
      }

      const cargoOwners = new Map<string, Manifest>();
      // Discovery selects manifests to inspect. Ownership always starts at
      // the nearest ancestor, independently on each pinned tree.
      async function workspaceOwner(
        commit: CommitId, path: string, registry: RegistryName,
      ): Promise<string | undefined | null> {
        const directory = posix.dirname(path);
        let root = directory;
        for (let depth = 0; root !== "." && depth < MAX_PARENT_DEPTH; depth += 1) {
          root = posix.dirname(root);
          const relative = posix.relative(root, directory);
          const rootPath = posix.join(root, posix.basename(path));
          if (ambiguous.has(rootPath)) return null;
          if (!reserve(commit, rootPath)) {
            const candidates = await manifestCandidates(commit);
            if (candidates !== null && !candidates.has(rootPath)) continue;
            return null;
          }
          const text = await read(commit, rootPath);
          if (text === null) continue;
          const owner = typeof text === "string" ? readManifest(registry, text, "ancestor") : null;
          if (owner === null) return null;
          if (registry === "crates.io") {
            if (owner.cargo?.workspace === undefined) continue;
            const members = await memberPaths(commit, rootPath, owner);
            if (members === null) return null;
            if (members.paths.includes(path)) {
              cargoOwners.set(commit + "\0" + root, owner);
              return root;
            }
            // Missing a path in an incomplete traversal cannot prove independence.
            if (!members.complete) return null;
            continue;
          }
          const patterns = workspacePatterns(owner, registry);
          if (patterns === null) return null;
          if (patterns.included(relative) && !patterns.excluded(relative)) return root;
          if (owner.uvProject) return undefined;
        }
        return root !== "." ? null : undefined;
      }

      interface Membership {
        readonly paths: readonly string[];
        readonly complete: boolean;
      }
      const cargoMembership = new Map<string, Membership | null>();
      async function memberPaths(
        commit: CommitId, path: string, manifest: Manifest, packages?: readonly string[],
      ): Promise<Membership | null> {
        if (manifest.cargo === undefined) return discoverMembers(commit, path, manifest, packages);
        const key = commit + "\0" + path;
        const cached = cargoMembership.get(key);
        if (cached !== undefined) return cached;
        const result = await discoverMembers(commit, path, manifest);
        cargoMembership.set(key, result);
        return result;
      }

      async function discoverMembers(
        commit: CommitId, path: string, manifest: Manifest, packages: readonly string[] = [],
      ): Promise<Membership | null> {
        let complete = true;
        const file = posix.basename(path);
        const registry = typeOfManifest(path);
        if (registry === null) return null;
        const patterns = workspacePatterns(manifest, registry);
        if (patterns === null) return null;
        const directory = posix.dirname(path);
        const members = new Set(patterns.exact);
        if (patterns.hasGlobs) {
          const candidates = packages.length > 0
            ? packages.map((dir) => posix.join(directory, dir, file))
            : await manifestCandidates(commit);
          if (candidates === null) return null;
          for (const candidate of candidates) {
            if (posix.basename(candidate) !== file) continue;
            const relative = posix.relative(directory, posix.dirname(candidate));
            if (workspaceChild(relative) && patterns.included(relative)) members.add(relative);
          }
        }
        const eligible = [...members].filter((member) => workspaceChild(member) && !patterns.excluded(member));
        const workspace = manifest.cargo?.workspace;
        if (manifest.cargo !== undefined && workspace !== undefined) {
          const seen = new Set(eligible);
          const follow = (parent: string, cargo: z.infer<typeof CargoManifest>) => {
            for (const dependency of cargoPaths(cargo, workspace)) {
              if (posix.isAbsolute(dependency.path)) continue;
              const member = normalizePattern(posix.join(dependency.inherited ? "." : parent, dependency.path));
              if (!workspaceChild(member) || seen.has(member) || patterns.excluded(member)) continue;
              seen.add(member);
              eligible.push(member);
            }
          };
          follow(".", manifest.cargo);
          for (const member of eligible) {
            const memberPath = posix.join(directory, member, file);
            if (ambiguous.has(memberPath) || !reserve(commit, memberPath)) {
              complete = false;
              continue;
            }
            const text = await read(commit, memberPath);
            const cargo = typeof text === "string" ? readManifest("crates.io", text)?.cargo : undefined;
            if (cargo === undefined) complete = false;
            else follow(member, cargo);
          }
        }
        return { paths: eligible.map((member) => posix.join(directory, member, file)), complete };
      }

      async function workspaceMembers(commit: CommitId, path: string, manifest: Manifest): Promise<readonly Manifest[]> {
        const members = await memberPaths(commit, path, manifest);
        if (!members?.complete) return [];
        const results = await Promise.all(members.paths.map(async (member) => {
          const text = await read(commit, member);
          return typeof text === "string" ? readManifest("crates.io", text) : null;
        }));
        if (results.includes(null)) return [];
        return [manifest, ...results.filter((member) => member !== null)];
      }

      function owners(manifest: Manifest, declaration: Declaration, members: readonly Manifest[]): readonly string[] {
        const key = declaration.workspaceKey;
        if (key === undefined) return manifest.owner === undefined ? [] : [manifest.owner];
        return members.flatMap((member) =>
          member.owner !== undefined && member.declarations.some((entry) => entry.inheritedKey === key)
            ? [member.owner] : []);
      }

      function resolveInheritance(commit: CommitId, manifest: Manifest, root: string | undefined) {
        if (!manifest.declarations.some((entry) => entry.inheritedKey !== undefined)) return manifest.declarations;
        const owner = root === undefined ? manifest : cargoOwners.get(commit + "\0" + root);
        if (owner === undefined) return manifest.declarations;
        const aliases = new Map(owner.declarations.flatMap((entry) =>
          entry.workspaceKey === undefined ? [] : [[entry.workspaceKey, entry] as const]));
        return manifest.declarations.map((entry) => {
          const source = entry.inheritedKey === undefined ? undefined : aliases.get(entry.inheritedKey);
          return source === undefined ? entry : { ...entry, name: source.name, external: source.external };
        });
      }

      function unmatchedAliases(members: readonly Manifest[], other: Manifest) {
        const aliases = new Map<string, Declaration | null>();
        const root = members[0];
        if (root === undefined) return aliases;
        const retained = new Set(other.declarations.map((entry) => entry.workspaceKey));
        for (const entry of root.declarations) {
          if (entry.workspaceKey === undefined || retained.has(entry.workspaceKey) || entry.external) continue;
          const consumers = [...owners(root, entry, members)].sort();
          if (consumers.length === 0) continue;
          const signature = [entry.name, entry.requested, ...consumers].join("\0");
          aliases.set(signature, aliases.has(signature) ? null : entry);
        }
        return aliases;
      }

      const invalidLocks = new Set<string>();
      const priorCandidates = new Set<string>();
      const renamed = new Set(changes.flatMap(({ previousPath }) => previousPath ?? []));
      async function discoverLock(commit: CommitId, path: string) {
        const root = manifestOfLock(path);
        if (root === null || !paths.has(root) || ambiguous.has(root) || ambiguous.has(path)) return;
        const registry = typeOfManifest(root);
        if (registry === null) return;
        // A sibling shrinkwrap takes precedence even if the changed
        // package-lock cannot be read. pnpm coverage depends on importers.
        if (posix.basename(path) === "package-lock.json" &&
          await read(commit, posix.join(posix.dirname(path), "npm-shrinkwrap.json")) !== null) return;
        const lock = await read(commit, path);
        if (lock === null) return;
        const pnpm = posix.basename(path) === "pnpm-lock.yaml";
        let members: readonly string[] | null;
        if (pnpm) {
          const owner = await pnpmOwner(commit, posix.dirname(root));
          if (owner !== null && owner !== undefined && owner !== posix.dirname(root)) return;
          // A sibling npm lock may own the root without owning these importers.
          // Read the changed lock directly and check precedence for each member.
          const importers = typeof lock === "string" ? lockDirectories(commit, path, registry, lock) : null;
          members = importers?.map((dir) => posix.join(posix.dirname(path), dir, "package.json")) ?? null;
        } else {
          const text = await read(commit, root);
          const manifest = typeof text === "string" ? readManifest(registry, text) : null;
          if (manifest === null) return;
          if (!manifest.members?.length && !manifest.exclude?.length && manifest.cargo?.workspace === undefined) return;
          const packages = typeof lock === "string" ? lockDirectories(commit, path, registry, lock) : null;
          const discovery = packages === null ? null : await memberPaths(commit, root, manifest, packages);
          members = discovery?.paths ?? null;
        }
        if (members === null) {
          invalidLocks.add(path);
          unavailableManifests.push(root);
          return;
        }
        for (const member of members) {
          if (paths.has(member) || (commit === base && renamed.has(member))) continue;
          if (commit === base && registry !== "npm") {
            // A surviving lock can lose members. Check for a new owner or a
            // standalone lock before spending manifest slots on old paths.
            if (priorCandidates.has(member)) continue;
            if (priorCandidates.size >= MAX_MANIFESTS) {
              unavailableManifests.push(member);
              continue;
            }
            priorCandidates.add(member);
            const nextOwner = await workspaceOwner(head, member, registry);
            if (nextOwner === undefined && await read(head, posix.join(posix.dirname(member), LOCKS[registry][0])) === null) continue;
          }
          if (!reserve(commit, member)) {
            unavailableManifests.push(member);
            continue;
          }
          if (pnpm) {
            const owner = await pnpmOwner(commit, posix.dirname(member));
            if (owner !== null && owner !== undefined && owner !== posix.dirname(root)) continue;
          }
          // A pnpm importer can also belong to a declared npm workspace.
          // Ignore a stale package-lock.json there just as in the final comparison.
          const workspaceRoot = pnpm ? await workspaceOwner(commit, member, registry) : posix.dirname(root);
          const owner = workspaceRoot === null ? null : await lockAt(commit, member, registry, workspaceRoot);
          if (owner === null) unavailableManifests.push(member);
          else if (owner.path === path) {
            if (!reserve(commit === head ? base : head, member)) {
              unavailableManifests.push(member);
              continue;
            }
            paths.add(member);
          }
        }
      }
      // A removed lock or importer can expose an existing lock that did not
      // change. Reserve head candidates first and compare each member once.
      for (const { path } of changes) await discoverLock(head, path);
      for (const { path, previousPath } of changes) {
        const prior = previousPath ?? path;
        if (!invalidLocks.has(prior)) await discoverLock(base, prior);
      }
      const dependencies: ChangedDependency[] = [];
      const workspacePins = new Set<string>();
      const inheritedPins = new Map<ChangedDependency, string>();
      for (const manifest of paths) {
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
        const settings = registry === "npm" ? await npmSettings(head, manifest) : new Map<string, ReadonlySet<string>>();
        const nextRoot = await workspaceOwner(head, manifest, registry);
        const hasPriorDeclarations = previous.declarations.length > 0;
        const prevRoot = hasPriorDeclarations ? await workspaceOwner(base, previousPath, registry) : undefined;
        if (nextRoot === null || prevRoot === null) {
          unavailableManifests.push(manifest);
          continue;
        }
        const requiredBy = next.declarations.some((entry) => !entry.external) ? manifest : undefined;
        const nextLock = await lockAt(head, manifest, registry, nextRoot, requiredBy);
        const prevLock = hasPriorDeclarations ? await lockAt(base, previousPath, registry, prevRoot, requiredBy) : null;
        const priorImporter = prevLock !== null && posix.basename(prevLock.path) === "pnpm-lock.yaml" &&
          posix.dirname(prevLock.path) !== posix.dirname(previousPath);
        if ((nextRoot !== undefined || prevRoot !== undefined || priorImporter) &&
          (nextLock === null || (hasPriorDeclarations && prevLock === null))) {
          unavailableManifests.push(manifest);
        }
        const nextMembers = next.declarations.some((entry) => entry.workspaceKey !== undefined)
          ? await workspaceMembers(head, manifest, next) : [];
        const prevMembers = previous.declarations.some((entry) => entry.workspaceKey !== undefined)
          ? await workspaceMembers(base, previousPath, previous) : [];
        // Cargo aliases and Python markers can request several releases of
        // one package. Only infer a switch when the prior request is unique.
        const old = new Map<string, Map<string, Declaration>>();
        for (const declaration of resolveInheritance(base, previous, prevRoot)) {
          const id = declarationId(declaration);
          const requests = old.get(id) ?? new Map<string, Declaration>();
          requests.set(declaration.requested, declaration);
          old.set(id, requests);
        }
        // Pair only one-to-one workspace key renames with the same resolved
        // crate, requirement and consumers on two complete traversals.
        if (prevMembers.length && nextMembers.length) {
          const removed = unmatchedAliases(prevMembers, next);
          for (const [signature, added] of unmatchedAliases(nextMembers, previous)) {
            const prior = removed.get(signature);
            if (added && prior) old.set(declarationId(added), new Map([[prior.requested, prior]]));
          }
        }
        const seen = new Set<string>();
        for (const declaration of resolveInheritance(head, next, nextRoot)) {
          // Inherited Cargo pins are already attributed to the workspace declaration.
          if (declaration.inheritedKey !== undefined && !direct.includes(manifest)) continue;
          const { name, requested } = declaration;
          const scope = name.startsWith("@") ? name.split("/", 1)[0] : undefined;
          // npm can ignore workspace-local configuration. A public route is safe to use only
          // when the observed defaults and applicable scope entries agree on the public registry.
          const scoped = scope === undefined ? undefined : settings?.get(scope.toLowerCase() + ":registry");
          const routes = [...(settings?.get("registry") ?? []), ...(scoped ?? [])];
          const publicRoute = routes.some((route) => /^https:\/\/registry\.npmjs\.org\/?$/.test(route));
          const privateRoute = routes.some((route) => !/^https:\/\/registry\.npmjs\.org\/?$/.test(route));
          const omitted = [...(settings?.get("omit-lockfile-registry-resolved") ?? [])]
            .some((setting) => setting.toLowerCase() !== "false");
          const external = declaration.external || (privateRoute && !publicRoute);
          const routingUnknown = registry === "npm" && (settings === null || (privateRoute && publicRoute) || (omitted && !publicRoute));
          const id = declarationId(declaration);
          const request = id + "\0" + requested;
          if (seen.has(request)) continue;
          seen.add(request);
          const alternatives = old.get(id);
          const before = alternatives?.get(requested) ??
            (alternatives?.size === 1 ? alternatives.values().next().value : undefined);
          const locked = nextLock === null || external || routingUnknown ? null : locate(nextLock.text, nextLock.path, manifest, declaration, owners(next, declaration, nextMembers));
          const priorOwners = before === undefined ? [] : owners(previous, before, prevMembers);
          const prior = prevLock === null || before === undefined || before.external ? null :
            locate(prevLock.text, prevLock.path, previousPath, before, priorOwners);
          if (before?.requested === requested) {
            // An unchanged request yields no dependency row when the registry
            // route is unknown, regardless of which lock selected the manifest.
            if (routingUnknown && !external) unavailableManifests.push(manifest);
            // A complete traversal includes the root. With no prior consumers
            // there was no inherited pin to measure before the package switch.
            const unused = before.workspaceKey !== undefined && prevMembers.length > 0 && priorOwners.length === 0;
            if (locked !== null && prior === null && !unused) unavailableManifests.push(manifest);
            if (locked === null || prior === null || locked.version === prior.version) continue;
          }
          if (before !== undefined && locked !== null && locked.version === prior?.version) continue;
          if (registry === "crates.io" && locked !== null) {
            const edge = "pin\0" + id + "\0" + locked.version;
            if (seen.has(edge)) continue;
            seen.add(edge);
          }
          const dependency: ChangedDependency = {
            name, requested, manifest, registry,
            ...(nextLock === null ? {} : { lockfile: nextLock.path }),
            ...(locked === null ? { reason: external ? "non_registry_source" : "exact_version_unavailable" } : { locked }),
            ...(prior === null ? {} : { previousVersion: prior.version }),
          };
          if (locked !== null && prior !== null && nextLock !== null && prevLock !== null) {
            const key = declaration.workspaceKey ?? declaration.inheritedKey;
            const priorKey = before?.workspaceKey ?? before?.inheritedKey;
            if (key !== undefined && priorKey !== undefined) {
              const pin = [prevLock.path, nextLock.path, priorKey, key, name, prior.version, locked.version].join("\0");
              if (declaration.workspaceKey !== undefined) workspacePins.add(pin);
              else if (before?.inheritedKey !== undefined) inheritedPins.set(dependency, pin);
            }
          }
          dependencies.push(dependency);
        }
      }
      // The workspace row covers the same measured inherited transition
      // even if the member sorted before its workspace root.
      return {
        dependencies: dependencies.filter((entry) => !workspacePins.has(inheritedPins.get(entry) ?? "")),
        unavailableManifests: [...new Set(unavailableManifests)].sort(),
      };
    },
  };
}
