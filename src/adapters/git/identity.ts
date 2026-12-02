import { z } from "zod";
import { runBounded } from "../../bounded.ts";
import type { GitIdentityPort, TrackingBranch } from "../../ports/git.ts";

const GIT_READ_TIMEOUT_MS = 20_000;
const LOCAL_PREFIX = "refs/heads/";
const TRACKING_PREFIX = "refs/remotes/";

const Oid = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const FullRef = z.string().startsWith("refs/").refine((ref) =>
  !/[~^:?*\u0000-\u0020\u007f]/u.test(ref) && !ref.includes("[") && !ref.includes("\\") &&
  !ref.includes("..") && !ref.includes("@{") && !ref.endsWith(".") &&
  ref.split("/").every((part) => part !== "" && !part.startsWith(".") && !part.endsWith(".lock")));
const RemoteName = z.string().regex(/^\S+$/);
const FetchRemote = z.object({ name: RemoteName, url: z.string().regex(/^\S+$/) });
const FetchSetting = z.object({ remote: RemoteName, spec: z.string().regex(/^[^\u0000-\u0020\u007f]+$/u) });
const UpstreamSetting = z.tuple([FullRef, z.literal("")]);
const RemoteSetting = z.tuple([RemoteName, z.literal("")]);

/** Git's bounded ref and configuration reads for range identity. */
export function gitIdentity(cwd: string): GitIdentityPort {
  const run = (args: readonly string[], label: string) => runBounded(["git", ...args], cwd, GIT_READ_TIMEOUT_MS, label);

  return {
    async resolve(revision) {
      const result = await run(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], "resolve range commit");
      if (!result.ok || result.code !== 0) return null;
      const commit = Oid.safeParse(result.out.replace(/\n$/, ""));
      return commit.success ? commit.data : null;
    },
    async symbolicRef(revision) {
      const result = await run(["rev-parse", "--symbolic-full-name", "--verify", "--quiet", "--end-of-options", revision], "resolve range head ref");
      if (!result.ok || result.code !== 0) return null;
      const parsed = FullRef.safeParse(result.out.replace(/\n$/, ""));
      if (!parsed.success) return null;
      const ref = parsed.data;
      if (ref.startsWith(LOCAL_PREFIX)) return { kind: "local", ref, branch: ref.slice(LOCAL_PREFIX.length) };
      if (ref.startsWith(TRACKING_PREFIX)) return { kind: "tracking", ref };
      return { kind: "other", ref };
    },
    async branchTracking(branch) {
      const configured = await run(["config", "--null", "--get", `branch.${branch}.remote`], "read branch remote");
      if (!configured.ok || (configured.code !== 0 && configured.code !== 1)) return { kind: "unavailable" };
      if (configured.code === 1) return { kind: "unconfigured" };

      const remoteSetting = RemoteSetting.safeParse(configured.out.split("\0"));
      if (!remoteSetting.success) return { kind: "unavailable" };
      const [remote] = remoteSetting.data;
      const upstream = await run(["config", "--null", "--get-all", `branch.${branch}.merge`], "read upstream branch");
      if (!upstream.ok || (upstream.code !== 0 && upstream.code !== 1)) return { kind: "unavailable" };
      if (upstream.code === 1) return { kind: "configured", remote };
      const upstreamSetting = UpstreamSetting.safeParse(upstream.out.split("\0"));
      if (!upstreamSetting.success || !upstreamSetting.data[0].startsWith(LOCAL_PREFIX)) return { kind: "unavailable" };
      return { kind: "configured", remote, upstreamBranch: upstreamSetting.data[0].slice(LOCAL_PREFIX.length) };
    },
    async trackingBranch(ref) {
      const result = await run(["config", "--null", "--get-regexp", "^remote\\..*\\.fetch$"], "read remote fetch mappings");
      if (!result.ok || (result.code !== 0 && result.code !== 1)) return { kind: "unconfirmed" };
      return result.code === 1 ? { kind: "unmapped" } : fetchSource(result.out, ref);
    },
    async remotes() {
      const result = await run(["remote", "-v"], "git remote -v");
      if (!result.ok || result.code !== 0) return [];
      return result.out.split("\n").flatMap((line) => {
        const match = /^(\S+)\t(\S+) \(fetch\)$/.exec(line);
        const remote = FetchRemote.safeParse({ name: match?.[1], url: match?.[2] });
        return remote.success ? [remote.data] : [];
      });
    },
  };
}

/** The wildcard capture, an empty string for an exact match, or null if there is no match. */
function refCapture(pattern: string, ref: string): string | null {
  const star = pattern.indexOf("*");
  if (star === -1) return pattern === ref ? "" : null;
  if (pattern.indexOf("*", star + 1) !== -1) return null;
  const prefix = pattern.slice(0, star);
  const suffix = pattern.slice(star + 1);
  if (!ref.startsWith(prefix) || !ref.endsWith(suffix) || ref.length < prefix.length + suffix.length) return null;
  return ref.slice(prefix.length, ref.length - suffix.length);
}

/** Exact fetch destinations can omit their namespace. Wildcard destinations are literal patterns. */
function fetchDestination(target: string): string {
  if (target.startsWith("refs/") || target.includes("*")) return target;
  if (/^(?:heads|tags|remotes)\//.test(target)) return `refs/${target}`;
  return `${LOCAL_PREFIX}${target}`;
}

/** Reverse a configured destination. A fetch mapping from a tag or object id cannot identify a PR. */
function fetchSource(config: string, destination: string): TrackingBranch {
  const byRemote = new Map<string, string[]>();
  for (const entry of config.split("\0")) {
    if (entry === "") continue;
    const match = /^remote\.(.+)\.fetch\n([^\r\n]+)$/.exec(entry);
    const parsed = FetchSetting.safeParse({ remote: match?.[1], spec: match?.[2] });
    if (!parsed.success) return { kind: "unconfirmed" };
    const { remote, spec } = parsed.data;
    const specs = byRemote.get(remote) ?? [];
    specs.push(spec);
    byRemote.set(remote, specs);
  }

  const candidates: { remote: string; source: string }[] = [];
  for (const [remote, specs] of byRemote) {
    const exclusions = specs.filter((spec) => spec.startsWith("^")).map((spec) => spec.slice(1));
    const sources = new Set<string>();
    for (const spec of specs) {
      if (spec.startsWith("^")) continue;
      const mapping = /^\+?([^:]*):([^:]+)$/.exec(spec);
      const source = mapping?.[1];
      const target = mapping?.[2];
      if (source === undefined || target === undefined) continue;
      const capture = refCapture(fetchDestination(target), destination);
      if (capture === null) continue;
      if (source.includes("*") !== target.includes("*") || source.indexOf("*") !== source.lastIndexOf("*")) return { kind: "unconfirmed" };
      const expanded = source.replace("*", () => capture);
      if (!exclusions.some((pattern) => refCapture(pattern, expanded) !== null)) sources.add(expanded);
    }
    for (const source of sources) candidates.push({ remote, source });
  }
  const match = candidates[0];
  if (match === undefined) return { kind: "unmapped" };
  const source = FullRef.safeParse(match.source);
  if (candidates.length !== 1 || !source.success || !source.data.startsWith(LOCAL_PREFIX)) return { kind: "unconfirmed" };
  return { kind: "mapped", remote: match.remote, branch: source.data.slice(LOCAL_PREFIX.length) };
}
