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
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { runBounded } from "./bounded.ts";

/** What one merge says. `unavailable` always carries why, so an absent answer never reads as clean. */
export type MergeResult =
  | { readonly result: "clean" }
  | { readonly result: "conflicted"; readonly paths: readonly string[] }
  | { readonly result: "unavailable"; readonly code: MergeUnavailableCode; readonly reason: string };

export type MergeUnavailableCode =
  | "merge.not_run"
  | "merge.budget_spent"
  | "git.merge_tree_unsupported"
  | "git.merge_tree_failed"
  | "git.timeout"
  | "git.head_missing"
  | "git.fetch_failed"
  | "git.head_moved"
  | "merge.scratch_failed";

/** One side of a merge: the commit, and the pull request whose head it is, when it is one. */
export interface Side {
  readonly commit: string;
  readonly pr?: number;
}

/** How the merges were bounded this run, carried on the result so the bound is checkable. */
export interface MergeAnalysis {
  readonly fetch: boolean;
  readonly mergesRun: number;
  readonly mergeBudget: number;
  readonly mergeTimeoutMs: number;
  readonly fetched: number;
  readonly fetchBudget: number;
  readonly fetchTimeoutMs: number;
}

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
}

export interface MergeRunner {
  /** Make a pull request's head commit local, fetching it if allowed; null when it is local. */
  ensure(side: Side): Promise<MergeResult | null>;
  merge(a: Side, b: Side): Promise<MergeResult>;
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
  return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "footprint");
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

const unavailable = (code: MergeUnavailableCode, reason: string): MergeResult => ({ result: "unavailable", code, reason });
const short = (commit: string) => commit.slice(0, 12);

