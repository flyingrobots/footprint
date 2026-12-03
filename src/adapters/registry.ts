import { z } from "zod";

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

function pythonName(name: string): string {
  return name.toLowerCase().replace(/[-_.]+/g, "-");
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
