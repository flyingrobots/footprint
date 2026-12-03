import { Buffer, isUtf8 } from "node:buffer";
import { stripGitRepositoryLocation } from "../../git-environment.ts";
import type { CoChangeCommit, CoChangeGit } from "../../ports/git.ts";
import { FULL_COMMIT } from "../../remote.ts";
import type { Failure } from "../../symbols.ts";
import { runBounded } from "../bounded.ts";

const invalid = (): Failure => ({ code: "git.cochange_history_invalid", reason: "Git returned an invalid co-change history record." });

function records(text: string): readonly CoChangeCommit[] | Failure {
  const tokens = text.split("\0");
  if (tokens.at(-1) !== "") return invalid();
  const entries: CoChangeCommit[] = [];
  let index = 0;
  while (index < tokens.length - 1) {
    const [marker, commit, parents, separator] = tokens.slice(index, index + 4);
    const parentIds = parents === "" ? [] : parents?.split(" ");
    if (marker !== "" || separator !== "" || commit === undefined || !FULL_COMMIT.test(commit) ||
        parentIds === undefined || !parentIds.every((parent) => FULL_COMMIT.test(parent))) return invalid();
    index += 4;
    let paths: string[] | null = [];
    let first = true;
    while (index < tokens.length - 1 && tokens[index] !== "") {
      const token = tokens[index++]!;
      if (first && !token.startsWith("\n")) return invalid();
      const raw = Buffer.from(first ? token.slice(1) : token, "latin1");
      first = false;
      if (!isUtf8(raw)) paths = null;
      else paths?.push(raw.toString("utf8"));
    }
    entries.push({ commit, merge: parentIds.length > 1, paths });
  }
  return entries;
}

export function coChangeGit(cwd: string): CoChangeGit {
  const env = { ...stripGitRepositoryLocation(process.env), GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" };
  return {
    async sample(target, limit, maxBytes, timeoutMs) {
      if (!FULL_COMMIT.test(target)) return invalid();
      const depth = await runBounded(["git", "rev-parse", "--is-shallow-repository"], cwd, timeoutMs, "check target history depth", env);
      if (!depth.ok || depth.code !== 0) return {
        code: "git.cochange_history_failed", reason: depth.ok ? "Git could not read the repository history depth." : depth.reason,
      };
      if (depth.out.trim() === "true") return {
        code: "git.cochange_shallow", reason: "The repository is shallow, so the reachable target history is incomplete.",
      };
      if (depth.out.trim() !== "false") return invalid();
      let bytes = 0;
      const history = await runBounded([
        "git", "log", "--root", "--topo-order", "--diff-merges=off", "--no-renames", "--no-relative", "--no-ext-diff",
        "--no-textconv", "--ignore-submodules=none", "--no-notes", "--no-show-signature", "--name-only", "-z",
        "--format=tformat:%x00%H%x00%P%x00", `--max-count=${limit}`, target, "--",
      ], cwd, timeoutMs, "read target co-change history", env, {
        decode(chunk) {
          if (chunk === undefined) return "";
          bytes += chunk.byteLength;
          return bytes <= maxBytes ? Buffer.from(chunk).toString("latin1") : "";
        },
      });
      if (bytes > maxBytes) return { code: "git.cochange_byte_limit", reason: `Target history output exceeded the ${maxBytes}-byte read limit.` };
      if (!history.ok || history.code !== 0) return {
        code: "git.cochange_history_failed", reason: history.ok ? "Git could not read the pinned target history." : history.reason,
      };
      return records(history.out);
    },
  };
}
