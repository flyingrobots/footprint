import { isAbsolute, resolve } from "node:path";
import { stripGitRepositoryLocation } from "../../git-environment.ts";
import { mergeUnavailable, notRun, type MergeResult, type Side } from "../../merge.ts";
import type { FetchPort } from "../../ports/fetch.ts";
import { spawnGit } from "../git/command.ts";

/**
 * Variables that tell git which repository, objects or history to use. git sets GIT_DIR itself in
 * hooks, `!` aliases and linked worktrees, and a fetch that inherited it would write into the clone
 * (review of #98). The fetch keeps everything else of the user's environment, credentials included.
 */
export function unlocated(env: Record<string, string | undefined>): Record<string, string | undefined> {
  // GIT_NO_LAZY_FETCH: a read in a partial clone must not fetch the object it lacks into the clone.
  return { ...stripGitRepositoryLocation(env), GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1" };
}

/**
 * The clone's own http.*, credential.* and url.* settings, for a fetch that runs in the scratch
 * repository, where the clone's config does not apply. actions/checkout keeps its token there as
 * http.<url>.extraheader, so they travel as GIT_CONFIG_COUNT/KEY/VALUE environment variables,
 * never as `-c` arguments a `ps` would show (review of #98, round 3). They are numbered after any
 * the caller's environment already sets. Includes are followed. Nothing else of the config is
 * carried.
 */
export function fetchConfigEnv(repo: string, env: Record<string, string | undefined>, git = "git"): Record<string, string> {
  const r = Bun.spawnSync([git, "config", "--local", "--includes", "--null", "--get-regexp", "^(http|credential|url)\\."], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
  const pairs = r.exitCode !== 0 ? [] : r.stdout.toString().split("\0").filter((e) => e !== "").flatMap((entry) => {
    const nl = entry.indexOf("\n");
    return nl < 0 ? [] : [[entry.slice(0, nl), entry.slice(nl + 1)] as const];
  });
  return withConfig(env, pairs);
}

/** `pairs` appended to the caller's GIT_CONFIG_COUNT/KEY/VALUE, as the variables to add. */
function withConfig(env: Record<string, string | undefined>, pairs: readonly (readonly [string, string])[]): Record<string, string> {
  const start = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10) || 0;
  const out: Record<string, string> = { GIT_CONFIG_COUNT: String(start + pairs.length) };
  pairs.forEach(([k, v], i) => { out[`GIT_CONFIG_KEY_${start + i}`] = k; out[`GIT_CONFIG_VALUE_${start + i}`] = v; });
  return out;
}

/** A URL, and any text quoting one, with the user:password of every URL replaced by ***. */
export function redactUrl(text: string): string {
  return text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
}

/** A local path URL, relative to the clone, made absolute so it reads the same from the scratch repository. */
function absoluteUrl(url: string, top: string): string {
  const local = !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^[^/]*:/.test(url);
  return local && !isAbsolute(url) ? resolve(top, url) : url;
}

interface Options {
  readonly repo: string;
  readonly scratchDir: string;
  readonly top: string;
  readonly git: string;
  readonly userEnv: Record<string, string | undefined>;
  readonly iso: Record<string, string | undefined>;
  readonly fetch: boolean;
  readonly fetchFrom: string | undefined;
  readonly fetchBudget: number;
  readonly fetchTimeoutMs: number;
  readonly ready: () => Promise<MergeResult | null>;
  readonly isSimulated: (commit: string) => boolean;
}

export function gitHeadFetch({ repo, scratchDir, top, git, userEnv, iso, fetch, fetchFrom, fetchBudget, fetchTimeoutMs, ready, isSimulated }: Options): FetchPort {
  let fetched = 0;
  let attempted = 0;
  let fetchDown: string | null = null;
  const ensured = new Map<string, Promise<MergeResult | null>>();
  const short = (commit: string) => commit.slice(0, 12);
  const inScratch = (args: readonly string[], timeoutMs: number, env = iso) => spawnGit([git, ...args], scratchDir, timeoutMs, env);
  const scratchRef = (pr: number) => `refs/footprint/pull/${pr}`;
  /**
   * Whether a commit can be merged: in the clone, or a pull request head whose fetch finished (its
   * ref names it). Objects alone are not enough: a fetch that failed can leave a commit without its
   * history in the scratch repository.
   */
  // true, false, or a MergeResult when git itself failed and footprint cannot tell (review of
  // #98, round 3): a git that could not start or was killed is never "absent".
  const present = async (side: Side): Promise<boolean | MergeResult> => {
    const inClone = await spawnGit([git, "cat-file", "-e", `${side.commit}^{commit}`], repo, fetchTimeoutMs, userEnv);
    if (inClone.code === 0) return true;
    if (inClone.code === "failed" || inClone.code === "timeout") return notRun(`git cat-file could not tell whether ${short(side.commit)} is in the clone: ${inClone.code === "timeout" ? `no answer within ${fetchTimeoutMs} ms` : inClone.err}`);
    if (side.pr === undefined) return false;
    const ref = await inScratch(["rev-parse", "--verify", "--quiet", scratchRef(side.pr)], fetchTimeoutMs);
    if (ref.code === "failed" || ref.code === "timeout") return notRun(`git rev-parse could not read ${scratchRef(side.pr)}: ${ref.code === "timeout" ? `no answer within ${fetchTimeoutMs} ms` : ref.err}`);
    return ref.out.trim() === side.commit;
  };

  const ensureOnce = async (side: Side): Promise<MergeResult | null> => {
    const broken = await ready();
    if (broken !== null) return broken;
    if (isSimulated(side.commit)) return null;
    const here = await present(side);
    if (here === true) return null;
    if (here !== false) return here;
    if (side.pr === undefined) return mergeUnavailable("git.head_missing", `the commit ${short(side.commit)} is not in the local repository`);
    const named = redactUrl(fetchFrom ?? "origin");
    const fetchCmd = `git fetch ${named} pull/${side.pr}/head`;
    if (!fetch) return mergeUnavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and --no-fetch was given; ${fetchCmd} makes it available`);
    if (fetchDown !== null) return mergeUnavailable("git.fetch_failed", `${fetchCmd} not attempted: an earlier fetch this run failed (${fetchDown})`);
    if (attempted >= fetchBudget) return mergeUnavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and this run's ${fetchBudget} fetches are spent; ${fetchCmd} makes it available`);
    attempted += 1;
    // The URL as the clone resolves it (insteadOf included), a relative path made absolute. The
    // fetch keeps the user's configuration and the clone's http, credential and url settings: a
    // credential may be needed, and a fetch cannot change a merge.
    const resolved = fetchFrom ?? (await spawnGit([git, "ls-remote", "--get-url", "origin"], repo, fetchTimeoutMs, userEnv)).out.trim();
    if (resolved === "" || (fetchFrom === undefined && resolved === "origin")) return mergeUnavailable("git.fetch_failed", `the clone has no origin remote to fetch #${side.pr} from`);
    const url = absoluteUrl(resolved, top);
    const ref = scratchRef(side.pr);
    // No hook of the user's runs in the scratch repository (a global core.hooksPath).
    const fetchEnv = { ...userEnv, ...fetchConfigEnv(repo, userEnv, git) };
    Object.assign(fetchEnv, withConfig(fetchEnv, [["core.hooksPath", "/dev/null"]]));
    const r = await inScratch(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", url, `+refs/pull/${side.pr}/head:${ref}`], fetchTimeoutMs, fetchEnv);
    if (r.code === "timeout") {
      fetchDown = `${fetchCmd} did not answer within ${fetchTimeoutMs} ms`;
      return mergeUnavailable("git.timeout", `${fetchCmd} did not answer within ${fetchTimeoutMs} ms and was stopped`);
    }
    if (r.code !== 0) {
      const why = redactUrl(r.err.trim().split("\n")[0] || "(no message)");
      if (/unable to access|could not resolve|could not read from remote|connection|timed out|authentication|permission denied/i.test(r.err)) fetchDown = `${fetchCmd}: ${why}`;
      return mergeUnavailable("git.fetch_failed", `${fetchCmd} failed: ${why}`);
    }
    const landed = await present(side);
    if (landed === true) {
      fetched += 1;
      return null;
    }
    if (landed !== false) return landed;
    const now = (await inScratch(["rev-parse", "--verify", "--quiet", ref], fetchTimeoutMs)).out.trim();
    await inScratch(["update-ref", "-d", ref], fetchTimeoutMs);
    return mergeUnavailable("git.head_moved", `refs/pull/${side.pr}/head at ${named} is ${short(now) || "unknown"}, not the ${short(side.commit)} gh listed; it is not merged at a head the rest of this run did not see`);
  };

  const ensure = (side: Side): Promise<MergeResult | null> => {
    const key = `${side.commit}\0${side.pr ?? ""}`;
    let p = ensured.get(key);
    if (p === undefined) ensured.set(key, (p = ensureOnce(side)));
    return p;
  };

  return { ensure, analysis: () => ({ fetch, fetched, fetchBudget, fetchTimeoutMs }) };
}
