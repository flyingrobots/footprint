import { z } from "zod";
import { pythonName } from "./dependency-locks.ts";
import type { DependencyRegistryPort, PackageRegistryEvidence, RegistryFact, RegistryLimitation } from "../ports/dependencies.ts";
import type { RemoteAllowance } from "../remote.ts";
import type { Failure } from "../symbols.ts";

const Timestamp = z.iso.datetime({ offset: true });
const Sha256 = z.string().regex(/^[0-9a-f]{64}$/i);
const Npm = z.object({
  name: z.string().min(1),
  version: z.string().min(1),
  license: z.string().nullable().optional(),
  maintainers: z.array(z.unknown()).optional(),
  scripts: z.object({
    preinstall: z.string().optional(), install: z.string().optional(), postinstall: z.string().optional(),
  }).optional(),
  dist: z.object({ tarball: z.url(), integrity: z.string().min(1).optional() }).optional(),
});
const NpmTime = z.object({ time: z.record(z.string(), z.string()) });
const Cargo = z.object({ version: z.object({
  num: z.string(), created_at: Timestamp, license: z.string().nullable().optional(), checksum: Sha256.optional(),
}) });
const CargoOwners = z.object({ users: z.array(z.object({ kind: z.enum(["user", "team"]) })) });
const Pypi = z.object({
  info: z.object({
    name: z.string().min(1), version: z.string().min(1),
    license_expression: z.string().nullable().optional(), license: z.string().nullable().optional(),
  }),
  ownership: z.object({ roles: z.array(z.object({ role: z.string() })) }).nullable().optional(),
  urls: z.array(z.object({
    filename: z.string().min(1), url: z.url(), upload_time_iso_8601: Timestamp,
    digests: z.object({ sha256: Sha256 }),
  })),
});

