import { z } from "zod";
import type { runBounded } from "../../bounded.ts";
import type { CommitId, ContributionGitPort, GitContributor } from "../../ports/index.ts";
import type { Failure } from "../../symbols.ts";

type RunGit = (argv: readonly string[], label: string) => ReturnType<typeof runBounded>;

const Commit = z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/);
const Introduction = z.tuple([Commit, z.string(), z.string()]);
const BlameHeader = z.tuple([Commit, z.coerce.number().int().positive()]);

function contributor(commit: CommitId, name: string, email: string): GitContributor {
  const bot = /\[bot\]$/i.test(name) || /\[bot\]@users\.noreply\.github\.com>?$/i.test(email);
  return { commit, name, bot };
}

function parseIntroductions(text: string): readonly GitContributor[] | Failure {
  const result: GitContributor[] = [];
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const entry = Introduction.safeParse(line.split("\0"));
    if (!entry.success) return { code: "git.contribution_history_invalid", reason: "Git returned an invalid path history row." };
    const [commit, name, email] = entry.data;
    result.push(contributor(commit, name, email));
  }
  return result;
}

function parseBlame(text: string, lines: readonly number[]): ReadonlyMap<number, GitContributor | null> | Failure {
  const requested = new Set(lines);
  const byLine = new Map<number, GitContributor | null>();
  let entry: { commit: CommitId; line: number; name?: string; email?: string; unblamable: boolean } | undefined;
  for (const row of text.split("\n")) {
    if (row === "") continue;
    if (entry === undefined) {
      const match = /^(\S+) \d+ (\d+)(?: \d+)?$/.exec(row);
      const header = BlameHeader.safeParse([match?.[1], match?.[2]]);
      if (!header.success || !requested.has(header.data[1]) || byLine.has(header.data[1])) break;
      entry = { commit: header.data[0], line: header.data[1], unblamable: false };
    } else if (row.startsWith("author ")) {
      entry.name = row.slice("author ".length);
    } else if (row.startsWith("author-mail ")) {
      entry.email = row.slice("author-mail ".length);
    } else if (row === "unblamable") {
      entry.unblamable = true;
    } else if (row.startsWith("\t")) {
      if (entry.name === undefined || entry.email === undefined) break;
      byLine.set(entry.line, entry.unblamable ? null : contributor(entry.commit, entry.name, entry.email));
      entry = undefined;
    }
  }
  if (entry === undefined && byLine.size === requested.size) return byLine;
  return { code: "git.contribution_blame_invalid", reason: "Git did not return one valid blame record per requested base line." };
}

export function contributionHistory(run: RunGit): Pick<ContributionGitPort, "shallowHistory" | "fileIntroductions" | "blameLines"> {
  return {
    async shallowHistory() {
      const result = await run(["rev-parse", "--is-shallow-repository"], "check the contribution history depth");
      if (!result.ok) return { code: "git.contribution_depth_failed", reason: result.reason };
      const value = result.out.trim();
      if (result.code !== 0 || (value !== "true" && value !== "false")) {
        return { code: "git.contribution_depth_failed", reason: "Git could not establish the repository's history depth." };
      }
      return value === "true";
    },
    async fileIntroductions(base, path, limit) {
      const result = await run([
        "log", "--follow", "--diff-filter=A", "--no-notes", "--no-show-signature", "--no-color",
        "--format=tformat:%H%x00%an%x00%ae", "-n", String(limit), base, "--", ":(top,literal)" + path,
      ], "read the file's introduction history");
      if (!result.ok) return { code: "git.contribution_history_failed", reason: result.reason };
      if (result.code !== 0) return { code: "git.contribution_history_failed", reason: "Git could not follow the base file's history." };
      return parseIntroductions(result.out);
    },
    async blameLines(base, path, lines, ignored) {
      const result = await run([
        "-c", "blame.markUnblamableLines=true", "blame", "--line-porcelain", "--no-progress",
        "--ignore-revs-file", "", ...ignored.flatMap((commit) => ["--ignore-rev", commit]),
        ...lines.flatMap((line) => ["-L", String(line) + "," + String(line)]), base, "--", path,
      ], "blame the base file's call-site lines");
      if (!result.ok) return { code: "git.contribution_blame_failed", reason: result.reason };
      if (result.code !== 0) return { code: "git.contribution_blame_failed", reason: "Git could not attribute the base file's selected lines." };
      return parseBlame(result.out, lines);
    },
  };
}
