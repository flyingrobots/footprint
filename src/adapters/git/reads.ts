import { z } from "zod";
import { codeSpan } from "../../cell.ts";
import { changedLines } from "../../symbols.ts";
import type { Failure } from "../../symbols.ts";
import type { GitReadPort, SymbolGitPort } from "../../ports/git.ts";
import { runBounded, type Bounded } from "../bounded.ts";
import { parseHunkHeader } from "./hunks.ts";

const TIMEOUT_MS = 20_000;
const ObjectId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const ObjectIds = z.array(ObjectId);
const PresentCommit = z.tuple([ObjectId, z.literal("commit")]);
const ObjectSize = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().nonnegative());
const BlobHeader = z.tuple([ObjectId, z.enum(["blob", "commit", "tree", "tag"]), ObjectSize]);
const TrackedPaths = z.array(z.string().min(1));
const LineNumbers = z.array(z.number().int().positive());
const ChangedLineEvidence = z.object({
  binary: z.boolean(),
  hunks: z.number().int().nonnegative(),
  old: LineNumbers,
  new: LineNumbers,
  blank: z.object({ old: LineNumbers, new: LineNumbers }),
});
const utf8 = new TextDecoder();

/** Git's sizes are byte counts. A Latin-1 view keeps framing offsets independent of UTF-8. */
function decodeBlobs(ids: readonly string[], output: string): ReadonlyMap<string, string | Failure<"git.show_failed">> | Failure<"git.show_failed"> {
  const invalid = { code: "git.show_failed" as const, reason: "Git returned an invalid blob batch." };
  const answers = new Map<string, string | Failure<"git.show_failed">>();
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
    const entry = BlobHeader.safeParse(header.split(" "));
    if (!entry.success) return invalid;
    const [oid, type, bytes] = entry.data;
    if (oid !== id || output[start + bytes] !== "\n") return invalid;
    answers.set(id, type === "blob" ? utf8.decode(Buffer.from(output.slice(start, start + bytes), "latin1"))
      : { code: "git.show_failed", reason: `git cat-file blob ${id} failed: the object is a ${type}` });
    start += bytes + 1;
  }
  return start === output.length ? answers : invalid;
}

/** Verify complete hunk bodies and restore Git's optional omitted blank context indicator. */
function framedPatch(patch: string): string | null {
  if (patch === "") return patch;
  const rows = patch.split("\n");
  if (rows.pop() !== "") return null;
  const newFile = () => ({ baseAfter: 0, headAfter: 0, baseEnded: false, headEnded: false });
  let file = newFile();
  let hunk: { base: number; head: number; edited: boolean; previousPrefix: "+" | "-" | " " | null } | null = null;
  const complete = () => hunk === null || (hunk.edited && hunk.base === 0 && hunk.head === 0);

  for (const [index, line] of rows.entries()) {
    if (line.startsWith("diff --git ")) {
      if (!complete()) return null;
      file = newFile();
      hunk = null;
    } else if (line.startsWith("@@")) {
      if (!complete()) return null;
      const header = parseHunkHeader(line);
      if (header === null) return null;
      // Convert one-based ranges and empty-range anchors to zero-based half-open intervals.
      const baseStart = header.base.count === 0 ? header.base.start : header.base.start - 1;
      const headStart = header.head.count === 0 ? header.head.start : header.head.start - 1;
      if (baseStart < file.baseAfter || headStart < file.headAfter) return null;
      // After EOF, this side can only anchor edits on the other side at its final line.
      if ((file.baseEnded && (header.base.count !== 0 || baseStart !== file.baseAfter)) ||
          (file.headEnded && (header.head.count !== 0 || headStart !== file.headAfter))) return null;
      file.baseAfter = baseStart + header.base.count;
      file.headAfter = headStart + header.head.count;
      hunk = { base: header.base.count, head: header.head.count, edited: false, previousPrefix: null };
    } else if (hunk !== null) {
      if (line.startsWith("\\")) {
        const prefix = hunk.previousPrefix;
        if (line !== "\\ No newline at end of file" || prefix === null ||
            (prefix !== "+" && hunk.base !== 0) || (prefix !== "-" && hunk.head !== 0)) return null;
        file.baseEnded ||= prefix !== "+";
        file.headEnded ||= prefix !== "-";
        hunk.previousPrefix = null;
        continue;
      }
      const prefix = line[0] ?? " ";
      if (prefix !== "+" && prefix !== "-" && prefix !== " ") return null;
      if (prefix !== "+") hunk.base -= 1;
      if (prefix !== "-") hunk.head -= 1;
      if (hunk.base < 0 || hunk.head < 0) return null;
      hunk.previousPrefix = prefix;
      hunk.edited ||= prefix !== " ";
      if (line === "") rows[index] = " ";
    }
  }
  return complete() ? rows.join("\n") + "\n" : null;
}

