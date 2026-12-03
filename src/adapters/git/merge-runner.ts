// Whether two commits merge cleanly, from `git merge-tree --write-tree` (flyingrobots/footprint#80).
//
// The symbol level says which top-level symbols two pull requests touch in a shared file; it cannot
// say whether git would conflict, and on two real repositories it left 173 of 175 shared-file
// edges undetermined (flyingrobots/footprint#79). merge-tree performs the three-way merge without a
// checkout or the index and names the conflicted paths. Its answer is textual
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

import { z } from "zod";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { gitMergeBatches } from "./merge-batch.ts";
import type { MergePair, MergeBatchFailure } from "../../ports/merge-batch.ts";
import { gitHeadFetch, unlocated } from "../fetch/git.ts";
import { spawnGit } from "./command.ts";

import { mergeUnavailable as unavailable, notRun, type MergeAnalysis, type MergeResult, type MergeFailure, type MergeTreeResult, type Side } from "../../merge.ts";
import type { MergesPort } from "../../ports/merges.ts";
import type { FetchPort } from "../../ports/fetch.ts";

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

export interface MergeRunner extends MergesPort {
  ensure: FetchPort["ensure"];
  analysis(): MergeAnalysis;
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

const ScratchRef = z.tuple([
  z.string().regex(/^refs\/footprint\/pull\/(?:0|[1-9]\d*)$/),
  z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/),
]);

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
  let batchUnsupported: MergeFailure | null = null;
  let checkpointUnsupported: MergeFailure | null = null;
  const merges = new Map<string, Promise<MergeResult>>();
  let batchTail: Promise<void> = Promise.resolve();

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
  const batches = gitMergeBatches(scratchDir, git, mergeTimeoutMs, iso);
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
        const init = await spawnGit([git, "init", "--quiet", "--bare", `--object-format=${objectFormat}`, aside], aside, fetchTimeoutMs, iso);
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
  const inScratch = (args: readonly string[], timeoutMs: number, withEnv = iso) => spawnGit([git, ...args], scratchDir, timeoutMs, withEnv);
  const stillThere = (): MergeFailure | null => {
    if (gone !== null) return gone;
    if (existsSync(scratchDir)) return null;
    gone = unavailable("merge.scratch_failed", `the scratch repository ${scratchDir} was removed during this run, by this run after a missing object or by another; the next run makes it again`);
    return gone;
  };
  const fetcher = gitHeadFetch({
    repo: opts.repo, scratchDir, top, git, userEnv, iso, fetch: opts.fetch, fetchFrom: opts.fetchFrom,
    fetchBudget, fetchTimeoutMs, ready: async () => (await prepare()) ?? stillThere(),
    isSimulated: (commit) => simulated.has(commit),
  });
  const { ensure } = fetcher;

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

  const prepareMerge = async (a: Side, b: Side, unsupported: MergeFailure | null, explicitBase?: Side, reserved = 0): Promise<string | MergeFailure> => {
    for (const side of explicitBase === undefined ? [a, b] : [a, b, explicitBase]) {
      const missing = await ensure(side);
      if (missing !== null && missing.result !== "clean") return missing;
    }
    if (unsupported !== null) return unsupported;
    const missingScratch = stillThere();
    if (missingScratch !== null) return missingScratch;
    if (mergesRun + reserved >= mergeBudget) return unavailable("merge.budget_spent", `this run's ${mergeBudget} merges are spent`);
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
    return base;
  };

  const mergeOnce = async (a: Side, b: Side, explicitBase?: Side): Promise<MergeTreeResult> => {
    const base = await prepareMerge(a, b, checkpointUnsupported, explicitBase);
    if (typeof base !== "string") return base;
    const pair = `${short(a.commit)} ${short(b.commit)}`;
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
      checkpointUnsupported = unavailable("git.merge_tree_unsupported", `this git has no merge-tree --write-tree or no --attr-source: ${message}`);
      return checkpointUnsupported;
    }
    if (MISSING.test(r.err)) return dropScratch(`git merge-tree ${pair}`, message);
    return unavailable("git.merge_tree_failed", r.code === "failed" ? message : `git merge-tree ${pair} exited ${r.code}: ${message}`);
  };

  function batchFailure(failure: MergeBatchFailure, { a, b }: MergePair): MergeFailure {
    const pair = `${short(a.commit)} ${short(b.commit)}`;
    const command = `git merge-tree ${pair}`;
    if (failure.code === "SESSION_TIMED_OUT") {
      return unavailable("git.timeout", `${command} did not answer within ${mergeTimeoutMs} ms and was stopped`);
    }
    const message = failure.stderr.trim().split("\n")[0] || failure.reason;
    if (failure.code === "UNSUPPORTED_CAPABILITY") {
      batchUnsupported = unavailable("git.merge_tree_unsupported", `this git has no isolated merge-tree session: ${message}`);
      return batchUnsupported;
    }
    if (MISSING.test(failure.stderr)) return dropScratch(command, message);
    if (failure.signal != null) return unavailable("git.merge_tree_failed", `${command} was killed by ${failure.signal}: ${message}`);
    return unavailable("git.merge_tree_failed", failure.exitCode == null ? message : `${command} exited ${failure.exitCode}: ${message}`);
  }

  async function comparePairs(pairs: readonly MergePair[]): Promise<readonly MergeResult[]> {
    const results: MergeResult[] = [];
    const groups = new Map<string, { pair: MergePair; index: number }[]>();
    let reserved = 0;
    for (const [index, pair] of pairs.entries()) {
      const base = await prepareMerge(pair.a, pair.b, batchUnsupported, undefined, reserved);
      if (typeof base !== "string") {
        results[index] = base;
        continue;
      }
      const group = groups.get(base) ?? [];
      group.push({ pair, index });
      groups.set(base, group);
      reserved += 1;
    }
    for (const [base, group] of groups) {
      const blocked = batchUnsupported ?? stillThere();
      if (blocked !== null) {
        for (const { index } of group) results[index] = blocked;
        continue;
      }
      mergesRun += group.length;
      const batch = await batches.compare(base, group.map(({ pair }) => pair));
      for (const [position, { pair, index }] of group.entries()) {
        results[index] = "code" in batch ? gone ?? batchFailure(batch, pair) : batch[position] ?? notRun("missing merge batch result");
      }
    }
    return results;
  }

  const keyFor = ({ a, b }: MergePair): string => [a.commit, b.commit].sort().join("\0");
  function mergeMany(pairs: readonly MergePair[]): Promise<readonly MergeResult[]> {
    const uncached = new Map<string, MergePair>();
    for (const pair of pairs) {
      const key = keyFor(pair);
      if (!merges.has(key) && !uncached.has(key)) uncached.set(key, pair);
    }
    if (uncached.size > 0) {
      const next = batchTail.then(() => comparePairs([...uncached.values()]));
      batchTail = next.then(() => {}, () => {});
      for (const [index, key] of [...uncached.keys()].entries()) {
        merges.set(key, next.then((results) => results[index] ?? notRun("missing merge result")));
      }
    }
    return Promise.all(pairs.map((pair) => merges.get(keyFor(pair)) ?? notRun("missing queued merge")));
  }

  const runner: MergeRunner = {
    ensure,
    scratchDir,
    mergeMany,
    async merge(a, b) {
      return (await mergeMany([{ a, b }]))[0] ?? notRun("missing merge result");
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
      const refs = await inScratch(["for-each-ref", "--format=%(refname) %(objectname)", "refs/footprint/pull/"], fetchTimeoutMs);
      if (refs.code !== 0) return { pruned: [], reason: refs.err.trim() || "Git could not list the scratch refs." };
      const gone = refs.out.split("\n").flatMap((row) => {
        const ref = ScratchRef.safeParse(row.split(" "));
        if (!ref.success) return [];
        const [name, oid] = ref.data;
        const n = Number(name.slice("refs/footprint/pull/".length));
        return Number.isSafeInteger(n) && !keep.has(n) ? [{ number: n, name, oid }] : [];
      }).sort((x, y) => x.number - y.number);
      if (gone.length === 0) return { pruned: [] };
      // An expected OID guards against a concurrent fetch. Report deletion only after Git
      // confirms completion. An interrupted wait may leave the outcome unknown.
      const stdin = ["start", ...gone.map(({ name, oid }) => `delete ${name} ${oid}`), "prepare", "commit", ""].join("\n");
      const result = await spawnGit([git, "update-ref", "--stdin"], scratchDir, fetchTimeoutMs, iso, stdin);
      return result.code === 0 ? { pruned: gone.map(({ number }) => number) }
        : { pruned: [], reason: result.err.trim() || "Git could not delete the stale scratch refs." };
    },
    analysis: () => ({ mergesRun, mergeBudget, mergeTimeoutMs, ...fetcher.analysis() }),
  };
  return runner;
}
