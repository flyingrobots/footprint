import { parseDocument } from "yaml";
import { z } from "zod";
import type { LockedDependency } from "../ports/dependencies.ts";

const ExactNode = z.string().regex(/^\d+\.\d+\.\d+(?:[-+][\da-z.-]+)*$/i);
const ExactPython = z.string().regex(/^[0-9][0-9A-Za-z.!+_-]*$/);
const NpmPackage = z.object({
  version: z.string().optional(), integrity: z.string().optional(), resolved: z.string().optional(), link: z.boolean().optional(),
});
const NpmLock = z.object({
  packages: z.record(z.string(), NpmPackage).optional(),
  dependencies: z.record(z.string(), NpmPackage).optional(),
});
const PnpmDep = z.union([z.string(), z.object({ version: z.string() })]);
const PnpmImporter = z.object({
  dependencies: z.record(z.string(), PnpmDep).optional(),
  devDependencies: z.record(z.string(), PnpmDep).optional(),
  optionalDependencies: z.record(z.string(), PnpmDep).optional(),
});
const PnpmRelease = z.object({ resolution: z.object({ integrity: z.string().optional(), tarball: z.string().optional() }).optional() });
const PnpmLock = z.object({
  importers: z.record(z.string(), PnpmImporter),
  packages: z.record(z.string(), PnpmRelease).optional(),
});
const PnpmWorkspace = z.object({
  packages: z.array(z.string()).optional(),
  sharedWorkspaceLockfile: z.union([z.boolean(), z.enum(["true", "false"])]).optional(),
});
const CargoPackage = z.object({
  name: z.string(), version: ExactNode, source: z.string().optional(), checksum: z.string().optional(),
  dependencies: z.array(z.string()).optional(),
});
const CargoLock = z.object({ package: z.array(CargoPackage) });
const PypiArtifact = z.object({ url: z.url(), hash: z.string().min(1) });
const PypiPackage = z.object({
  name: z.string(), version: ExactPython,
  source: z.object({ registry: z.string().optional() }),
  sdist: PypiArtifact.optional(), wheels: z.array(PypiArtifact).optional(),
});
const PypiLock = z.object({ package: z.array(PypiPackage) });

function json(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

export function readToml(text: string): unknown {
  try { return Bun.TOML.parse(text); } catch { return null; }
}

// An empty TOML lock can omit the package array. If records are
// present they must decode with the same schema used for pin lookup.
const CargoDiscovery = CargoLock.partial();
const PyPIDiscovery = PypiLock.partial();

export function readableTomlLock(registry: "crates.io" | "PyPI", text: string): boolean {
  const schema = registry === "crates.io" ? CargoDiscovery : PyPIDiscovery;
  return schema.safeParse(readToml(text)).success;
}

function yaml(text: string): unknown {
  try {
    const doc = parseDocument(text);
    return doc.errors.length === 0 ? doc.toJS({ maxAliasCount: 0 }) : null;
  } catch {
    return null;
  }
}

function publicNpm(url: string | undefined): boolean {
  if (url === undefined) return true;
  try {
    const parsed = new URL(url);
    return parsed.origin === "https://registry.npmjs.org" && parsed.username === "" && parsed.password === "";
  } catch {
    return false;
  }
}

export function npmLock(text: string, importer: string, name: string): LockedDependency | null {
  const decoded = NpmLock.safeParse(json(text));
  if (!decoded.success) return null;
  const { packages, dependencies } = decoded.data;
  // The nearest installed copy shadows higher versions, even if its
  // source or version cannot be used for a public registry lookup.
  const directories = importer === "." ? [] : importer.split("/");
  const key = "node_modules/" + name;
  let info = packages?.[directories.concat(key).join("/")];
  while (info === undefined && directories.length > 0) {
    directories.pop();
    info = packages?.[directories.concat(key).join("/")];
  }
  if (info === undefined && importer === ".") info = dependencies?.[name];
  const exact = ExactNode.safeParse(info?.version);
  if (!exact.success || info?.link === true || !publicNpm(info?.resolved)) return null;
  return { version: exact.data, ...(info?.integrity === undefined ? {} : { integrity: info.integrity }) };
}

function memberDirectory(dir: string): boolean {
  return dir.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part !== "node_modules");
}