/** Exit 1 with quiet, empty output is Git's absence response for these lookup commands. */
function oidRead<Code extends string>(result: Bounded, code: Code, operation: string): string | null | Failure<Code> {
  if (!result.ok) return { code, reason: result.reason };
  const value = result.out.trim();
  const oid = ObjectId.safeParse(value);
  if (result.code === 0 && oid.success) return oid.data;
  if (result.code === 1 && value === "" && result.err === "") return null;
  const reason = result.err.trim().split("\n")[0] || (result.code === 0 ? "an invalid object ID" : `exit ${result.code}`);
  return { code, reason: `${operation} failed: ${reason}` };
}

export function gitReadQueries(
  cwd: string,
  { executable = "git", borrowObjects, timeoutMs = TIMEOUT_MS, originalHistory = false }: {
    readonly executable?: string;
    readonly borrowObjects?: string;
    readonly timeoutMs?: number;
    readonly originalHistory?: boolean;
  } = {},
): GitReadPort & SymbolGitPort {
  const env = { ...process.env, GIT_NO_LAZY_FETCH: "1",
    ...(originalHistory ? { GIT_NO_REPLACE_OBJECTS: "1", GIT_GRAFT_FILE: "/dev/null" } : {}),
    ...(borrowObjects === undefined ? {} : { GIT_ALTERNATE_OBJECT_DIRECTORIES: borrowObjects }) };
  const command = originalHistory
    ? [executable, "-c", "advice.graftFileDeprecated=false"]
    : [executable];
  const run = (args: readonly string[], label: string, stdin?: string) =>
    runBounded([...command, ...args], cwd, timeoutMs, label, env, undefined, stdin);
  return {
    async trackedFiles() {
      const result = await runBounded([executable, "ls-files", "-z"], cwd, timeoutMs, "git ls-files", env, new TextDecoder("utf-8", { ignoreBOM: true }));
      if (!result.ok || result.code !== 0) return null;
      if (result.out === "") return [];
      const paths = result.out.split("\0");
      if (paths.pop() !== "") return null;
      const parsed = TrackedPaths.safeParse(paths);
      return parsed.success ? parsed.data : null;
    },
    async mergeBase(base, head) {
      const label = `git merge-base ${base} ${head}`;
      return oidRead(await run(["merge-base", base, head], label), "git.merge_base", label);
    },
    async commits(ids) {
      // Full object IDs are safe in Git's line protocol. Git answers each request independently.
      const unique = [...new Set(ids)];
      if (unique.length === 0) return new Map();
      if (!ObjectIds.safeParse(unique).success) return { code: "git.show_failed", reason: "The commit check requires full object IDs." };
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
        if (PresentCommit.safeParse(row.split(" ")).success) commits.set(oid, true);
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
      if (!ObjectIds.safeParse(unique).success) return { code: "git.show_failed", reason: "The blob read requires full object IDs." };
      const latin1 = { decode(chunk?: Uint8Array) { return chunk === undefined ? "" : Buffer.from(chunk).toString("latin1"); } };
      const result = await runBounded([executable, "cat-file", "--batch"], cwd, timeoutMs, "git cat-file blobs", env, latin1, unique.join("\n") + "\n");
      if (!result.ok || result.code !== 0) return { code: "git.show_failed", reason: result.ok ? result.err.trim() || "Git could not read the blobs." : result.reason };
      return decodeBlobs(unique, result.out);
    },
    async changedLines(base, head, path) {
      // Keep the diff root-relative and literal, with the same raw content as the blob sent to Graft.
      // Git translates its end-of-file marker and binary notice. Read both in a fixed locale.
      const result = await runBounded([
        executable, "diff", "-U0", "--no-color", "--no-ext-diff", "--no-textconv", "--no-relative", "--no-renames",
        base, head, "--", `:(top,literal)${path}`,
      ], cwd, timeoutMs, "git read changed lines", { ...env, LC_ALL: "C" });
      const label = `git diff ${base.slice(0, 12)} ${head.slice(0, 12)} -- ${codeSpan(path)}`;
      if (result.ok && result.code === 0) {
        const patch = framedPatch(result.out);
        const parsed = ChangedLineEvidence.safeParse(patch === null ? null : changedLines(patch));
        return parsed.success ? parsed.data
          : { code: "git.diff_failed", reason: `${label} returned invalid changed-line coordinates or incomplete hunk framing.` };
      }
      const detail = result.ok ? result.err.trim().split("\n")[0] || "(no message)" : result.reason;
      return { code: "git.diff_failed", reason: `${label} failed: ${detail}` };
    },
  };
}
