import { Buffer, isUtf8 } from "node:buffer";
import { z } from "zod";
import { runBounded } from "../bounded.ts";
import { BINARY_SNIFF_BYTES, isBinary } from "../../callsites.ts";
import { parseNumstat, type FileChange } from "../../footprint.ts";
import type { DiffHunk } from "../../hunks.ts";
import type { CommitId, ContributionGitPort, FilesPort, HunkGitPort, PathHistoryEntry, TargetGitPort, TargetIdentifierGitPort } from "../../ports/index.ts";
import type { Failure } from "../../symbols.ts";
import { contributionHistory } from "./contributions.ts";

const GIT_HUNK_TIMEOUT_MS = 20_000;
type BlobDecoder = NonNullable<Parameters<typeof runBounded>[5]>;
const COUNT_FLAGS = [
  "-c", "core.attributesFile=/dev/null", "-c", "core.bigFileThreshold=512m",
  "diff", "-U0", "--inter-hunk-context=0", "--diff-algorithm=myers",
  "--no-color", "--no-relative", "--no-ext-diff", "--no-textconv", "--no-renames", "--ignore-submodules=none",
] as const;
const LineRange = z.object({ start: z.int().nonnegative(), count: z.int().nonnegative() }).refine(
  ({ start, count }) => count === 0 || (start > 0 && Number.isSafeInteger(start + count - 1)),
);
const Hunk = z.object({ base: LineRange, head: LineRange }).refine(({ base, head }) => base.count > 0 || head.count > 0);
const ContentEntry = z.tuple([z.string().regex(/^100(?:644|755) blob (?:[a-f0-9]{40}|[a-f0-9]{64})$/), z.literal("")]);

export function parseHunkHeader(line: string): DiffHunk | null {
  const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: |$)/.exec(line);
  const hunk = Hunk.safeParse({
    base: { start: Number(match?.[1]), count: Number(match?.[2] ?? 1) },
    head: { start: Number(match?.[3]), count: Number(match?.[4] ?? 1) },
  });
  return hunk.success ? hunk.data : null;
}

function parseHunks(patch: string, change?: FileChange): readonly DiffHunk[] | Failure {
  const hunks: DiffHunk[] = [];
  let added = 0;
  let removed = 0;
  for (const line of patch.split("\n")) {
    if (!line.startsWith("@@ ")) continue;
    const hunk = parseHunkHeader(line);
    if (hunk === null) return { code: "git.hunks_unreadable", reason: "Git returned an invalid hunk header." };
    hunks.push(hunk);
    added += hunk.head.count;
    removed += hunk.base.count;
  }
  if (change !== undefined && (added !== change.added || removed !== change.removed)) {
    return { code: "git.hunks_unreadable", reason: "The hunk ranges do not account for Git's numstat totals for this file." };
  }
  return hunks;
}

