// Whether two commits merge cleanly, from `git merge-tree --write-tree` (flyingrobots/footprint#80).
//
// The symbol level says which top-level symbols two pull requests touch in a shared file; it cannot
// say whether git would conflict, and on two real repositories it left 173 of 175 shared-file
// edges undetermined (flyingrobots/footprint#79). merge-tree performs the three-way merge without a
// checkout or the index and names the conflicted paths, in about 8 ms a pair. Its answer is textual
// evidence: a clean merge is not proof that the two changes work together.
//
// Where it runs is docs/adr/0001-merges-run-in-a-footprint-owned-scratch-repository.md. In the
// user's clone the answer depends on the user: merge-tree reads the checked-out .gitattributes,
// .git/info/attributes and every configuration file. So it runs in a bare scratch repository under
// footprint's cache directory, one per clone, whose objects/info/alternates borrows the clone's
// objects, with no user configuration and the repository's committed attributes read from the
// merge base (--attr-source). A head the clone lacks is fetched into the scratch repository, never
// the clone; `--no-fetch` turns that off and the edge is `unavailable` with the command to run.
// Refs of pull requests no longer open are pruned there. Every call is bounded: a budget of merges
// and of fetches per run, and a timeout on each.

import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { runBounded } from "./bounded.ts";
import { stripGitRepositoryLocation } from "./git-environment.ts";

import type { MergeAnalysis, MergeResult, MergeUnavailableCode, Side } from "./merge.ts";
export type { MergeAnalysis, MergeResult, MergeUnavailableCode, Side } from "./merge.ts";

type MergeFailure = Exclude<MergeResult, { readonly result: "clean" }>;
type MergeTreeResult = MergeFailure | { readonly result: "clean"; readonly tree: string };

export interface MergeOptions {
  readonly repo: string;
  /** Fetch a missing pull request head read-only; false is `--no-fetch`. */
  readonly fetch: boolean;
  /** The git to run; tests pass a stand-in. */
  readonly git?: string;
  readonly mergeBudget?: number;
  readonly mergeTimeoutMs?: number;
  readonly fetchBudget?: number;
  readonly fetchTimeoutMs?: number;
  /** Where the scratch repositories live; default `$XDG_CACHE_HOME/footprint`, else `~/.cache/footprint`. */
  readonly cacheDir?: string;
  /** The environment git starts from; tests pass one. Merges strip every GIT_* variable from it. */
  readonly env?: Record<string, string | undefined>;
  /**
   * Where pull request heads are fetched from: the repository gh lists them from, as a URL the
   * clone can reach (fetchSourceFor). Absent, origin.
   */
  readonly fetchFrom?: string;
}

export interface MergeRunner {
  /** Make a pull request's head commit local, fetching it if allowed; null when it is local. */
  ensure(side: Side): Promise<MergeResult | null>;
  merge(a: Side, b: Side): Promise<MergeResult>;
  mergeMany(pairs: readonly { readonly a: Side; readonly b: Side }[]): Promise<readonly MergeResult[]>;
  integrate(a: Side, b: Side): Promise<Side | MergeFailure>;
  revert(current: Side, integrated: Side, target: Side): Promise<MergeTreeResult>;
  analysis(): MergeAnalysis;
  /** Delete the scratch repository's refs of pull requests not in `open`. */
  prune(open: readonly number[]): Promise<{ readonly pruned: readonly number[] }>;
  /** The scratch repository this runner fetches and merges in ("" when the clone could not be read). */
  readonly scratchDir: string;
}

export function notRun(reason = "the merge was not attempted"): MergeResult {
  return { result: "unavailable", code: "merge.not_run", reason };
}

/** Defaults: generous for a real repository (the spike's keep had 46 pairs), bounded for a large one. */
export const MERGE_BUDGET = 300;
export const MERGE_TIMEOUT_MS = 10_000;
export const FETCH_BUDGET = 100;
export const FETCH_TIMEOUT_MS = 30_000;

/**
 * The environment a merge runs in: no GIT_* variable from the caller (GIT_DIR, GIT_CONFIG_PARAMETERS
 * and the rest), no global or system configuration, no system attributes. core.attributesFile is
 * pinned too, since unset it defaults to $XDG_CONFIG_HOME/git/attributes.
 */
