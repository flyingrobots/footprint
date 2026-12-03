import { codeSpan } from "../../cell.ts";
import { changedLines } from "../../symbols.ts";
import type { Failure } from "../../symbols.ts";
import type { GitReadPort, SymbolGitPort } from "../../ports/git.ts";
import { runBounded, type Bounded } from "../bounded.ts";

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

/** Exit 1 with quiet, empty output is Git's absence response for these lookup commands. */
function oidRead(result: Bounded, code: string, operation: string): string | null | Failure {
  if (!result.ok) return { code, reason: result.reason };
  const value = result.out.trim();
  if (result.code === 0 && OID.test(value)) return value;
  if (result.code === 1 && value === "" && result.err === "") return null;
  const reason = result.err.trim().split("\n")[0] || (result.code === 0 ? "an invalid object ID" : `exit ${result.code}`);
  return { code, reason: `${operation} failed: ${reason}` };
}

export function gitReadQueries(
  cwd: string,
  { executable = "git", borrowObjects, timeoutMs = TIMEOUT_MS }: {
    readonly executable?: string;
    readonly borrowObjects?: string;
    readonly timeoutMs?: number;
  } = {},
): GitReadPort & SymbolGitPort {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: "1",
    ...(borrowObjects === undefined ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowObjects }) };
  const run = (args: readonly string[], label: string, stdin?: string) =>
    runBounded([executable, ...args], cwd, timeoutMs, label, env, undefined, stdin);
  return {
    async trackedFiles() {
      const result = await runBounded([executable, "ls-files", "-z"], cwd, timeoutMs, "git ls-files", env, new TextDecoder("utf-8", { ignoreBOM: true }));
      return result.ok && result.code === 0 ? result.out.split("\0").filter((path) => path !== "") : null;
    },
    async mergeBase(base, head) {
      const label = `git merge-base ${base} ${head}`;
      return oidRead(await run(["merge-base", base, head], label), "git.merge_base", label);
    },
    async commits(ids) {
      // Full object IDs are safe in Git's line protocol. Git answers each request independently.
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      if (!unique.every((id) => OID.test(id))) return { code: "git.show_failed", reason: "The commit check requires full object IDs." };
      const names = unique.map((id) => `${id}^{commit}`);
      const result = await run(["cat-file", "--batch-check=%(objectname) %(objecttype)"], "git cat-file commit checks", names.join("\n") + "\n");
      if (!result.ok || result.code !== 0) return { code: "git.show_failed", reason: result.ok ? `Git could not check commit presence: ${result.err.trim().split("\n")[0] || `exit ${result.code}`}` : result.reason };
      const rows = result.out.split("\n");
      if (rows.pop() !== "" || rows.length !== names.length) {
        return { code: "git.show_failed", reason: "Git returned an incomplete commit presence result." };
      }
      const commits = new Map<string, boolean>();
      for (const [i, oid] of unique.entries()) {
        const row = rows[i] ?? "";
        if (/^(?:[0-9a-f]{40}|[0-9a-f]{64}) commit$/.test(row)) commits.set(oid, true);
        else if (row === `${names[i]} missing`) commits.set(oid, false);
        else return { code: "git.show_failed", reason: "Git returned an invalid commit presence result." };
      }
      return commits;
    },
    async blobId(commit, path) {
      const label = `git read the object at ${codeSpan(path)} in ${commit.slice(0, 12)}`;
      return oidRead(await run(["rev-parse", "--verify", "--quiet", `${commit}:${path}`], label), "git.show_failed", label);
    },
    async blobs(ids) {
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      if (!unique.every((id) => OID.test(id))) return { code: "git.show_failed", reason: "The blob read requires full object IDs." };
      const latin1 = { decode(chunk?: Uint8Array) { return chunk === undefined ? "" : Buffer.from(chunk).toString("latin1"); } };
      const result = await runBounded([executable, "cat-file", "--batch"], cwd, timeoutMs, "git cat-file blobs", env, latin1, unique.join("\n") + "\n");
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
