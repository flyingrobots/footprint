import { Buffer, isUtf8 } from "node:buffer";
import { runBounded } from "../../bounded.ts";
import type { MergedHistoryGit, TargetHistory } from "../../ports/index.ts";
import { FULL_COMMIT } from "../../remote.ts";
import type { Failure } from "../../symbols.ts";

const TIMEOUT_MS = 20_000;
const FIRST_PARENT_LIMIT = 1024;

const invalidHistory = (): Failure => ({ code: "git.target_history_invalid", reason: "Git returned an invalid target history entry." });

/** Git emits NUL, the full id, two NULs, then the first pathname after a single LF. */
function parseHistory(text: string, paths: readonly string[]): TargetHistory | Failure {
  const allowed = new Set(paths);
  const tokens = text.split("\0");
  if (tokens.at(-1) !== "") return invalidHistory();
  let records = 0;
  let index = 0;
  const entries: TargetHistory["entries"][number][] = [];
  while (index < tokens.length - 1) {
    const [marker, commit, separator] = tokens.slice(index, index + 3);
    if (marker !== "" || commit === undefined || !FULL_COMMIT.test(commit) || separator !== "") return invalidHistory();
    index += 3;
    records++;
    const sharedFiles: string[] = [];
    let first = true;
    while (index < tokens.length - 1 && tokens[index] !== "") {
      const token = tokens[index++]!;
      if (first && !token.startsWith("\n")) return invalidHistory();
      const raw = Buffer.from(first ? token.slice(1) : token, "latin1");
      first = false;
      if (!isUtf8(raw)) continue;
      const path = raw.toString("utf8");
      if (allowed.has(path)) sharedFiles.push(path);
    }
    if (sharedFiles.length > 0) entries.push({ commit, sharedFiles });
  }
  return { entries, scanLimited: records > FIRST_PARENT_LIMIT };
}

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
  let firstParents: Promise<readonly string[] | Failure> | undefined;
  async function scanFirstParents(base: string, target: string): Promise<readonly string[] | Failure> {
    const result = await run(["rev-list", "--first-parent", `--max-count=${FIRST_PARENT_LIMIT + 1}`, `${base}..${target}`]);
    if (typeof result !== "string") return result;
    const rows = result.trim() === "" ? [] : result.trim().split("\n");
    return rows.every((row) => FULL_COMMIT.test(row)) ? rows : invalidHistory();
  }
  return {
    async history(base, target, paths) {
      const result = await run([
        "log", "--first-parent", "--full-history", "--no-show-signature", "--no-notes", "--format=tformat:%x00%H%x00",
        "--diff-merges=first-parent", "--name-only", "--no-renames", "--no-relative", "--no-ext-diff", "--no-textconv",
        "--ignore-submodules=none", "-z", `--max-count=${FIRST_PARENT_LIMIT + 1}`, `${base}..${target}`, "--",
        ...paths.map((path) => `:(top,literal)${path}`),
      ], true);
      return typeof result === "string" ? parseHistory(result, paths) : result;
    },
    async hasIntegrationCommit(base, target, source, integration) {
      const rows = await (firstParents ??= scanFirstParents(base, target));
      if ("code" in rows) return rows;
      const sourceAt = rows.indexOf(source);
      const integrationAt = rows.indexOf(integration);
      if (sourceAt >= 0 && integrationAt >= 0) return integrationAt <= sourceAt;
      return rows.length <= FIRST_PARENT_LIMIT ? false :
        { code: "git.target_history_limit", reason: "A reported integration commit falls outside the bounded first-parent history." };
    },
  };
}