function isolated(env: Record<string, string | undefined>): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(env)) if (!k.startsWith("GIT_")) out[k] = v;
  return { ...out, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1", GIT_ATTR_NOSYSTEM: "1", GIT_TERMINAL_PROMPT: "0" };
}
const PINNED = ["-c", "core.attributesFile=/dev/null"];

/**
 * Variables that tell git which repository, objects or history to use. git sets GIT_DIR itself in
 * hooks, `!` aliases and linked worktrees, and a fetch that inherited it would write into the clone
 * (review of #98). The fetch keeps everything else of the user's environment, credentials included.
 */
function unlocated(env: Record<string, string | undefined>): Record<string, string | undefined> {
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

/**
 * Where to fetch a pull request head from: the clone's remote whose URL names `nameWithOwner`, the
 * repository gh lists pull requests from, so the clone's own transport and credentials apply; else
 * that repository's own URL. Matching is case-insensitive, on the last two path segments.
 */
export function fetchSourceFor(remotes: readonly { readonly name: string; readonly url: string }[], nameWithOwner: string, url: string): string {
  const want = nameWithOwner.toLowerCase();
  const names = (u: string) => u.replace(/\/+$/, "").replace(/\.git$/i, "").split(/[/:]/).slice(-2).join("/").toLowerCase();
  // The host too, when both name one: a same-named mirror elsewhere is a different repository.
  const host = (u: string) => (/^[a-z][a-z0-9+.-]*:\/\/(?:[^@/]*@)?([^/:]+)/i.exec(u) ?? /^(?:[^@/]*@)?([^/:]+):/.exec(u))?.[1]?.toLowerCase();
  const wantHost = host(url);
  return remotes.find((r) => names(r.url) === want && (wantHost === undefined || host(r.url) === undefined || host(r.url) === wantHost))?.url ?? url;
}

/** A URL, and any text quoting one, with the user:password of every URL replaced by ***. */
export function redactUrl(text: string): string {
  return text.replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, "$1***@");
}

/**
 * Whether the clone is a partial clone: extensions.partialClone set, or a remote whose promisor
 * setting is any true spelling git accepts (yes, on, 1, true, in any case).
 */
export function isPartialClone(repo: string, env: Record<string, string | undefined>, git = "git"): boolean {
  const run = (...args: string[]) => {
    const r = Bun.spawnSync([git, ...args], { cwd: repo, env, stdout: "pipe", stderr: "pipe" });
    return r.exitCode === 0 ? r.stdout.toString() : "";
  };
  if (run("config", "--get", "extensions.partialClone").trim() !== "") return true;
  return run("config", "--type=bool", "--get-regexp", "^remote\\..*\\.promisor$").split("\n").some((l) => l.trim().endsWith(" true"));
}

/**
 * The merge side for a pull request gh listed, or why there is none: no head commit, or a head that
 * changed between gh's two listings, whose first commit may not be what the pull request now is.
 */
export function pullSide(p: { readonly number: number; readonly headCommit?: string; readonly headMoved?: boolean }): Side | MergeFailure {
  if (p.headCommit === undefined) return unavailable("git.head_missing", `gh did not report the head commit of #${p.number}`);
  if (p.headMoved === true) return unavailable("git.head_moved", `the head commit of #${p.number} changed, or could not be read again, while gh listed the pull requests, so it is not merged at a head the listing may not describe`);
  return { commit: p.headCommit, pr: p.number };
}

/** A local path URL, relative to the clone, made absolute so it reads the same from the scratch repository. */
function absoluteUrl(url: string, top: string): string {
  const local = !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^[^/]*:/.test(url);
  return local && !isAbsolute(url) ? resolve(top, url) : url;
}

/** The file footprint writes into a scratch repository it made, naming the clone it serves. */
export const SCRATCH_MARKER = "footprint-scratch";

/**
 * Whether `dir` is a scratch repository footprint made for this clone, and so one it may write to
 * or delete: a real directory (not a symlink) named by a 16-hex-digit key, directly inside
 * `<root>/scratch/`, holding the marker that names `commonDir`. Anything else is left alone.
 * Never throws.
 */
