// Reading a repository: the questions footprint's logic asks of git, in footprint's own types.
// Adapters own command execution and decoding. flyingrobots/footprint#104 moves the
// broader repository reads to @git-stunts/plumbing.
import type { FileChange } from "../footprint.ts";
import type { DiffHunk } from "../hunks.ts";
import type { ChangedLines, Failure } from "../symbols.ts";

/** A full commit id: 40 hex characters, or 64 in a SHA-256 repository. */
export type CommitId = string;

/** A remote the clone knows, by name and fetch URL. */
export interface RemoteUrl {
  readonly name: string;
  readonly url: string;
}

export type GitRef =
  | { readonly kind: "local"; readonly ref: string; readonly branch: string }
  | { readonly kind: "tracking"; readonly ref: string }
  | { readonly kind: "other"; readonly ref: string };

export type TrackingBranch =
  | { readonly kind: "mapped"; readonly remote: string; readonly branch: string }
  | { readonly kind: "unmapped" }
  | { readonly kind: "unconfirmed" };

export type BranchTracking =
  | { readonly kind: "unconfigured" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "configured"; readonly remote: string; readonly upstreamBranch?: string };

export interface GitPort {
  /** The commit a revision names, or null when it names none. */
  resolve(revision: string): Promise<CommitId | null>;
  /** Resolve the symbolic ref a revision names. A raw object id has no symbolic ref. */
  symbolicRef(revision: string): Promise<GitRef | null>;
  /** Read a local branch's remote and configured upstream name. */
  branchTracking(branch: string): Promise<BranchTracking>;
  /** The unique remote and source branch mapped to a tracking ref by fetch configuration. */
  trackingBranch(ref: string): Promise<TrackingBranch>;
  /** Whether a revision names a commit at all, without resolving it to one. */
  exists(revision: string): Promise<boolean>;
  /** The best common ancestor, null for unrelated history, or a failure to read it. */
  mergeBase(a: CommitId, b: CommitId): Promise<CommitId | null | Failure<"git.merge_base">>;
  /** Per-file added and removed lines from `base` to `head`, renames followed. */
  changedFiles(base: CommitId, head: CommitId): Promise<readonly FileChange[] | Failure>;
  /** The lines one file's change touches, on each side. */
  changedLines(base: CommitId, head: CommitId, path: string): Promise<ChangedLines | Failure<"git.diff_failed">>;
  /** The zero-context hunks of one file change, with ranges on both sides. */
  diffHunks(base: CommitId, head: CommitId, change: FileChange): Promise<readonly DiffHunk[] | Failure>;
  /** A committed file, optionally refused before content is read when it exceeds maxBytes. */
  readFile(commit: CommitId, path: string, maxBytes?: number): Promise<string | null | Failure>;
  /** Every tracked path of the working tree, or null when the index cannot be read. */
  trackedFiles(): Promise<readonly string[] | null>;
  /** The branch HEAD is on, or null when it is detached. */
  currentBranch(): Promise<string | null>;
  remotes(): Promise<readonly RemoteUrl[]>;
  /** What the clone cannot answer: a shallow clone lacks history, a partial clone lacks objects. */
  limits(): Promise<{ readonly shallow: boolean; readonly partial: boolean }>;
}

export type GitReadPort = Pick<GitPort, "mergeBase" | "trackedFiles">;

export interface SymbolGitPort extends Pick<GitPort, "mergeBase" | "changedLines"> {
  /** Presence of each pinned commit, with a distinct failure for an unreadable batch. */
  commits(ids: readonly CommitId[]): Promise<ReadonlyMap<CommitId, boolean> | Failure<"git.show_failed">>;
  /** The object ID at an exact commit and path, or null when Git reports it absent. */
  blobId(commit: CommitId, path: string): Promise<CommitId | null | Failure<"git.show_failed">>;
  blobs(ids: readonly CommitId[]): Promise<ReadonlyMap<CommitId, string | Failure<"git.show_failed">> | Failure<"git.show_failed">>;
}

export type NumstatEvidence =
  | { readonly changes: readonly FileChange[]; readonly ambiguous: ReadonlySet<string> }
  | { readonly exitCode: number; readonly detail: string };

export interface NumstatGitPort {
  numstat(range: string, ignoreWhitespace: boolean): Promise<NumstatEvidence>;
}

/** Git reads needed to pin a range and identify its pull request branch. */
export type GitIdentityPort = Pick<GitPort, "resolve" | "symbolicRef" | "branchTracking" | "trackingBranch" | "remotes">;

/** Git reads needed to place source hunks against an outline. */
export type HunkGitPort = Pick<GitPort, "diffHunks" | "readFile">;

export interface TargetIdentifierGitPort {
  /** Pinned tree files that contain any requested literal, before whole-word filtering. */
  targetCandidatePaths(commit: CommitId, symbols: readonly string[]): Promise<readonly string[] | Failure>;
  /** Decode a regular pinned blob, or identify it as binary from its bytes. */
  readTargetText(commit: CommitId, path: string, maxBytes: number): Promise<string | { readonly binary: true } | Failure>;
}

export interface GitContributor {
  readonly commit: CommitId;
  readonly name: string;
  readonly bot: boolean;
}

export interface ContributionGitPort extends Pick<GitPort, "readFile"> {
  shallowHistory(): Promise<boolean | Failure>;
  /** Text hunks from the pinned base to the tracked working file used by the lexical scan. */
  workingHunks(base: CommitId, path: string, previousPath?: string): Promise<readonly DiffHunk[] | Failure>;
  workingRenames(base: CommitId): Promise<ReadonlyMap<string, string> | Failure>;
  /** Candidate introductions returned by Git's rename-following path history. */
  fileIntroductions(base: CommitId, path: string, limit: number): Promise<readonly GitContributor[] | Failure>;
  /** Attribution at base-file coordinates after ignoring the listed commits. */
  blameLines(base: CommitId, path: string, lines: readonly number[], ignored: readonly CommitId[]): Promise<ReadonlyMap<number, GitContributor | null> | Failure>;
}

/** One commit on the target's first-parent history that changed the path. */
export interface PathHistoryEntry {
  readonly commit: CommitId;
  readonly firstParent: CommitId | null;
  readonly pullRequest: number | null;
}

export interface TargetGitPort extends Pick<HunkGitPort, "diffHunks"> {
  /** A regular file as byte-preserving text for line comparison, or null for an absent path. */
  readComparableFile(commit: CommitId, path: string, maxBytes?: number): Promise<string | null | Failure>;
  /** At most limit first-parent path changes, most recent first. */
  recentPathHistory(commit: CommitId, file: FileChange, limit: number): Promise<readonly PathHistoryEntry[] | Failure>;
}

export interface TargetHistory {
  readonly entries: readonly { readonly commit: CommitId; readonly sharedFiles: readonly string[] }[];
  readonly scanLimited: boolean;
}

export interface MergedHistoryGit {
  history(base: CommitId, target: CommitId, paths: readonly string[]): Promise<TargetHistory | Failure>;
  hasIntegrationCommit(base: CommitId, target: CommitId, source: CommitId, integration: CommitId): Promise<boolean | Failure>;
}

/** One commit in the bounded target sample. Invalid path text makes its whole path set unknown. */
export interface CoChangeCommit {
  readonly commit: CommitId;
  readonly merge: boolean;
  readonly paths: readonly string[] | null;
}

export interface CoChangeGit {
  /** At most one extra commit is returned to establish whether the window was capped. */
  sample(target: CommitId, limit: number, maxBytes: number, timeoutMs: number): Promise<readonly CoChangeCommit[] | Failure>;
}
