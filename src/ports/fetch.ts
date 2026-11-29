// Making a pull request head local in the scratch repository: network transport, kept apart from
// repository plumbing. The adapter (flyingrobots/footprint#105) keeps the clone's credentials,
// runs no hook, and redacts URLs.
import type { Failure } from "../symbols.ts";
import type { CommitId } from "./git.ts";

export interface FetchPort {
  /** Fetch a pull request's head commit; null once it is local. */
  fetchHead(pullRequest: number, expected: CommitId): Promise<Failure | null>;
}
