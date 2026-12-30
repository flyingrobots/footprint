import { classify } from "./classify.ts";
import { matchLines } from "./callsites.ts";
import { AssignmentDepthError, configurationNames, supportsConfigurationNames, type ConfigurationName } from "./configuration-names.ts";
import type { FileChange } from "./footprint.ts";
import type { CommitId, HunkGitPort, TargetIdentifierGitPort } from "./ports/index.ts";
import type { Failure } from "./symbols.ts";

interface NameRead {
  readonly path: string;
  readonly line: number;
}

type ObservationState = "available" | "partial" | "unavailable";
type Mentions = { readonly status: ObservationState; readonly files: readonly string[] };

export interface ConfigurationEvidence {
  readonly base: CommitId | null;
  readonly head: CommitId | null;
  readonly names: readonly {
    readonly name: string;
    readonly kind: ConfigurationName["kind"];
    readonly reads: readonly NameRead[];
    readonly novelty: "new" | "unconfirmed";
    readonly mentions: Mentions;
  }[];
  readonly limitations: readonly { readonly stage: "added" | "base" | "mentions"; readonly reason: string; readonly path?: string }[];
}

const MAX_CHANGED_FILES = 64;
const MAX_NAMES = 64;
const MAX_READS = 2000;
const MAX_REFERENCE_FILES = 128;
const MAX_TEXT_BYTES = 512 * 1024;

type ConfigGit = HunkGitPort & TargetIdentifierGitPort;