export function mergeRunner(opts: MergeOptions): MergeRunner {
  const git = opts.git ?? "git";
  const env = opts.env ?? process.env;
  const iso = isolated(env);
  const mergeBudget = opts.mergeBudget ?? MERGE_BUDGET;
  const mergeTimeoutMs = opts.mergeTimeoutMs ?? MERGE_TIMEOUT_MS;
  const fetchBudget = opts.fetchBudget ?? FETCH_BUDGET;
  const fetchTimeoutMs = opts.fetchTimeoutMs ?? FETCH_TIMEOUT_MS;
  let mergesRun = 0;
  let fetched = 0;
  let unsupported: MergeResult | null = null;
  const merges = new Map<string, Promise<MergeResult>>();
  const ensured = new Map<string, Promise<MergeResult | null>>();

  // The clone's object store, and the scratch repository keyed by it (ADR 0001).
  const common = Bun.spawnSync(["git", "rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: opts.repo, env, stdout: "pipe", stderr: "pipe" });
  const commonDir = common.exitCode === 0 ? common.stdout.toString().trim() : "";
  const cacheRoot = opts.cacheDir ?? defaultCacheDir(env);
  const scratchDir = commonDir === "" ? "" : join(cacheRoot, "scratch", createHash("sha256").update(commonDir).digest("hex").slice(0, 16));
  const owned = () => ownedScratch(scratchDir, cacheRoot, commonDir);
  let ready: Promise<MergeResult | null> | null = null;
  const prepare = (): Promise<MergeResult | null> => (ready ??= (async () => {
    if (scratchDir === "") return unavailable("merge.scratch_failed", `${opts.repo} is not a git repository footprint could read`);
    try {
      if (!existsSync(scratchDir)) {
        mkdirSync(dirname(scratchDir), { recursive: true });
        mkdirSync(scratchDir); // not recursive: fails if another run made it first, which owned() then judges
        const init = await spawn([git, "init", "--quiet", "--bare", scratchDir], scratchDir, fetchTimeoutMs, iso);
        if (init.code !== 0) return unavailable("merge.scratch_failed", `git init --bare ${scratchDir} failed: ${init.err.trim().split("\n")[0] || "(no message)"}`);
        writeFileSync(join(scratchDir, SCRATCH_MARKER), `${commonDir}\n`, { flag: "wx" });
      }
      // Never write into, or later delete, a directory footprint cannot show it made for this clone.
      if (!owned()) return unavailable("merge.scratch_failed", `${scratchDir} exists, but it is not a scratch repository footprint made for this clone (no ${SCRATCH_MARKER} marker naming ${commonDir}); footprint will not write to or delete it. Move it aside to let footprint make its own`);
      // Rewritten every run, so a clone that moved keeps its scratch repository pointed at it.
      writeFileSync(join(scratchDir, "objects", "info", "alternates"), `${join(commonDir, "objects")}\n`);
      return null;
    } catch (e) {
      return unavailable("merge.scratch_failed", `the scratch repository ${scratchDir} could not be prepared: ${e instanceof Error ? e.message : String(e)}`);
    }
  })());

  const inScratch = (args: readonly string[], timeoutMs: number, withEnv = iso) => spawn([git, ...args], scratchDir, timeoutMs, withEnv);
  const present = async (commit: string) => (await inScratch(["cat-file", "-e", `${commit}^{commit}`], fetchTimeoutMs)).code === 0;

  const ensureOnce = async (side: Side): Promise<MergeResult | null> => {
    const broken = await prepare();
    if (broken !== null) return broken;
    if (await present(side.commit)) return null;
    if (side.pr === undefined) return unavailable("git.head_missing", `the commit ${short(side.commit)} is not in the local repository`);
    const fetchCmd = `git fetch origin pull/${side.pr}/head`;
    if (!opts.fetch) return unavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and --no-fetch was given; ${fetchCmd} makes it available`);
    if (fetched >= fetchBudget) return unavailable("git.head_missing", `the head commit ${short(side.commit)} of #${side.pr} is not in the local repository, and this run's ${fetchBudget} fetches are spent; ${fetchCmd} makes it available`);
    fetched += 1;
    // origin's URL as the clone resolves it (insteadOf included); the fetch keeps the user's
    // configuration, since a credential helper may be needed and a fetch cannot change a merge.
    const url = (await spawn([git, "ls-remote", "--get-url", "origin"], opts.repo, fetchTimeoutMs, env)).out.trim();
    if (url === "" || url === "origin") return unavailable("git.fetch_failed", `the clone has no origin remote to fetch #${side.pr} from`);
    const ref = `refs/footprint/pull/${side.pr}`;
    const r = await inScratch(["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", url, `+refs/pull/${side.pr}/head:${ref}`], fetchTimeoutMs, env);
    if (r.code === "timeout") return unavailable("git.timeout", `${fetchCmd} did not answer within ${fetchTimeoutMs} ms and was stopped`);
    if (r.code !== 0) return unavailable("git.fetch_failed", `${fetchCmd} failed: ${r.err.trim().split("\n")[0] || "(no message)"}`);
    if (await present(side.commit)) return null;
    const now = (await inScratch(["rev-parse", "--verify", "--quiet", ref], fetchTimeoutMs)).out.trim();
    return unavailable("git.head_moved", `#${side.pr}'s head is now ${short(now) || "unknown"}, not the ${short(side.commit)} gh listed; it is not merged at a head the rest of this run did not see`);
  };

  const ensure = (side: Side): Promise<MergeResult | null> => {
    const key = `${side.commit}\0${side.pr ?? ""}`;
    let p = ensured.get(key);
    if (p === undefined) ensured.set(key, (p = ensureOnce(side)));
    return p;
  };

  const mergeOnce = async (a: Side, b: Side): Promise<MergeResult> => {
    for (const side of [a, b]) {
      const missing = await ensure(side);
      if (missing !== null) return missing;
    }
    if (unsupported !== null) return unsupported;
    if (mergesRun >= mergeBudget) return unavailable("merge.budget_spent", `this run's ${mergeBudget} merges are spent`);
    const pair = `${short(a.commit)} ${short(b.commit)}`;
    // The repository's committed attributes, read from the merge base: neither side's, and never a checkout.
    const mb = await inScratch(["merge-base", a.commit, b.commit], mergeTimeoutMs);
    if (mb.code === "timeout") return unavailable("git.timeout", `git merge-base ${pair} did not answer within ${mergeTimeoutMs} ms and was stopped`);
    const base = mb.code === 0 ? mb.out.trim() : "";
    if (base === "") return unavailable("git.merge_tree_failed", `${pair} have no common commit to merge from`);
    mergesRun += 1;
    const r = await inScratch([`--attr-source=${base}`, ...PINNED, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", a.commit, b.commit], mergeTimeoutMs);
    if (r.code === "timeout") return unavailable("git.timeout", `git merge-tree ${pair} did not answer within ${mergeTimeoutMs} ms and was stopped`);
    if (r.code === 0) return { result: "clean" };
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
    // An object the scratch repository borrowed is gone from the clone: rebuild it on the next run.
    if (/missing|bad object|unable to read|could not read/i.test(r.err)) {
      // Only a directory footprint can show it made for this clone is ever deleted.
      let removed = false;
      if (owned()) {
        try { rmSync(scratchDir, { recursive: true }); removed = true; } catch { /* reported below */ }
      }
      return unavailable("git.merge_tree_failed", `git merge-tree ${pair}: ${message}; ${removed ? "the scratch repository was removed and is rebuilt on the next run" : `the scratch repository ${scratchDir} was not removed; remove it by hand to rebuild it`}`);
    }
    return unavailable("git.merge_tree_failed", r.code === "failed" ? message : `git merge-tree ${pair} exited ${r.code}: ${message}`);
  };

  return {
    ensure,
    scratchDir,
    merge(a, b) {
      const key = [a.commit, b.commit].sort().join("\0");
      let p = merges.get(key);
      if (p === undefined) merges.set(key, (p = mergeOnce(a, b)));
      return p;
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
}
