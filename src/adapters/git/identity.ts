import { runBounded } from "../../bounded.ts";
import type { GitIdentityPort } from "../../ports/git.ts";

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
      if (ref.startsWith(TRACKING_PREFIX)) return { kind: "tracking", ref, tracking: ref.slice(TRACKING_PREFIX.length) };
      return { kind: "other", ref };
    },
    async branchTracking(branch) {
      const configured = await run(["config", "--get", `branch.${branch}.remote`], "read branch remote");
      if (!configured.ok || (configured.code !== 0 && configured.code !== 1)) return { kind: "unavailable" };
      if (configured.code === 1) return { kind: "unconfigured" };

      const upstream = await run(["config", "--get-all", `branch.${branch}.merge`], "read upstream branch");
      const upstreamBranch = upstream.ok && upstream.code === 0 ? /^refs\/heads\/([^\r\n]+)$/.exec(upstream.out.trim())?.[1] : undefined;
      return { kind: "configured", remote: configured.out.trim(), upstreamBranch };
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