const commitId = z.string().regex(/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
const historyFields = z.tuple([commitId, z.string(), z.string()]);
const historyParents = z.array(commitId);

function pathHistory(text: string): readonly PathHistoryEntry[] | Failure {
  const entries: PathHistoryEntry[] = [];
  const rows = text.split("\n");
  if (rows.at(-1) === "") rows.pop();
  for (const row of rows) {
    const fields = historyFields.safeParse(row.split("\0"));
    if (!fields.success) return { code: "git.target_history_unreadable", reason: "Git returned an invalid history row." };
    const [commit, parentsText, subject] = fields.data;
    const parents = historyParents.safeParse(parentsText === "" ? [] : parentsText.split(" "));
    if (!parents.success) return { code: "git.target_history_unreadable", reason: "Git returned invalid commit parents." };
    const number = /^Merge pull request #([1-9][0-9]*) from /.exec(subject)?.[1];
    const pullRequest = number === undefined ? null : Number(number);
    entries.push({ commit, firstParent: parents.data[0] ?? null,
      pullRequest: parents.data.length > 1 && Number.isSafeInteger(pullRequest) ? pullRequest : null });
  }
  return entries;
}

export function gitHunks(cwd: string): HunkGitPort & TargetGitPort & ContributionGitPort & TargetIdentifierGitPort {
  // GIT_DIFF_OPTS can override -U0, and pathspec settings can override explicit matching.
  const {
    GIT_DIFF_OPTS: _diff,
    GIT_LITERAL_PATHSPECS: _literal,
    GIT_GLOB_PATHSPECS: _glob,
    GIT_NOGLOB_PATHSPECS: _noGlob,
    GIT_ICASE_PATHSPECS: _ignoreCase,
    ...gitEnv
  } = process.env;
  const env = { ...gitEnv, GIT_NO_LAZY_FETCH: "1" };
  const run = (args: readonly string[], label: string, decoder?: BlobDecoder) =>
    runBounded(["git", ...args], cwd, GIT_HUNK_TIMEOUT_MS, label, env, decoder);

  async function readFile(commit: CommitId, path: string, decoder?: BlobDecoder, maxBytes?: number): Promise<string | null | Failure> {
    const args = ["ls-tree", "--full-tree", "-z", "--format=%(objectmode) %(objecttype) %(objectname)", commit, "--", `:(top,literal)${path}`];
    const entry = await run(args, "find hunk source file");
    if (!entry.ok) return { code: "git.hunk_content_failed", reason: entry.reason };
    if (entry.code !== 0) return { code: "git.hunk_content_failed", reason: entry.err.trim().split("\n")[0] || "Git could not resolve the file's content." };
    if (entry.out === "") return null;
    const parsed = ContentEntry.safeParse(entry.out.split("\0"));
    if (!parsed.success) return { code: "git.hunk_content_unavailable", reason: "Git did not identify the path as one regular file." };
    const blob = parsed.data[0].slice("100644 blob ".length);
    if (maxBytes !== undefined) {
      const size = await run(["cat-file", "-s", blob], "read committed file size");
      if (!size.ok) return { code: "git.hunk_content_failed", reason: size.reason };
      const bytes = size.out.trim();
      const count = Number(bytes);
      if (size.code !== 0 || !/^\d+$/.test(bytes) || !Number.isSafeInteger(count)) {
        return { code: "git.hunk_content_failed", reason: "Git did not return a valid committed file size." };
      }
      if (count > maxBytes) {
        return { code: "git.hunk_content_too_large", reason: `The committed file exceeds the ${maxBytes}-byte read limit.` };
      }
    }
    const content = await run(["cat-file", "blob", blob], "read hunk source file", decoder);
    if (!content.ok) return { code: "git.hunk_content_failed", reason: content.reason };
    return content.code === 0
      ? content.out
      : { code: "git.hunk_content_failed", reason: content.err.trim().split("\n")[0] || "Git could not read the file's content." };
  }

  return {
    ...contributionHistory(run),
    async targetCandidatePaths(commit, symbols) {
      const result = await run([
        "grep", "-l", "-z", "-F", "-a", "--no-textconv", "--full-name", "--no-color",
        ...symbols.flatMap((symbol) => ["-e", symbol]), commit, "--", ":/",
      ], "find target files containing identifier text");
      if (!result.ok) return { code: "git.target_identifiers_failed", reason: result.reason };
      if (result.code === 1 && result.out === "" && result.err === "") return [];
      const prefix = commit + ":";
      const records = result.out.split("\0");
      if (result.code !== 0 || result.err !== "" || records.pop() !== "" ||
          records.some((record) => !record.startsWith(prefix) || record.length === prefix.length || record.includes("\uFFFD"))) {
        return { code: "git.target_identifiers_failed", reason: "Git did not return an unambiguous target path list." };
      }
      return records.map((record) => record.slice(prefix.length));
    },
    async readTargetText(commit, path, maxBytes) {
      const utf8 = new TextDecoder();
      let remaining = BINARY_SNIFF_BYTES;
      let binary = false;
      const text = await readFile(commit, path, {
        decode(chunk, options) {
          if (chunk !== undefined && remaining > 0) {
            const prefix = chunk.subarray(0, remaining);
            binary ||= isBinary(prefix);
            remaining -= prefix.length;
          }
          return utf8.decode(chunk, options);
        },
      }, maxBytes);
      if (text === null) return { code: "git.target_identifier_blob_missing", reason: "The target tree did not contain the selected file." };
      return typeof text === "string" && binary ? { binary: true } : text;
    },
    async workingRenames(base) {
      const changes = await run([...COUNT_FLAGS, "-M", "-l1000", "--name-status", "-z", "--diff-filter=R", base, "--"], "find working-tree renames");
      if (!changes.ok) return { code: "git.contribution_renames_failed", reason: changes.reason };
      const failed = { code: "git.contribution_renames_failed", reason: "Git did not return a complete working-tree rename list." };
      if (changes.code !== 0 || changes.err.includes("rename detection was skipped")) return failed;
      const paths = new Map<string, string>();
      if (changes.out === "") return paths;
      const fields = changes.out.split("\0");
      if (fields.pop() !== "" || fields.length % 3 !== 0) return failed;
      for (let index = 0; index < fields.length; index += 3) {
        const [status, from, to] = fields.slice(index, index + 3);
        if (!/^R\d{1,3}$/.test(status ?? "") || !from || !to || paths.has(to)) return failed;
        paths.set(to, from);
      }
      return paths;
    },
    async workingHunks(base, path, previousPath) {
      const index = await run(["ls-files", "-v", "-z", "--", ":(top,literal)" + path], "check the index flags for working-tree alignment");
      if (!index.ok) return { code: "git.contribution_index_failed", reason: index.reason };
      const entry = /^[A-Za-z] (.+)\0$/s.exec(index.out);
      if (index.code !== 0 || entry?.[1] !== path) {
        return { code: "git.contribution_index_failed", reason: "Git did not identify one tracked working-tree path." };
      }
      if (/^[a-zS] /.test(index.out)) {
        return { code: "git.contribution_index_hidden", reason: "The index may hide edits to this working-tree file." };
      }
      const paths = previousPath === undefined ? [path] : [previousPath, path];
      const pathspecs = paths.flatMap((name) => [":(top,literal)" + name, ":(top,literal,exclude)" + name + "/"]);
      const rename = previousPath === undefined ? [] : ["-M", "--diff-filter=R"];
      const result = await run([...COUNT_FLAGS, ...rename, base, "--", ...pathspecs], "align working-tree lines");
      if (!result.ok) return { code: "git.contribution_diff_failed", reason: result.reason };
      if (result.code !== 0 || /^(?:Binary files .* differ|GIT binary patch)$/m.test(result.out)) {
        return { code: "git.contribution_diff_failed", reason: "Git did not return a text diff for the working file." };
      }
      if (previousPath !== undefined && !/^rename from /m.test(result.out)) {
        return { code: "git.contribution_rename_unavailable", reason: "Git did not confirm the working-tree rename while aligning its lines." };
      }
      return parseHunks(result.out);
    },
    async diffHunks(base, head, change) {
      // A literal pathspec can match descendants when one side uses the path as a directory.
      const paths = change.previousPath === undefined
        ? [base, head, "--", `:(top,literal)${change.path}`, `:(top,literal,exclude)${change.path}/`]
        : [`${base}:${change.previousPath}`, `${head}:${change.path}`, "--"];
      const result = await run([...COUNT_FLAGS, ...paths], "read zero-context hunks");
      if (!result.ok) return { code: "git.hunks_failed", reason: result.reason };
      if (result.code !== 0) return { code: "git.hunks_failed", reason: result.err.trim().split("\n")[0] || "Git could not read the file's hunks." };
      return parseHunks(result.out, change);
    },
    readFile: (commit, path, maxBytes) => readFile(commit, path, undefined, maxBytes),
    readComparableFile(commit, path, maxBytes) {
      // Compare encoded bytes, including a BOM or malformed UTF-8, without folding distinct
      // bytes into the same replacement character. This single-byte decoder preserves LF.
      return readFile(commit, path, new TextDecoder("windows-1252", { ignoreBOM: true }), maxBytes);
    },
    async recentPathHistory(commit, file, limit) {
      const paths = file.previousPath === undefined ? [file.path] : [file.path, file.previousPath];
      const pathspecs = paths.flatMap((path) => [`:(top,literal)${path}`, `:(top,literal,exclude)${path}/`]);
      const history = await run([
        "log", "--first-parent", "--full-history", "--no-notes", "--no-show-signature",
        `--max-count=${limit}`, "--format=tformat:%H%x00%P%x00%s", commit, "--", ...pathspecs,
      ], "read target path history");
      if (!history.ok) return { code: "git.target_history_failed", reason: history.reason };
      if (history.code !== 0) return { code: "git.target_history_failed", reason: history.err.trim().split("\n")[0] || "Git could not read the target history." };
      return pathHistory(history.out);
    },
  };
}

/** Read text at a fixed commit through the FilesPort. */
export function committedTextFiles(git: Pick<HunkGitPort, "readFile">, commit: CommitId): Pick<FilesPort, "readText"> {
  return {
    async readText(path) {
      const text = await git.readFile(commit, path);
      if (typeof text === "string") return text;
      if (text === null) return { code: "file.missing", reason: "The selected commit does not contain the file." };
      return { code: "file.unreadable", reason: text.reason };
    },
  };
}

/** A lossy Git pathname must not be measured by looking up another path with its display name. */
export function ambiguousNumstatPaths(bytes: Uint8Array): ReadonlySet<string> {
  const names = new Set<string>();
  if (isUtf8(bytes)) return names;

  // Parse the ASCII framing in a one-byte encoding, then check each raw name independently.
  // Git may include both a valid name containing U+FFFD and a different malformed name.
  for (const { path, previousPath } of parseNumstat(Buffer.from(bytes).toString("latin1"))) {
    const current = Buffer.from(path, "latin1");
    const previous = previousPath === undefined ? current : Buffer.from(previousPath, "latin1");
    if (!isUtf8(current) || !isUtf8(previous)) names.add(current.toString("utf8"));
  }
  return names;
}
