// GitHub, through gh. The adapter (flyingrobots/footprint#107) runs gh and decodes its JSON into
// these types; it encodes a comment body on the way out. An answer it cannot decode is a failure
// with a code (gh.response_invalid unless a code already names the case), never a throw.
import type { PullComment } from "../comment.ts";
import type { ListedPullRequest, PullsFailure } from "../pulls.ts";
import type { Remote } from "../remote.ts";
import type { Failure } from "../symbols.ts";
import type { CommitId } from "./git.ts";

/** A comment as GitHub stored it. */
export interface WrittenComment {
  readonly id: number;
  readonly url: string;
}

/** A gh call that failed, and the remedy to give when the general one would be wrong. */
export interface GhFailure extends Failure {
  readonly remedy?: string;
}

/** The repository gh lists pull requests from. */
export interface GhRepository {
  readonly nameWithOwner: string;
  readonly url: string;
}

export interface AddedPullLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

export interface GhPort {
  /** The gh that answers, as the steps and remedies name it. */
  readonly location: string;
  /** One listing of the open pull requests of the repository the clone belongs to, at most `limit`. */
  openPullRequests(limit: number): Promise<readonly ListedPullRequest[] | PullsFailure>;
  /** The paths a pull request changes, or null when gh could not list them. */
  changedFiles(pullRequest: number): Promise<readonly string[] | null>;
  addedLines(pullRequest: number, maxBytes: number): Promise<readonly AddedPullLine[] | Failure>;
  /** The repository gh lists pull requests from, as owner/name and its clone URL. */
  repository(): Promise<GhRepository | Failure>;
  /** Commit contents and compares over the API, for heads that are not local; bounded per run. */
  readonly remote: Remote;
  rateLimit(): Failure | null;
  /** The login gh is authenticated as. */
  login(): Promise<string | GhFailure>;
  headCommit(pullRequest: number): Promise<CommitId | GhFailure>;
  comments(pullRequest: number): Promise<readonly PullComment[] | GhFailure>;
  commentBody(id: number): Promise<string | GhFailure>;
  createComment(pullRequest: number, body: string): Promise<WrittenComment | GhFailure>;
  updateComment(id: number, body: string): Promise<WrittenComment | GhFailure>;
}