export function ownedScratch(dir: string, root: string, commonDir: string): boolean {
  try {
    if (!/^[0-9a-f]{16}$/.test(basename(dir))) return false;
    if (!lstatSync(dir).isDirectory()) return false;
    if (realpathSync(dirname(dir)) !== realpathSync(join(root, "scratch"))) return false;
    const marker = join(dir, SCRATCH_MARKER);
    if (!lstatSync(marker).isFile()) return false;
    return readFileSync(marker, "utf8").trim() === commonDir;
  } catch {
    return false;
  }
}

export function defaultCacheDir(env: Record<string, string | undefined> = process.env): string {
  // The XDG spec: a relative value is invalid and ignored.
  const xdg = env.XDG_CACHE_HOME;
  return join(xdg !== undefined && isAbsolute(xdg) ? xdg : join(homedir(), ".cache"), "footprint");
}

interface Ran {
  /** The exit code; "timeout" past the deadline; "failed" when git could not start or died of a signal, with `err` saying which. */
  readonly code: number | "timeout" | "failed";
  readonly out: string;
  readonly err: string;
}

/** One git call under one deadline on the process, both pipes and its process group (flyingrobots/footprint#100). */
async function spawn(cmd: readonly string[], cwd: string, timeoutMs: number, env?: Record<string, string | undefined>): Promise<Ran> {
  const r = await runBounded(cmd, cwd, timeoutMs, cmd.slice(0, 2).join(" "), env);
  if (r.ok) return { code: r.code, out: r.out, err: r.err };
  return { code: r.kind === "timeout" ? "timeout" : "failed", out: "", err: r.reason };
}

const unavailable = (code: MergeUnavailableCode, reason: string): Extract<MergeResult, { result: "unavailable" }> =>
  ({ result: "unavailable", code, reason });
const short = (commit: string) => commit.slice(0, 12);

