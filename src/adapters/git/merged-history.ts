import { Buffer, isUtf8 } from "node:buffer";
import { runBounded } from "../../bounded.ts";
import type { MergedHistoryGit } from "../../ports/index.ts";
import { FULL_COMMIT } from "../../remote.ts";
import type { Failure } from "../../symbols.ts";

const TIMEOUT_MS = 20_000;
const INTEGRATION_LIMIT = 1024;

export function mergedHistoryGit(cwd: string): MergedHistoryGit {
  const {
    GIT_LITERAL_PATHSPECS: _literal,
    GIT_GLOB_PATHSPECS: _glob,
    GIT_NOGLOB_PATHSPECS: _noGlob,
    GIT_ICASE_PATHSPECS: _ignoreCase,
    ...gitEnv
  } = process.env;
  const env = { ...gitEnv, GIT_NO_LAZY_FETCH: "1" };
  async function run(args: readonly string[], preserveBytes = false) {
    const decoder = preserveBytes ? { decode: (chunk?: Uint8Array) => chunk === undefined ? "" : Buffer.from(chunk).toString("latin1") } : undefined;
    const result = await runBounded(["git", ...args], cwd, TIMEOUT_MS, "read target history", env, decoder);
    if (!result.ok) return { code: "git.target_history_failed", reason: result.reason };
    if (result.code !== 0) return { code: "git.target_history_failed", reason: result.err.trim() || "Git could not read the target history." };
    return result.out;
  }
  async function commits(args: readonly string[]): Promise<readonly string[] | Failure> {
    const result = await run(args);
    if (typeof result !== "string") return result;
    const rows = result.trim() === "" ? [] : result.trim().split("\n");
    return rows.every((row) => FULL_COMMIT.test(row)) ? rows :
      { code: "git.target_history_invalid", reason: "Git returned an invalid target history entry." };
  }
  const pathspecs = (paths: readonly string[]) => paths.map((path) => `:(top,literal)${path}`);
  return {
    relevantCommits: (base, target, paths, limit) => commits([
      "log", "--first-parent", "--full-history", "--no-show-signature", "--no-notes", "--format=%H",
      `--max-count=${limit}`, `${base}..${target}`, "--", ...pathspecs(paths),
    ]),
    async sharedPaths(commit, paths) {
      const result = await run([
        "diff-tree", "--no-commit-id", "-r", "--name-only", "-z", "--no-renames", "--no-relative",
        `${commit}^1`, commit, "--", ...pathspecs(paths),
      ], true);
      if (typeof result !== "string") return result;
      const allowed = new Set(paths);
      return result.split("\0").map((path) => Buffer.from(path, "latin1")).filter(isUtf8)
        .map((path) => path.toString("utf8")).filter((path) => allowed.has(path));
    },
    async hasIntegrationCommit(base, target, integration) {
      const rows = await commits(["rev-list", "--first-parent", `--max-count=${INTEGRATION_LIMIT + 1}`, `${base}..${target}`]);
      if ("code" in rows) return rows;
      if (rows.includes(integration)) return true;
      return rows.length <= INTEGRATION_LIMIT ? false :
        { code: "git.target_history_limit", reason: "A reported integration commit falls outside the bounded first-parent history." };
    },
  };
}