function decode<T>(text: string, schema: z.ZodType<T>): T | null {
  try {
    const parsed = schema.safeParse(JSON.parse(text));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function npmRelease(json: string, name: string, version: string) {
  const data = decode(json, Npm);
  if (data === null || data.name !== name || data.version !== version) return null;
  const { dist, scripts } = data;
  const installHooks = (["preinstall", "install", "postinstall"] as const).filter((hook) => scripts?.[hook] !== undefined);
  return {
    licence: data.license ?? null,
    installHooks,
    maintainers: data.maintainers?.length ?? null,
    artifacts: dist?.integrity === undefined ? [] : [{ url: dist.tarball, digest: dist.integrity }],
  };
}

export function npmPublication(json: string, version: string): string | null {
  const parsed = Timestamp.safeParse(decode(json, NpmTime)?.time[version]);
  return parsed.success ? parsed.data : null;
}

export function cargoRelease(json: string, version: string) {
  const metadata = decode(json, Cargo)?.version;
  if (metadata === undefined || metadata.num !== version) return null;
  return { licence: metadata.license ?? null, published: metadata.created_at, checksum: metadata.checksum ?? null };
}

export function cargoOwners(json: string) {
  const rows = decode(json, CargoOwners)?.users;
  if (rows === undefined) return null;
  return {
    users: rows.filter(({ kind }) => kind === "user").length,
    teams: rows.filter(({ kind }) => kind === "team").length,
  };
}

export function pypiRelease(json: string, name: string, version: string) {
  const data = decode(json, Pypi);
  if (data === null || pythonName(data.info.name) !== pythonName(name) || data.info.version !== version) return null;
  const licence = data.info.license_expression || data.info.license || null;
  const roles = data.ownership?.roles;
  const sortedTimes = data.urls.map(({ upload_time_iso_8601 }) => upload_time_iso_8601);
  sortedTimes.sort((first, second) => Date.parse(first) - Date.parse(second));
  return {
    licence,
    licenceField: data.info.license_expression ? "info.license_expression" : licence === null ? null : "info.license",
    published: sortedTimes[0] ?? null,
    owners: roles?.filter(({ role }) => role === "Owner").length ?? null,
    maintainers: roles?.filter(({ role }) => role === "Maintainer").length ?? null,
    artifacts: data.urls.map(({ filename, url, digests }) => ({ filename, url, sha256: digests.sha256 })),
  };
}

const RELEASE_BYTES = 1024 * 1024;
const NPM_PROJECT_BYTES = 4 * RELEASE_BYTES;
const REGISTRY_TIMEOUT_MS = 8000;

type ReadRegistry = (url: string, maxBytes: number) => Promise<string | Failure>;

async function fetchRegistry(url: string, maxBytes: number): Promise<string | Failure> {
  try {
    const response = await fetch(url, {
      credentials: "omit", redirect: "error", signal: AbortSignal.timeout(REGISTRY_TIMEOUT_MS),
      headers: { accept: "application/json", "user-agent": "Footprint (https://github.com/flyingrobots/footprint)" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return { code: "registry.http", reason: "Registry returned HTTP " + response.status + "." };
    }
    const body = response.body?.getReader();
    if (body === undefined) return { code: "registry.body_missing", reason: "Registry response had no body." };
    let bytes = 0;
    let text = "";
    const decoder = new TextDecoder("utf-8", { fatal: true });
    try {
      for (;;) {
        const { done, value } = await body.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > maxBytes) return { code: "registry.body_limit", reason: "Registry response exceeded " + maxBytes + " decoded bytes." };
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      await body.cancel().catch(() => {});
    }
  } catch {
    return { code: "registry.read_failed", reason: "Registry response could not be read within its request deadline." };
  }
}

function sriAgreement(locked: string, reported: string): string {
  const expected = locked.trim().split(/\s+/);
  const published = reported.trim().split(/\s+/);
  if (expected.some((digest) => published.includes(digest))) return "Matching hash";
  const algorithms = new Set(published.map((digest) => digest.split("-", 1)[0]));
  return expected.some((digest) => algorithms.has(digest.split("-", 1)[0])) ? "Different hash" : "No common hash algorithm";
}

export function dependencyRegistry(allowance: RemoteAllowance, transport: ReadRegistry = fetchRegistry): DependencyRegistryPort {
  const responses = new Map<string, Promise<string | Failure>>();
  function read(url: string, maxBytes = RELEASE_BYTES): Promise<string | Failure> {
    const hit = responses.get(url);
    if (hit !== undefined) return hit;
    const next = allowance.tryRead("registry") ? transport(url, maxBytes) : Promise.resolve({
      code: "registry.budget_spent", reason: "The run's shared budget of " + allowance.limit + " remote reads was spent.",
    });
    responses.set(url, next);
    return next;
  }
  return {
    async lookup({ registry, name, locked }): Promise<PackageRegistryEvidence> {
      const facts: RegistryFact[] = [];
      const limitations: RegistryLimitation[] = [];
      function fact(label: string, value: string | number | null, url: string, field: string): void {
        if (value === null || (typeof value === "string" && (value.trim() === "" || value.length > 256))) {
          limitations.push({ field: label, reason: "The response did not supply a bounded value for this fact.", url });
        } else {
          facts.push({ label, value, url, field });
        }
      }
      function unavailable(label: string, url: string, evidence: string | Failure): void {
        if (typeof evidence === "string" || evidence.code !== "registry.budget_spent") allowance.recordFailure();
        limitations.push({ field: label,
          reason: typeof evidence === "string" ? "The registry response did not match the expected release fields." : evidence.reason,
          url,
          ...(typeof evidence !== "string" && evidence.code === "registry.budget_spent" ? { sharedAllowance: true } : {}),
        });
      }
      const escapedName = encodeURIComponent(name);
      const version = encodeURIComponent(locked.version);
      switch (registry) {
        case "npm": {
          const projectUrl = "https://registry.npmjs.org/" + escapedName;
          const url = projectUrl + "/" + version;
          const text = await read(url);
          const release = typeof text === "string" ? npmRelease(text, name, locked.version) : null;
          if (release === null) {
            unavailable("Exact npm release", url, text);
            break;
          }
          fact("Licence", release.licence, url, "license");
          fact("Declared install hooks", release.installHooks.join(", ") || "None declared", url, "scripts.preinstall, scripts.install, scripts.postinstall");
          fact("Listed maintainers", release.maintainers, url, "maintainers");
          const publishedHash = release.artifacts[0]?.digest;
          if (publishedHash !== undefined && locked.integrity !== undefined) {
            fact("Lock hash comparison", sriAgreement(locked.integrity, publishedHash), url, "dist.integrity");
          } else {
            limitations.push({ field: "Lock hash comparison", reason: "The lockfile and registry both need a published integrity value.", url });
          }
          const project = await read(projectUrl, NPM_PROJECT_BYTES);
          const published = typeof project === "string" ? npmPublication(project, locked.version) : null;
          if (published === null) unavailable("Published", projectUrl, project);
          else fact("Published", published, projectUrl, "time[" + locked.version + "]");
          break;
        }
        case "crates.io": {
          const projectUrl = "https://crates.io/api/v1/crates/" + escapedName;
          const url = projectUrl + "/" + version;
          const text = await read(url);
          const release = typeof text === "string" ? cargoRelease(text, locked.version) : null;
          if (release === null) {
            unavailable("Exact crates.io release", url, text);
            break;
          }
          fact("Published", release.published, url, "version.created_at");
          fact("Licence", release.licence, url, "version.license");
          if (release.checksum !== null && locked.integrity !== undefined) {
            fact("Lock hash comparison", release.checksum.toLowerCase() === locked.integrity.toLowerCase() ? "Matching hash" : "Different hash", url, "version.checksum");
          } else {
            limitations.push({ field: "Lock hash comparison", reason: "The lockfile and registry both need a SHA-256 value.", url });
          }
          limitations.push({ field: "Build scripts", reason: "This registry release response does not describe build scripts.", url });
          const ownersUrl = projectUrl + "/owners";
          const response = await read(ownersUrl);
          const owners = typeof response === "string" ? cargoOwners(response) : null;
          if (owners === null) unavailable("Current owners", ownersUrl, response);
          else {
            fact("Current user owners", owners.users, ownersUrl, "users[].kind=user");
            fact("Current team owners", owners.teams, ownersUrl, "users[].kind=team");
          }
          break;
        }
        case "PyPI": {
          const url = "https://pypi.org/pypi/" + escapedName + "/" + version + "/json";
          const text = await read(url);
          const release = typeof text === "string" ? pypiRelease(text, name, locked.version) : null;
          if (release === null) {
            unavailable("Exact PyPI release", url, text);
            break;
          }
          fact("Earliest returned upload", release.published, url, "urls[].upload_time_iso_8601");
          fact("Licence", release.licence, url, release.licenceField ?? "info.license_expression or info.license");
          fact("Current owners", release.owners, url, "ownership.roles[].role=Owner");
          fact("Current maintainers", release.maintainers, url, "ownership.roles[].role=Maintainer");
          limitations.push({ field: "Install or build behavior", reason: "This registry release response does not describe install or build behavior.", url });
          const locks = locked.artifacts ?? [];
          if (locks.length === 0) {
            limitations.push({ field: "Lock hash comparison", reason: "The lockfile did not supply artifact hashes.", url });
          } else {
            const hashes = new Map(release.artifacts.map(({ url: artifact, sha256 }) => [artifact, "sha256:" + sha256.toLowerCase()]));
            const matching = locks.filter((artifact) => hashes.get(artifact.url) === artifact.digest.toLowerCase()).length;
            const comparable = locks.filter((artifact) => hashes.has(artifact.url) && /^sha256:[a-f0-9]{64}$/i.test(artifact.digest)).length;
            fact("Lock hash comparison", matching + " matching, " + (comparable - matching) + " different, " + (locks.length - comparable) + " unavailable", url, "urls[].digests.sha256 at each locked artifact URL");
          }
          break;
        }
      }
      return { facts, limitations };
    },
  };
}