export function mergeRunner(opts: MergeOptions): MergeRunner {
  const git = opts.git ?? "git";
  const env = opts.env ?? process.env;
  const iso = isolated(env);
  const userEnv = unlocated(env);
  const mergeBudget = opts.mergeBudget ?? MERGE_BUDGET;
  const mergeTimeoutMs = opts.mergeTimeoutMs ?? MERGE_TIMEOUT_MS;
  const fetchBudget = opts.fetchBudget ?? FETCH_BUDGET;
  const fetchTimeoutMs = opts.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
  let mergesRun = 0;
  /** Fetches that finished; `attempted` is what the budget counts. */
  let fetched = 0;
  let attempted = 0;
  let unsupported: MergeFailure | null = null;
  /** Set by a fetch that timed out or could not reach the remote: the rest are not attempted. */
  let fetchDown: string | null = null;
  const merges = new Map<string, Promise<MergeResult>>();
  const ensured = new Map<string, Promise<MergeResult | null>>();

  // The clone, asked once: its object store (the scratch repository's key), its object format, and
  // whether it is shallow. The caller's environment finds it, GIT_DIR included.
  const ask = (...args: string[]) => {
    const r = Bun.spawnSync([git, ...args], { cwd: opts.repo, env, stdout: "pipe", stderr: "pipe" });
    return r.exitCode === 0 ? r.stdout.toString().trim() : "";
  };
  const commonDir = ask("rev-parse", "--path-format=absolute", "--git-common-dir");
  const objectFormat = ask("rev-parse", "--show-object-format") || "sha1";
  const shallow = ask("rev-parse", "--is-shallow-repository") === "true";
  // A partial clone: a promisor remote, or the older extensions.partialClone.
  const partial = commonDir !== "" && isPartialClone(opts.repo, env, git);
  const top = ask("rev-parse", "--show-toplevel") || commonDir;
  const cacheRoot = opts.cacheDir ?? defaultCacheDir(env);
  const scratchRoot = join(cacheRoot, "scratch");
  const scratchDir = commonDir === "" ? "" : join(scratchRoot, createHash("sha256").update(commonDir).digest("hex").slice(0, 16));
  const owned = () => ownedScratch(scratchDir, cacheRoot, commonDir);
  let ready: Promise<MergeResult | null> | null = null;
  const prepare = (): Promise<MergeResult | null> => (ready ??= (async () => {
    if (scratchDir === "") return unavailable("merge.scratch_failed", `${opts.repo} is not a git repository footprint could read`);
    // A shallow clone lacks the history a merge base needs; a fetch into a scratch repository that
    // is not shallow would leave half a history behind (review of #98).
    // A partial clone lacks blobs a merge reads, and the scratch repository cannot fetch them on
    // demand; a read in the clone would fetch them into it (review of #98, round 2).
    if (partial) return unavailable("git.partial_clone", "the clone is a partial clone (a promisor remote), so blobs a merge reads may be missing, and reading them would fetch them into the clone; a fresh full clone, made without --filter, makes them available");
    if (shallow) return unavailable("git.shallow_clone", "the clone is shallow, so the history a merge needs is not there; git fetch --unshallow makes it available (in actions/checkout, fetch-depth: 0)");
    try {
      mkdirSync(scratchRoot, { recursive: true });
      sweep();
      if (!existsSync(scratchDir)) {
        // Made aside and renamed into place, marker and all, so a racing run sees either nothing or
        // a finished scratch repository, never one without its marker.
        const aside = join(scratchRoot, `.new-${basename(scratchDir)}-${process.pid}-${Math.random().toString(16).slice(2)}`);
        mkdirSync(aside);
        const init = await spawn([git, "init", "--quiet", "--bare", `--object-format=${objectFormat}`, aside], aside, fetchTimeoutMs, iso);
        if (init.code !== 0) {
          rmSync(aside, { recursive: true, force: true });
          return unavailable("merge.scratch_failed", `git init --bare ${aside} failed: ${init.err.trim().split("\n")[0] || "(no message)"}`);
        }
        writeFileSync(join(aside, SCRATCH_MARKER), `${commonDir}\n`, { flag: "wx" });
        try { renameSync(aside, scratchDir); } catch { rmSync(aside, { recursive: true, force: true }); }
      }
      // Never write into, or later delete, a directory footprint cannot show it made for this clone.
      if (!owned()) return unavailable("merge.scratch_failed", `${scratchDir} exists, but it is not a scratch repository footprint made for this clone (no ${SCRATCH_MARKER} marker naming ${commonDir}); footprint will not write to or delete it. Move it aside to let footprint make its own`);
      // Repaired when damaged or missing, and only then, by a rename, so a concurrent run never
      // reads a half-written file (review of #98, round 3).
      const info = join(scratchDir, "objects", "info");
      const want = `${join(commonDir, "objects")}\n`;
      mkdirSync(info, { recursive: true });
      let have = "";
      try { have = readFileSync(join(info, "alternates"), "utf8"); } catch { /* missing: written below */ }
      if (have !== want) {
        const next = join(info, `alternates.${process.pid}.${Math.random().toString(16).slice(2)}`);
        writeFileSync(next, want);
        renameSync(next, join(info, "alternates"));
      }
      return null;
    } catch (e) {
      return unavailable("merge.scratch_failed", `the scratch repository ${scratchDir} could not be prepared: ${e instanceof Error ? e.message : String(e)}`);
    }
  })());

  /**
   * Remove footprint's scratch repositories whose clone is gone, only ones footprint can show it
   * made, and half-made `.new-*` directories older than an hour (a run that died while making one).
   */
  const sweep = () => {
    for (const name of readdirSync(scratchRoot)) {
      const dir = join(scratchRoot, name);
      if (/^\.new-[0-9a-f]{16}-\d+-[0-9a-f]+$/.test(name)) {
        try {
          const s = lstatSync(dir);
          if (s.isDirectory() && Date.now() - s.mtimeMs > 60 * 60 * 1000) rmSync(dir, { recursive: true });
        } catch { /* the next run tries again */ }
        continue;
      }
      if (dir === scratchDir || !/^[0-9a-f]{16}$/.test(name)) continue;
      let served = "";
      try { served = readFileSync(join(dir, SCRATCH_MARKER), "utf8").trim(); } catch { continue; }
      if (served !== "" && !existsSync(served) && ownedScratch(dir, cacheRoot, served)) {
        try { rmSync(dir, { recursive: true }); } catch { /* the next run tries again */ }
      }
    }
  };

  /** Set when the scratch repository is removed during this run: later calls say so, not "git could not start". */
  let gone: MergeFailure | null = null;
  const simulated = new Set<string>();
  const inScratch = (args: readonly string[], timeoutMs: number, withEnv = iso) => spawn([git, ...args], scratchDir, timeoutMs, withEnv);
  const stillThere = (): MergeFailure | null => {
    if (gone !== null) return gone;
    if (existsSync(scratchDir)) return null;
    gone = unavailable("merge.scratch_failed", `the scratch repository ${scratchDir} was removed during this run, by this run after a missing object or by another; the next run makes it again`);
    return gone;
  };
  const scratchRef = (pr: number) => `refs/footprint/pull/${pr}`;
  /**
   * Whether a commit can be merged: in the clone, or a pull request head whose fetch finished (its
   * ref names it). Objects alone are not enough: a fetch that failed can leave a commit without its
   * history in the scratch repository.
   */
  // true, false, or a MergeResult when git itself failed and footprint cannot tell (review of
  // #98, round 3): a git that could not start or was killed is never "absent".
  const present = async (side: Side): Promise<boolean | MergeResult> => {
    const inClone = await spawn([git, "cat-file", "-e", `${side.commit}^{commit}`], opts.repo, fetchTimeoutMs, userEnv);
    if (inClone.code === 0) return true;
    if (inClone.code === "failed" || inClone.code === "timeout") return notRun(`git cat-file could not tell whether ${short(side.commit)} is in the clone: ${inClone.code === "timeout" ? `no answer within ${fetchTimeoutMs} ms` : inClone.err}`);
    if (side.pr === undefined) return false;
    const ref = await inScratch(["rev-parse", "--verify", "--quiet", scratchRef(side.pr)], fetchTimeoutMs);
    if (ref.code === "failed" || ref.code === "timeout") return notRun(`git rev-parse could not read ${scratchRef(side.pr)}: ${ref.code === "timeout" ? `no answer within ${fetchTimeoutMs} ms` : ref.err}`);
    return ref.out.trim() === side.commit;
  };

  const ensureOnce = async (side: Side): Promise<MergeResult | null> => {
    const broken = (await prepare()) ?? stillThere();
    if (broken !== null) return broken;
    if (simulated.has(side.commit)) return null;
    const here = await present(side);
    if (here === true) return null;
    if (here !== false) return here;
    if (side.pr === undefined) return unavailable("git.head_missing", `the commit ${short(side.commit)} is not in the local repository`);
    const named = redactUrl(opts.fetchFrom ?? "origin");
    const fetchCmd = `git fetch ${named} pull/${side.pr}/head`;
    if (!opts.fetch) return unavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and --no-fetch was given; ${fetchCmd} makes it available`);
    if (fetchDown !== null) return unavailable("git.fetch_failed", `${fetchCmd} not attempted: an earlier fetch this run failed (${fetchDown})`);
    if (attempted >= fetchBudget) return unavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and this run's ${fetchBudget} fetches are spent; ${fetchCmd} makes it available`);
    attempted += 1;
    // The URL as the clone resolves it (insteadOf included), a relative path made absolute. The
    // fetch keeps the user's configuration and the clone's http, credential and url settings: a
    // credential may be needed, and a fetch cannot change a merge.
    const resolved = opts.fetchFrom ?? (await spawn([git, "ls-remote", "--get-url", "origin"], opts.repo, fetchTimeoutMs, userEnv)).out.trim();
    if (resolved === "" || (opts.fetchFrom === undefined && resolved === "origin")) return unavailable("git.fetch_failed", `the clone has no origin remote to fetch #${side.pr} from`);
    const url = absoluteUrl(resolved, top);
    const ref = scratchRef(side.pr);
    // No hook of the user's runs in the scratch repository (a global core.hooksPath).
    const fetchEnv = { ...userEnv, ...fetchConfigEnv(opts.repo, userEnv, git) };
    Object.assign(fetchEnv, withConfig(fetchEnv, [["core.hooksPath", "/dev/null"]]));
    const r = await inScratch(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", url, `+refs/pull/${side.pr}/head:${ref}`], fetchTimeoutMs, fetchEnv);
    if (r.code === "timeout") {
      fetchDown = `${fetchCmd} did not answer within ${fetchTimeoutMs} ms`;
      return unavailable("git.timeout", `${fetchCmd} did not answer within ${fetchTimeoutMs} ms and was stopped`);
    }
    if (r.code !== 0) {
      const why = redactUrl(r.err.trim().split("\n")[0] || "(no message)");
      if (/unable to access|could not resolve|could not read from remote|connection|timed out|authentication|permission denied/i.test(r.err)) fetchDown = `${fetchCmd}: ${why}`;
      return unavailable("git.fetch_failed", `${fetchCmd} failed: ${why}`);
    }
    const landed = await present(side);
    if (landed === true) {
      fetched += 1;
      return null;
    }
    if (landed !== false) return landed;
    const now = (await inScratch(["rev-parse", "--verify", "--quiet", ref], fetchTimeoutMs)).out.trim();
    await inScratch(["update-ref", "-d", ref], fetchTimeoutMs);
    return unavailable("git.head_moved", `refs/pull/${side.pr}/head at ${named} is ${short(now) || "unknown"}, not the ${short(side.commit)} gh listed; it is not merged at a head the rest of this run did not see`);
  };

  const ensure = (side: Side): Promise<MergeResult | null> => {
    const key = `${side.commit}\0${side.pr ?? ""}`;
    let p = ensured.get(key);
    if (p === undefined) ensured.set(key, (p = ensureOnce(side)));
    return p;
  };

  /**
   * An object the scratch repository borrowed is gone from the clone (history rewritten and
   * collected): remove the scratch repository, only if footprint can show it made it, so the next
   * run rebuilds it.
   */
  const MISSING = /missing|bad object|unable to read|could not read/i;
  const dropScratch = (what: string, message: string): MergeFailure => {
    let removed = false;
    if (owned()) {
      try { rmSync(scratchDir, { recursive: true }); removed = true; } catch { /* reported below */ }
    }
    if (removed) gone = unavailable("merge.scratch_failed", `the scratch repository was removed earlier in this run after a missing object (${message}); the next run makes it again`);
    return unavailable("git.merge_tree_failed", `${what}: ${message}; ${removed ? "the scratch repository was removed and is rebuilt on the next run" : `the scratch repository ${scratchDir} was not removed; remove it by hand to rebuild it`}`);
  };

  const mergeOnce = async (a: Side, b: Side, explicitBase?: Side): Promise<MergeTreeResult> => {
    for (const side of explicitBase === undefined ? [a, b] : [a, b, explicitBase]) {
      const missing = await ensure(side);
      if (missing !== null && missing.result !== "clean") return missing;
    }
    if (unsupported !== null) return unsupported;
    const missingScratch = stillThere();
    if (missingScratch !== null) return missingScratch;
    if (mergesRun >= mergeBudget) return unavailable("merge.budget_spent", `this run's ${mergeBudget} merges are spent`);
    const pair = `${short(a.commit)} ${short(b.commit)}`;
    // The repository's committed attributes, read from the merge base: neither side's, and never a checkout.
    const mb = explicitBase === undefined
      ? await inScratch(["merge-base", a.commit, b.commit], mergeTimeoutMs)
      : { code: 0, out: explicitBase.commit, err: "" };
    if (mb.code === "timeout") return unavailable("git.timeout", `git merge-base ${pair} did not answer within ${mergeTimeoutMs} ms and was stopped`);
    const base = mb.code === 0 ? mb.out.trim() : "";
    // Exit 1 with no output and no message is git saying there is no common commit. Anything else
    // is a failure whose message is the reason, never a guess; a missing object rebuilds the
    // scratch repository (review of #98).
    if (base === "") {
      const said = mb.err.trim().split("\n")[0] ?? "";
      if (mb.code === 1 && mb.out.trim() === "" && said === "") return unavailable("git.merge_tree_failed", `${pair} have no common commit to merge from`);
      if (MISSING.test(mb.err)) return dropScratch(`git merge-base ${pair}`, said);
      return unavailable("git.merge_tree_failed", `git merge-base ${pair} ${mb.code === "failed" ? "failed" : `exited ${mb.code}`}: ${said || "(no message)"}`);
    }
    mergesRun += 1;
    const baseArgument = explicitBase === undefined ? [] : [`--merge-base=${explicitBase.commit}`];
    const r = await inScratch([
      `--attr-source=${base}`, ...PINNED, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z",
      ...baseArgument, a.commit, b.commit,
    ], mergeTimeoutMs);
    if (r.code === "timeout") return unavailable("git.timeout", `git merge-tree ${pair} did not answer within ${mergeTimeoutMs} ms and was stopped`);
    if (r.code === 0) return { result: "clean", tree: (r.out.split("\0", 1)[0] ?? "").trim() };
    if (r.code === 1) {
      // -z: the merged tree's id, then each conflicted path once per conflicted stage.
      const paths = [...new Set(r.out.split("\0").slice(1).filter((p) => p !== ""))].sort();
      return { result: "conflicted", paths };
    }
    const message = r.err.trim().split("\n")[0] || "(no message)";
    if (/unknown option|usage: git merge-tree/i.test(r.err)) {
      unsupported = unavailable("git.merge_tree_unsupported", `this git has no merge-tree --write-tree or no --attr-source: ${message}`);
      return unsupported;
    }
    if (MISSING.test(r.err)) return dropScratch(`git merge-tree ${pair}`, message);
    return unavailable("git.merge_tree_failed", r.code === "failed" ? message : `git merge-tree ${pair} exited ${r.code}: ${message}`);
  };

  const runner: MergeRunner = {
    ensure,
    scratchDir,
    async mergeMany(pairs) {
      const results: MergeResult[] = [];
      for (const { a, b } of pairs) results.push(await runner.merge(a, b));
      return results;
    },
    merge(a, b) {
      const key = [a.commit, b.commit].sort().join("\0");
      let p = merges.get(key);
      if (p === undefined) {
        p = mergeOnce(a, b).then((result) => result.result === "clean" ? { result: "clean" } : result);
        merges.set(key, p);
      }
      return p;
    },
    async integrate(a, b) {
      const merged = await mergeOnce(a, b);
      if (merged.result !== "clean") return merged;
      if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(merged.tree)) {
        return unavailable("git.merge_tree_failed", "git merge-tree did not return a valid integration tree");
      }
      const identity = {
        ...iso,
        GIT_AUTHOR_NAME: "Footprint",
        GIT_AUTHOR_EMAIL: "footprint@example.invalid",
        GIT_AUTHOR_DATE: "2000-01-01T00:00:00Z",
        GIT_COMMITTER_NAME: "Footprint",
        GIT_COMMITTER_EMAIL: "footprint@example.invalid",
        GIT_COMMITTER_DATE: "2000-01-01T00:00:00Z",
      };
      const parents = a.commit === b.commit ? ["-p", a.commit] : ["-p", a.commit, "-p", b.commit];
      const committed = await inScratch([
        "commit-tree", "--no-gpg-sign", merged.tree, ...parents, "-m", "Footprint simulated integration",
      ], mergeTimeoutMs, identity);
      const commit = committed.out.trim();
      if (committed.code === 0 && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
        simulated.add(commit);
        return { commit };
      }
      if (committed.code === "timeout") return unavailable("git.timeout", "git commit-tree did not finish the simulated integration");
      return unavailable("git.merge_tree_failed", "git commit-tree did not return a valid simulated integration");
    },
    revert(current, integrated, target) {
      return mergeOnce(current, target, integrated);
    },
    async prune(open) {
      if (scratchDir === "" || !owned()) return { pruned: [] };
      const keep = new Set(open);
      const refs = await inScratch(["for-each-ref", "--format=%(refname)", "refs/footprint/pull/"], fetchTimeoutMs);
      if (refs.code !== 0) return { pruned: [] };
      const gone = refs.out.split("\n").flatMap((ref) => {
        const n = Number(/^refs\/footprint\/pull\/(\d+)$/.exec(ref)?.[1] ?? NaN);
        return Number.isInteger(n) && !keep.has(n) ? [n] : [];
      }).sort((x, y) => x - y);
      for (const n of gone) await inScratch(["update-ref", "-d", `refs/footprint/pull/${n}`], fetchTimeoutMs);
      return { pruned: gone };
    },
    analysis: () => ({ fetch: opts.fetch, mergesRun, mergeBudget, mergeTimeoutMs, fetched, fetchBudget, fetchTimeoutMs }),
  };
  return runner;
}