export async function readConfigurationEvidence(
  git: ConfigGit, range: { readonly base: CommitId; readonly head: CommitId } | Failure,
  changes: readonly FileChange[], ambiguous: ReadonlySet<string>,
): Promise<ConfigurationEvidence | undefined> {
  const sources = changes.filter((change) => change.added > 0 && !change.binary &&
    classify(change.path) === "source" && supportsConfigurationNames(change.path));
  if (sources.length === 0) return undefined;
  if ("code" in range) {
    return { base: null, head: null, names: [], limitations: [{ stage: "added", reason: range.reason }] };
  }
  const limitations: ConfigurationEvidence["limitations"][number][] = [];
  function scan(stage: "added" | "base", path: string, text: string): readonly ConfigurationName[] | undefined {
    try {
      return configurationNames(path, text);
    } catch (error) {
      if (!(error instanceof AssignmentDepthError)) throw error;
      limitations.push({ stage, path, reason: error.message });
      return undefined;
    }
  }
  const found = new Map<string, { kind: ConfigurationName["kind"]; reads: NameRead[] }>();
  if (sources.length > MAX_CHANGED_FILES) limitations.push({
    stage: "added", reason: "The changed-source scan reached its file limit of " + MAX_CHANGED_FILES + ".",
  });
  let readCount = 0;
  let nameLimitReached = false;
  sourceFiles: for (const change of sources.slice(0, MAX_CHANGED_FILES)) {
    const { path } = change;
    if (ambiguous.has(path)) {
      limitations.push({ stage: "added", path, reason: "The changed pathname was not unambiguous." });
      continue;
    }
    const text = await git.readTargetText(range.head, path, MAX_TEXT_BYTES);
    if (typeof text !== "string") {
      limitations.push({ stage: "added", path, reason: "code" in text ? text.reason : "The pinned file was binary." });
      continue;
    }
    const hunks = await git.diffHunks(range.base, range.head, change);
    if ("code" in hunks) {
      limitations.push({ stage: "added", path, reason: hunks.reason });
      continue;
    }
    for (const { name, kind, line } of scan("added", path, text) ?? []) {
      if (!hunks.some(({ head }) => head.start <= line && line < head.start + head.count)) continue;
      if (readCount >= MAX_READS) {
        limitations.push({ stage: "added", reason: "The added-line scan reached its read and definition limit of " + MAX_READS + "." });
        break sourceFiles;
      }
      const existing = found.get(name);
      if (existing !== undefined) {
        if (!existing.reads.some((read) => read.path === path && read.line === line)) {
          existing.reads.push({ path, line });
          readCount += 1;
        }
      } else if (found.size < MAX_NAMES) {
        found.set(name, { kind, reads: [{ path, line }] });
        readCount += 1;
      } else if (!nameLimitReached) {
        nameLimitReached = true;
        limitations.push({ stage: "added", reason: "The literal-name scan reached its limit of " + MAX_NAMES + "." });
      }
    }
  }
  if (found.size === 0) return limitations.length === 0 ? undefined : { ...range, names: [], limitations };

  let baseStatus: ObservationState = "available";
  const known = new Set<string>();
  // Clap stores --name as "name", including inside Rust raw strings. Keep the
  // quotes so common words do not flood the bounded scan with unrelated files.
  const baseLiterals = [...found].flatMap(([name, { kind }]) =>
    kind === "flag" ? [name, `"${name.slice(2)}"`] : [name]);
  const baseCandidates = await git.targetCandidatePaths(range.base, baseLiterals);
  if ("code" in baseCandidates) {
    baseStatus = "unavailable";
    limitations.push({ stage: "base", reason: baseCandidates.reason });
  } else {
    const sourceCandidates = baseCandidates.filter((path) => classify(path) === "source" && supportsConfigurationNames(path));
    if (sourceCandidates.length > MAX_REFERENCE_FILES) {
      baseStatus = "partial";
      limitations.push({ stage: "base", reason: "The base candidate list reached its file limit of " + MAX_REFERENCE_FILES + "." });
    }
    for (const path of sourceCandidates.slice(0, MAX_REFERENCE_FILES)) {
      const text = await git.readTargetText(range.base, path, MAX_TEXT_BYTES);
      if (typeof text !== "string") {
        if ("code" in text) {
          baseStatus = "partial";
          limitations.push({ stage: "base", path, reason: text.reason });
        }
        continue;
      }
      const names = scan("base", path, text);
      if (names === undefined) baseStatus = "partial";
      else for (const { name } of names) if (found.has(name)) known.add(name);
    }
  }

  const candidates = [...found.keys()].filter((name) => !known.has(name));
  if (candidates.length === 0) return limitations.length === 0 ? undefined : { ...range, names: [], limitations };
  let mentionStatus: ObservationState = "available";
  const mentions = new Map<string, string[]>();
  const headCandidates = await git.targetCandidatePaths(range.head, candidates);
  if ("code" in headCandidates) {
    mentionStatus = "unavailable";
    limitations.push({ stage: "mentions", reason: headCandidates.reason });
  } else {
    if (headCandidates.length > MAX_REFERENCE_FILES) {
      mentionStatus = "partial";
      limitations.push({ stage: "mentions", reason: "The mention candidate list reached its file limit of " + MAX_REFERENCE_FILES + "." });
    }
    for (const path of headCandidates.slice(0, MAX_REFERENCE_FILES)) {
      const text = await git.readTargetText(range.head, path, MAX_TEXT_BYTES);
      if (typeof text !== "string") {
        if ("code" in text) {
          mentionStatus = "partial";
          limitations.push({ stage: "mentions", path, reason: text.reason });
        }
        continue;
      }
      for (const [name, lines] of matchLines(text, candidates)) {
        if (lines.length === 0 || found.get(name)?.reads.some((read) => read.path === path)) continue;
        const existing = mentions.get(name);
        if (existing === undefined) mentions.set(name, [path]);
        else existing.push(path);
      }
    }
  }
  const names = candidates.flatMap((name): ConfigurationEvidence["names"] => {
    const item = found.get(name);
    return item === undefined ? [] : [{
      name, kind: item.kind, reads: item.reads,
      novelty: baseStatus === "available" ? "new" : "unconfirmed",
      mentions: { status: mentionStatus, files: mentions.get(name) ?? [] },
    }];
  });
  return { ...range, names, limitations };
}
