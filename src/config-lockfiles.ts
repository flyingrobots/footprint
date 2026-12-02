import { configKeyIdentity } from "./config-keys.ts";
import type { ConfigEntry, ConfigNode } from "./ports/config.ts";

type Lockfile = "npm" | "pnpm" | "nuget";

const LOCKFILES = new Map<string, Lockfile>([
  ["package-lock.json", "npm"],
  ["npm-shrinkwrap.json", "npm"],
  ["pnpm-lock.yaml", "pnpm"],
  ["packages.lock.json", "nuget"],
]);

const SECTIONS = new Set(["dependencies", "devDependencies", "optionalDependencies"]);

function npmVersion(path: readonly string[]): boolean {
  if (path.at(-1) !== "version") return false;
  if (path[0] === "packages") return path.length === 3 && path[1] !== "";
  if (path.length < 3 || path.length % 2 === 0) return false;
  return path.slice(0, -1).every((key, index) => index % 2 !== 0 || key === "dependencies");
}

function pnpmImporterVersion(path: readonly string[], node: ConfigNode): boolean {
  const relative = path[0] === "importers" ? path.slice(2) : path;
  const section = relative[0];
  if (section === undefined || !SECTIONS.has(section)) return false;
  return (relative.length === 2 && node.kind === "scalar") || (relative.length === 3 && relative[2] === "version");
}

function pnpmPackageVersion(path: readonly string[]): string | undefined {
  const locator = path[1];
  if (path.length !== 2 || locator === undefined || (path[0] !== "packages" && path[0] !== "snapshots")) return undefined;
  const packageId = locator.split("(")[0] ?? "";
  const separator = packageId.lastIndexOf("@");
  return separator > 0 && separator < packageId.length - 1 ? packageId.slice(separator + 1) : undefined;
}

function packageVersion(node: ConfigNode, path: readonly string[], lockfile: Lockfile): ConfigNode | undefined {
  if (lockfile === "pnpm") {
    const version = pnpmPackageVersion(path);
    if (version !== undefined) {
      const source = node.keySpan ?? { start: node.start, end: node.start };
      return { kind: "scalar", value: version, ...source };
    }
    if (node.kind === "scalar" && typeof node.value === "string" && pnpmImporterVersion(path, node)) {
      return { ...node, value: node.value.split("(")[0] ?? node.value };
    }
  }
  if (node.kind === "scalar" && typeof node.value === "string") {
    const isVersion = lockfile === "npm" ? npmVersion(path)
      : lockfile === "nuget" && path.length === 4 && path[0] === "dependencies" && path[3] === "resolved";
    if (isVersion) return node;
  }
  if (node.kind !== "object") return undefined;
  const entries = new Map<string, ConfigEntry>();
  for (const { key, node: child } of node.entries.values()) {
    if (typeof key !== "string") continue;
    const locator = lockfile === "pnpm" && path.length === 1 && (path[0] === "packages" || path[0] === "snapshots")
      ? key.split("(")[0] ?? key : key;
    const version = packageVersion(child, [...path, locator], lockfile);
    const identity = configKeyIdentity(locator);
    if (version !== undefined && !entries.has(identity)) entries.set(identity, { key: locator, node: version });
  }
  return entries.size > 0 ? { ...node, entries } : undefined;
}

/** Retain package identities and versions without bringing lockfile internals into edits. */
export function configTree(file: string, tree: ConfigNode): ConfigNode {
  const lockfile = LOCKFILES.get(file.split("/").at(-1) ?? "");
  if (lockfile === undefined) return tree;
  return packageVersion(tree, [], lockfile) ?? { kind: "object", entries: new Map(), start: tree.start, end: tree.end };
}
