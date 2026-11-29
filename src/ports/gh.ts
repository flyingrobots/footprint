// GitHub, through gh. The adapter (flyingrobots/footprint#107) runs gh and decodes its JSON into
// these types; it encodes a comment body on the way out.
import type { PullComment } from "../comment.ts";
import type { PullsResult } from "../pulls.ts";
import type { Remote } from "../remote.ts";
import type { Failure } from "../symbols.ts";
import type { CommitId } from "./git.ts";

/** A comment as GitHub stored it. */
export interface WrittenComment {
  readonly id: number;
  readonly url: string;
}

export interface GhPort {
  /** The gh that answers, as the steps and remedies name it. */
  readonly location: string;
  /** The open pull requests of the repository the clone belongs to. */
  openPullRequests(): Promise<PullsResult>;
  /** The paths a pull request changes, or null when gh could not list them. */
  changedFiles(pullRequest: number): Promise<readonly string[] | null>;
  /** The repository gh lists pull requests from, as owner/name and its clone URL. */
  repository(): Promise<{ readonly nameWithOwner: string; readonly url: string } | Failure>;
  /** Commit contents and compares over the API, for heads that are not local. */
  readonly remote: Remote;
  /** The login gh is authenticated as. */
  login(): Promise<string | Failure>;
  headCommit(pullRequest: number): Promise<CommitId | Failure>;
  comments(pullRequest: number): Promise<readonly PullComment[] | Failure>;
  createComment(pullRequest: number, body: string): Promise<WrittenComment | Failure>;
  updateComment(id: number, body: string): Promise<WrittenComment | Failure>;
}
