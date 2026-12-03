import { codeSpan } from "../../cell.ts";
import { changedLines } from "../../symbols.ts";
import type { Failure } from "../../symbols.ts";
import type { GitReadPort, SymbolGitPort } from "../../ports/git.ts";
import { runBounded } from "../bounded.ts";

const TIMEOUT_MS = 20_000;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const BLOB_HEADER = /^([0-9a-f]{40}|[0-9a-f]{64}) (blob|commit|tree|tag) (\d+)$/;
const utf8 = new TextDecoder();

/** Git's sizes are byte counts. A Latin-1 view keeps framing offsets independent of UTF-8. */
function decodeBlobs(ids: readonly string[], output: string): ReadonlyMap<string, string | Failure> | Failure {
  const invalid = { code: "git.show_failed", reason: "Git returned an invalid blob batch." };
  const answers = new Map<string, string | Failure>();
  let start = 0;
  for (const id of ids) {
    const end = output.indexOf("\n", start);
    if (end < 0) return invalid;
    const header = output.slice(start, end);
    start = end + 1;
    if (header === `${id} missing`) {
      answers.set(id, { code: "git.show_failed", reason: `git cat-file blob ${id} failed: the object is missing` });
      continue;
    }
    const entry = BLOB_HEADER.exec(header);
    const bytes = Number(entry?.[3]);
    if (entry?.[1] !== id || !Number.isSafeInteger(bytes) || output[start + bytes] !== "\n") return invalid;
    answers.set(id, entry[2] === "blob" ? utf8.decode(Buffer.from(output.slice(start, start + bytes), "latin1"))
      : { code: "git.show_failed", reason: `git cat-file blob ${id} failed: the object is a ${entry[2]}` });
    start += bytes + 1;
  }
  return start === output.length ? answers : invalid;
}

export function gitReadQueries(
  cwd: string, { executable = "git", borrowObjects }: { executable?: string; borrowObjects?: string } = {},
): GitReadPort & SymbolGitPort {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: "1",
    ...(borrowObjects === undefined ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowObjects }) };
  const run = (args: readonly string[], label: string, stdin?: string) =>
    runBounded([executable, ...args], cwd, TIMEOUT_MS, label, env, undefined, stdin);
  return {
    async trackedFiles() {
      const result = await run(["ls-files", "-z"], "git ls-files");
      return result.ok && result.code === 0 ? result.out.split("\0").filter((path) => path !== "") : null;
    },
    async mergeBase(base, head) {
      const result = await run(["merge-base", base, head], "git merge-base");
      const oid = result.ok && result.code === 0 ? result.out.trim() : "";
      return OID.test(oid) ? oid : null;
    },
    async commits(ids) {
      // Full object IDs are safe in Git's line protocol. Git answers each request independently.
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      if (!unique.every((id) => OID.test(id))) return { code: "git.presence_failed", reason: "The commit check requires full object IDs." };
      const names = unique.map((id) => `${id}^{commit}`);
      const result = await run(["cat-file", "--batch-check=%(objectname) %(objecttype)"], "git cat-file commit checks", names.join("\n") + "\n");
      if (!result.ok || result.code !== 0) return { code: "git.presence_failed", reason: result.ok ? result.err.trim() || "Git could not check commit presence." : result.reason };
      const rows = result.out.split("\n");
      if (rows.pop() !== "" || rows.length !== names.length) {
        return { code: "git.presence_failed", reason: "Git returned an incomplete commit presence result." };
      }
      const commits = new Map<string, boolean>();
      for (const [i, oid] of unique.entries()) {
        const row = rows[i] ?? "";
        if (/^(?:[0-9a-f]{40}|[0-9a-f]{64}) commit$/.test(row)) commits.set(oid, true);
        else if (row === `${names[i]} missing`) commits.set(oid, false);
        else return { code: "git.presence_failed", reason: "Git returned an invalid commit presence result." };
      }
      return commits;
    },
    async blobId(commit, path) {
      const result = await run(["rev-parse", "--verify", "--quiet", `${commit}:${path}`], "git resolve blob");
      const oid = result.ok && result.code === 0 ? result.out.trim() : "";
      return OID.test(oid) ? oid : null;
    },
    async blobs(ids) {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      if (!unique.every((id) => OID.test(id))) return { code: "git.show_failed", reason: "The blob read requires full object IDs." };
      const latin1 = { decode(chunk?: Uint8Array) { return chunk === undefined ? "" : Buffer.from(chunk).toString("latin1"); } };
      const result = await runBounded([executable, "cat-file", "--batch"], cwd, TIMEOUT_MS, "git cat-file blobs", env, latin1, unique.join("\n") + "\n");
      if (!result.ok || result.code !== 0) return { code: "git.show_failed", reason: result.ok ? result.err.trim() || "Git could not read the blobs." : result.reason };
      return decodeBlobs(unique, result.out);
    },
    async changedLines(base, head, path) {
      // Keep the diff root-relative and literal, with the same raw content as the blob sent to Graft.
      const result = await run([
        "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "--no-renames",
        base, head, "--", `:(top,literal)${path}`,
      ], "git read changed lines");
      if (result.ok && result.code === 0) return changedLines(result.out);
      const detail = result.ok ? result.err.trim().split("\n")[0] || "(no message)" : result.reason;
      return { code: "git.diff_failed", reason: `git diff ${base.slice(0, 12)} ${head.slice(0, 12)} -- ${codeSpan(path)} failed: ${detail}` };
    },
  };
}
