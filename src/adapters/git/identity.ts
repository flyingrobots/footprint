import { runBounded } from "../../bounded.ts";
import type { GitIdentityPort, RemoteBranch } from "../../ports/git.ts";

const GIT_READ_TIMEOUT_MS = 20_000;
const LOCAL_PREFIX = "refs/heads/";
const TRACKING_PREFIX = "refs/remotes/";

/** Git's bounded ref and configuration reads for range identity. */
export function gitIdentity(cwd: string): GitIdentityPort {
  const run = (args: readonly string[], label: string) => runBounded(["git", ...args], cwd, GIT_READ_TIMEOUT_MS, label);

  return {
    async resolve(revision) {
      const result = await run(["rev-parse", "--verify", "--quiet", "--end-of-options", `${revision}^{commit}`], "resolve range commit");
      const commit = result.ok && result.code === 0 ? result.out.trim() : "";
      return /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(commit) ? commit : null;
    },
    async symbolicRef(revision) {
      const result = await run(["rev-parse", "--symbolic-full-name", "--verify", "--quiet", "--end-of-options", revision], "resolve range head ref");
      const ref = result.ok && result.code === 0 ? result.out.trim() : "";
      if (ref === "") return null;
      if (ref.startsWith(LOCAL_PREFIX)) return { kind: "local", ref, branch: ref.slice(LOCAL_PREFIX.length) };
      if (ref.startsWith(TRACKING_PREFIX)) return { kind: "tracking", ref };
      return { kind: "other", ref };
    },
    async branchTracking(branch) {
      const configured = await run(["config", "--get", `branch.${branch}.remote`], "read branch remote");
      if (!configured.ok || (configured.code !== 0 && configured.code !== 1)) return { kind: "unavailable" };
      if (configured.code === 1) return { kind: "unconfigured" };

      const upstream = await run(["config", "--null", "--get-all", `branch.${branch}.merge`], "read upstream branch");
      if (!upstream.ok || (upstream.code !== 0 && upstream.code !== 1)) return { kind: "unavailable" };
      const remote = configured.out.trim();
      if (upstream.code === 1) return { kind: "configured", remote };
      const upstreamBranch = /^refs\/heads\/([^\0\r\n]+)\0$/.exec(upstream.out)?.[1];
      return upstreamBranch === undefined ? { kind: "unavailable" } : { kind: "configured", remote, upstreamBranch };
    },
    async trackingBranch(ref) {
      const result = await run(["config", "--null", "--get-regexp", "^remote\\..*\\.fetch$"], "read remote fetch mappings");
      return result.ok && result.code === 0 ? fetchSource(result.out, ref) : null;
    },
    async remotes() {
      const result = await run(["remote", "-v"], "git remote -v");
      if (!result.ok || result.code !== 0) return [];
      return result.out.split("\n").flatMap((line) => {
        const match = /^(\S+)\t(\S+) \(fetch\)$/.exec(line);
        const name = match?.[1];
        const url = match?.[2];
        return name === undefined || url === undefined ? [] : [{ name, url }];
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
function fetchSource(config: string, destination: string): RemoteBranch | null {
  const byRemote = new Map<string, string[]>();
  for (const entry of config.split("\0")) {
    if (entry === "") continue;
    const match = /^remote\.(.+)\.fetch\n([^\r\n]+)$/.exec(entry);
    const remote = match?.[1];
    const spec = match?.[2];
    if (remote === undefined || spec === undefined) return null;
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
      if (source.includes("*") !== target.includes("*") || source.indexOf("*") !== source.lastIndexOf("*")) return null;
      const expanded = source.replace("*", () => capture);
      if (!exclusions.some((pattern) => refCapture(pattern, expanded) !== null)) sources.add(expanded);
    }
    for (const source of sources) candidates.push({ remote, source });
  }
  const match = candidates[0];
  if (candidates.length !== 1 || match === undefined || !match.source.startsWith(LOCAL_PREFIX)) return null;
  const branch = match.source.slice(LOCAL_PREFIX.length);
  return branch === "" ? null : { remote: match.remote, branch };
}
