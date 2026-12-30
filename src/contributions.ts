import type { CallSite } from "./callsites.ts";
import type { DiffHunk } from "./hunks.ts";
import type { CommitId, ContributionGitPort, FilesPort, GitContributor } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

export interface LineContribution {
  readonly line: number;
  readonly baseLine: number | null;
  readonly contributor: string | null;
}

export interface FileContribution {
  readonly fileAuthor: string | null;
  readonly previousPath?: string;
  readonly lines: ReadonlyMap<number, LineContribution>;
  readonly unavailable?: Failure;
}

export interface Contributions {
  readonly baseCommit: CommitId | null;
  readonly files: ReadonlyMap<string, FileContribution>;
  readonly unavailable?: Failure;
}

const MAX_FILES = 24;
const MAX_LINES_PER_FILE = 128;
const MAX_IGNORED = 32;
const MAX_BOT_ROUNDS = 4;
const MAX_BASE_BYTES = 1024 * 1024;

function baseLineFor(line: number, hunks: readonly DiffHunk[]): number | null {
  let offset = 0;
  for (const { base, head } of hunks) {
    if (head.count === 0 ? line <= head.start : line < head.start) break;
    if (line < head.start + head.count) return null;
    offset += base.count - head.count;
  }
  return line + offset;
}

function formatCommits(text: string | null): readonly CommitId[] | Failure {
  const commits = new Set<string>();
  for (const line of text?.split("\n") ?? []) {
    const commit = line.split("#", 1)[0]?.trim() ?? "";
    if (commit === "") continue;
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit)) {
      return { code: "git.contribution_ignores_invalid", reason: "The base .git-blame-ignore-revs contains an invalid commit ID." };
    }
    commits.add(commit);
    if (commits.size > MAX_IGNORED) {
      return { code: "git.contribution_ignores_budget", reason: "The base .git-blame-ignore-revs exceeds the contribution history budget." };
    }
  }
  return [...commits];
}

async function blameHuman(
  git: ContributionGitPort, base: CommitId, path: string, lines: readonly number[], formatting: readonly CommitId[],
): Promise<ReadonlyMap<number, GitContributor | null> | Failure> {
  if (lines.length === 0) return new Map();
  const ignored = new Set(formatting);
  for (let round = 0; round <= MAX_BOT_ROUNDS; round++) {
    const result = await git.blameLines(base, path, lines, [...ignored]);
    if ("code" in result) return result;
    const bots = [...result.values()].filter((entry) => entry?.bot === true);
    if (bots.length === 0) return result;
    for (const bot of bots) if (bot !== null) ignored.add(bot.commit);
    if (ignored.size > MAX_IGNORED) break;
  }
  return { code: "git.contribution_bot_budget", reason: "The Git blame budget was spent skipping bot commits for this file." };
}

export async function readContributions(
  git: ContributionGitPort, workingFiles: Pick<FilesPort, "readText">, baseCommit: CommitId, sites: readonly CallSite[],
): Promise<Contributions> {
  const paths = new Map<string, Set<number>>();
  for (const { file, line } of sites) {
    const lines = paths.get(file) ?? new Set<number>();
    lines.add(line);
    paths.set(file, lines);
  }

  const files = new Map<string, FileContribution>();
  if (paths.size === 0) return { baseCommit, files };
  const shallow = await git.shallowHistory();
  if (typeof shallow !== "boolean") return { baseCommit, files, unavailable: shallow };
  if (shallow) {
    return { baseCommit, files, unavailable: { code: "git.contribution_shallow", reason: "The shallow clone lacks complete contribution history." } };
  }
  const config = await git.readFile(baseCommit, ".git-blame-ignore-revs", 32 * 1024);
  const formatting = typeof config === "string" || config === null ? formatCommits(config) : config;
  const renames = await git.workingRenames(baseCommit);
  async function readPath(path: string, lines: readonly number[]): Promise<FileContribution> {
    const previousPath = "code" in renames ? undefined : renames.get(path);
    const basePath = previousPath ?? path;
    const empty = { fileAuthor: null, lines: new Map<number, LineContribution>(),
      ...(previousPath === undefined ? {} : { previousPath }) };
    const base = await git.readFile(baseCommit, basePath, MAX_BASE_BYTES);
    if (base === null) {
      if ("code" in renames) return { ...empty, unavailable: renames };
      if (previousPath !== undefined) {
        return { ...empty, unavailable: { code: "git.contribution_rename_unavailable", reason: "The previous path is unavailable at the merge base." } };
      }
      for (const line of lines) empty.lines.set(line, { line, baseLine: null, contributor: null });
      return empty;
    }
    if (typeof base !== "string") return { ...empty, unavailable: base };
    const history = await git.fileIntroductions(baseCommit, basePath, MAX_IGNORED);
    if ("code" in history) return { ...empty, unavailable: history };
    const fileAuthor = history.find((entry) => !entry.bot && ("code" in formatting || !formatting.includes(entry.commit)))?.name ?? null;

    const hunks = await git.workingHunks(baseCommit, path, previousPath);
    if ("code" in hunks) return { ...empty, fileAuthor, unavailable: hunks };
    const working = await workingFiles.readText(path);
    if (typeof working !== "string") return { ...empty, fileAuthor, unavailable: working };
    const baseText = base.replace(/^\uFEFF/, "").split("\n");
    const workingText = working.replace(/^\uFEFF/, "").split("\n");
    const alignment = lines.map((line) => ({ line, baseLine: baseLineFor(line, hunks) }));
    const valid = alignment.every(({ line, baseLine }) => workingText[line - 1] !== undefined
      && (baseLine === null || workingText[line - 1] === baseText[baseLine - 1]));
    if (!valid) {
      return { ...empty, fileAuthor, unavailable: { code: "git.contribution_alignment_unavailable",
        reason: "The working-tree text did not match the base lines identified by Git." } };
    }
    const baseLines = alignment.flatMap(({ baseLine }) => baseLine === null ? [] : [baseLine]);
    const blamed = "code" in formatting ? formatting : await blameHuman(git, baseCommit, basePath, baseLines, formatting);
    if ("code" in blamed) return { ...empty, fileAuthor, unavailable: blamed };
    for (const { line, baseLine } of alignment) {
      empty.lines.set(line, { line, baseLine, contributor: baseLine === null ? null : blamed.get(baseLine)?.name ?? null });
    }
    return { ...empty, fileAuthor };
  }

  for (const [path, lines] of paths) {
    if (files.size >= MAX_FILES || lines.size > MAX_LINES_PER_FILE) {
      files.set(path, { fileAuthor: null, lines: new Map(), unavailable: { code: "git.contribution_budget", reason: "The contribution history budget did not cover this file." } });
      continue;
    }
    files.set(path, await readPath(path, [...lines].sort((a, b) => a - b)));
  }
  return { baseCommit, files };
}