export function npmPackagePaths(text: string): readonly string[] | null {
  const decoded = NpmLock.safeParse(json(text));
  return decoded.success ? Object.keys(decoded.data.packages ?? {}).filter(memberDirectory) : null;
}

export function pnpmImporters(text: string): readonly string[] | null {
  const decoded = PnpmLock.safeParse(yaml(text));
  if (!decoded.success) return null;
  return Object.keys(decoded.data.importers).filter(memberDirectory);
}

export function pnpmWorkspace(text: string) {
  const decoded = PnpmWorkspace.safeParse(text.trim() === "" ? {} : yaml(text));
  return decoded.success ? decoded.data : null;
}

export function pnpmLock(text: string, importer: string, name: string): LockedDependency | null {
  const decoded = PnpmLock.safeParse(yaml(text));
  if (!decoded.success) return null;
  const entry = decoded.data.importers[importer];
  const value = entry?.dependencies?.[name] ?? entry?.devDependencies?.[name] ?? entry?.optionalDependencies?.[name];
  const version = typeof value === "string" ? value : value?.version;
  const exact = ExactNode.safeParse(version?.split("(", 1)[0]);
  if (!exact.success) return null;
  const key = name + "@" + exact.data;
  const resolution = (decoded.data.packages?.[key] ?? decoded.data.packages?.["/" + key])?.resolution;
  if (!publicNpm(resolution?.tarball)) return null;
  return { version: exact.data, ...(resolution?.integrity === undefined ? {} : { integrity: resolution.integrity }) };
}

const cratesSources = new Set(["registry+https://github.com/rust-lang/crates.io-index", "sparse+https://index.crates.io/"]);

export function cargoLock(text: string, owners: readonly string[], name: string): LockedDependency | null {
  const parsed = CargoLock.safeParse(readToml(text));
  if (!parsed.success) return null;
  const packages = parsed.data.package;
  const importers = packages.filter((entry) => entry.source === undefined && owners.includes(entry.name));
  const declarations = [...new Set(importers.flatMap((entry) => entry.dependencies ?? [])
    .filter((dep) => dep.split(" ", 1)[0] === name))];
  const declaration = declarations.length === 1 ? declarations[0] : undefined;
  if (declaration === undefined) return null;
  const [, wantedVersion, wantedSource] = declaration.split(" ");
  const matches = packages.filter((entry) => entry.name === name &&
    (wantedVersion === undefined || wantedVersion === entry.version) &&
    (wantedSource === undefined || wantedSource === "(" + entry.source + ")"));
  const entry = matches.length === 1 ? matches[0] : undefined;
  if (entry?.source === undefined || !cratesSources.has(entry.source)) return null;
  return { version: entry.version, ...(entry.checksum === undefined ? {} : { integrity: entry.checksum }) };
}

export function pythonName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
}

export function pypiLock(text: string, name: string): LockedDependency | null {
  const parsed = PypiLock.safeParse(readToml(text));
  if (!parsed.success) return null;
  const matches = parsed.data.package.filter((pkg) => pythonName(pkg.name) === pythonName(name));
  const entry = matches.length === 1 ? matches[0] : undefined;
  if (entry === undefined || entry.source.registry?.replace(/\/$/, "") !== "https://pypi.org/simple") return null;
  const artifacts = [...(entry.sdist === undefined ? [] : [entry.sdist]), ...(entry.wheels ?? [])]
    .map(({ url, hash }) => ({ url, digest: hash }));
  return { version: entry.version, artifacts };
}
