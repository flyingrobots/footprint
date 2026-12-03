import type { CommitPatchRange, PatchGitPort } from "../../ports/patch.ts";
import type { Failure } from "../../symbols.ts";
import { runBounded } from "../bounded.ts";

const OBJECT_ID = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;
const TIMEOUT_MS = 20_000;
const PATCH_FLAGS = [
  "--binary", "--full-index", "--unified=3", "--inter-hunk-context=0",
  "--diff-algorithm=myers", "--no-indent-heuristic",
  "--no-color", "--no-renames", "--no-ext-diff", "--no-textconv", "--no-relative",
  "--src-prefix=a/", "--dst-prefix=b/", "--ignore-submodules=none", "--submodule=short",
  "--output-indicator-new=+", "--output-indicator-old=-", "--output-indicator-context= ",
] as const;
const unavailable = (reason: string): Failure => ({ code: "git.patch_unavailable", reason });

type HistoryRow = Extract<CommitPatchRange, { parent: string | null }>;

function commitRanges(text: string): readonly HistoryRow[] | Failure {
  if (text === "") return [];
  const rows: HistoryRow[] = [];
  for (const line of text.trimEnd().split("\n")) {
    const [commit, ...parents] = line.split(" ");
    if (commit === undefined || !OBJECT_ID.test(commit) || !parents.every((parent) => OBJECT_ID.test(parent))) {
      return unavailable("Git returned an invalid commit history row.");
    }
    rows.push({ commit, parent: parents[0] ?? null });
  }
  return rows;
}

async function apparentRoot(
  row: HistoryRow, cwd: string, env: Record<string, string | undefined>,
): Promise<CommitPatchRange> {
  // The tree and first parent headers fit in this prefix even with SHA-256 IDs.
  let remaining = 160;
  const decoder = new TextDecoder();
  const header = await runBounded(["git", "cat-file", "commit", row.commit], cwd, TIMEOUT_MS, "read the original commit parent", env, {
    decode(chunk) {
      if (chunk === undefined || remaining === 0) return "";
      const prefix = chunk.subarray(0, remaining);
      remaining -= prefix.length;
      return decoder.decode(prefix);
    },
  });
  if (header.ok && header.code === 0) {
    const [tree, next] = header.out.split("\n", 2);
    if (tree?.startsWith("tree ") && OBJECT_ID.test(tree.slice(5))) {
      if (next?.startsWith("author ")) return row;
      if (next?.startsWith("parent ") && OBJECT_ID.test(next.slice(7))) {
        return { commit: row.commit, unavailable: { code: "git.patch_history_shallow", reason: "This commit has no visible parent in the shallow clone." } };
      }
    }
  }
  return { commit: row.commit, unavailable: unavailable("Git could not establish whether the apparent root had a parent.") };
}

export function gitPatchReads(cwd: string, maxPatchBytes: number, borrowObjects?: string): PatchGitPort {
  const { GIT_DIFF_OPTS: _options, ...git } = process.env;
  const env = {
    ...git, GIT_ATTR_NOSYSTEM: "1", GIT_NO_LAZY_FETCH: "1",
    GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null",
    ...(borrowObjects === undefined ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowObjects }),
  };

  return {
    async patchId(base, head) {
      if (!OBJECT_ID.test(head) || (base !== null && !OBJECT_ID.test(base))) {
        return unavailable("Patch inputs must be full Git object IDs.");
      }
      const args = base === null
        ? ["diff-tree", "--root", "--no-commit-id", "-r", "-p", ...PATCH_FLAGS, head, "--"]
        : ["diff", ...PATCH_FLAGS, base, head, "--"];
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let bytes = 0;
      const diff = await runBounded([
        "git", `--attr-source=${base ?? head}`, "-c", "core.attributesFile=/dev/null", "-c", "diff.suppressBlankEmpty=false", ...args,
      ], cwd, TIMEOUT_MS, "read exact Git patch", env, {
        decode(chunk?: Uint8Array) {
          if (chunk === undefined || bytes > maxPatchBytes) return "";
          bytes += chunk.byteLength;
          if (bytes > maxPatchBytes) chunks.length = 0;
          else chunks.push(new Uint8Array(chunk));
          return "";
        },
      });
      if (!diff.ok) return unavailable(diff.reason);
      if (diff.code !== 0) return unavailable("Git could not read the pinned patch.");
      if (bytes > maxPatchBytes) {
        return { code: "git.patch_byte_limit", reason: `The patch exceeded the ${maxPatchBytes}-byte limit.` };
      }
      if (bytes === 0) return null;

      const hashed = await runBounded(["git", "patch-id", "--stable"], cwd, TIMEOUT_MS, "hash Git patch", env, undefined, new Blob(chunks));
      if (!hashed.ok) return unavailable(hashed.reason);
      if (hashed.code !== 0) return unavailable("Git could not compute a stable patch ID.");
      const fields = hashed.out.trimEnd().split(" ");
      const [id, source] = fields;
      if (fields.length !== 2 || id === undefined || !OBJECT_ID.test(id) || source === undefined || !/^0+$/.test(source) || source.length !== id.length) {
        return unavailable("Git returned an invalid stable patch ID.");
      }
      return id;
    },

    async commitRanges({ base, head }, limit) {
      if (!OBJECT_ID.test(base) || !OBJECT_ID.test(head) || !Number.isSafeInteger(limit) || limit < 0 || limit >= Number.MAX_SAFE_INTEGER) {
        return unavailable("Commit history requires full Git object IDs and a valid limit.");
      }
      const history = await runBounded([
        "git", "rev-list", "--topo-order", "--parents", `--max-count=${limit + 1}`, `${base}..${head}`, "--",
      ], cwd, TIMEOUT_MS, "read commits for patch comparison", env);
      if (!history.ok) return unavailable(history.reason);
      if (history.code !== 0) return unavailable("Git could not read the pinned commit range.");
      const rows = commitRanges(history.out);
      if ("code" in rows) return rows;
      const entries: CommitPatchRange[] = [];
      for (const row of rows.slice(0, limit)) {
        entries.push(row.parent === null ? await apparentRoot(row, cwd, env) : row);
      }
      return { entries, limited: rows.length > limit };
    },
  };
}
