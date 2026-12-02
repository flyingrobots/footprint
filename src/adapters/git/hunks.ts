import { z } from "zod";
import { runBounded } from "../../bounded.ts";
import type { FileChange } from "../../footprint.ts";
import type { DiffHunk } from "../../hunks.ts";
import type { CommitId, FilesPort, HunkGitPort } from "../../ports/index.ts";
import type { Failure } from "../../symbols.ts";

const GIT_HUNK_TIMEOUT_MS = 20_000;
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

function parseHunks(patch: string, change: FileChange): readonly DiffHunk[] | Failure {
  const hunks: DiffHunk[] = [];
  let added = 0;
  let removed = 0;
  for (const line of patch.split("\n")) {
    if (!line.startsWith("@@ ")) continue;
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?: |$)/.exec(line);
    const hunk = Hunk.safeParse({
      base: { start: Number(match?.[1]), count: Number(match?.[2] ?? 1) },
      head: { start: Number(match?.[3]), count: Number(match?.[4] ?? 1) },
    });
    if (!hunk.success) return { code: "git.hunks_unreadable", reason: "Git returned an invalid hunk header." };
    hunks.push(hunk.data);
    added += hunk.data.head.count;
    removed += hunk.data.base.count;
  }
  if (added !== change.added || removed !== change.removed) {
    return { code: "git.hunks_unreadable", reason: "The hunk ranges do not account for Git's numstat totals for this file." };
  }
  return hunks;
}

export function gitHunks(cwd: string): HunkGitPort {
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
  const run = (args: readonly string[], label: string) =>
    runBounded(["git", ...args], cwd, GIT_HUNK_TIMEOUT_MS, label, env);

  return {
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
    async readFile(commit, path) {
      const args = ["ls-tree", "--full-tree", "-z", "--format=%(objectmode) %(objecttype) %(objectname)", commit, "--", `:(top,literal)${path}`];
      const entry = await run(args, "find hunk source file");
      if (!entry.ok) return { code: "git.hunk_content_failed", reason: entry.reason };
      if (entry.code !== 0) return { code: "git.hunk_content_failed", reason: entry.err.trim().split("\n")[0] || "Git could not resolve the file's content." };
      if (entry.out === "") return null;
      const parsed = ContentEntry.safeParse(entry.out.split("\0"));
      if (!parsed.success) return { code: "git.hunk_content_unavailable", reason: "Git did not identify the path as one regular file." };
      const blob = parsed.data[0].slice("100644 blob ".length);
      const content = await run(["cat-file", "blob", blob], "read hunk source file");
      if (!content.ok) return { code: "git.hunk_content_failed", reason: content.reason };
      return content.code === 0
        ? content.out
        : { code: "git.hunk_content_failed", reason: content.err.trim().split("\n")[0] || "Git could not read the file's content." };
    },
  };
}

/** A text reader fixed to a commit instead of the mutable working tree. */
export function committedTextFiles(git: Pick<HunkGitPort, "readFile">, commit: CommitId): Pick<FilesPort, "readText"> {
  return {
    async readText(path) {
      const text = await git.readFile(commit, path);
      if (typeof text === "string") return text;
      if (text === null) return { code: "file.missing", reason: "The evaluated head does not contain the file." };
      return { code: "file.unreadable", reason: text.reason };
    },
  };
}
