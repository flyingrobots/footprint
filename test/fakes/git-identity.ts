import type { BranchTracking, CommitId, GitIdentityPort, GitRef, RemoteUrl } from "../../src/ports/git.ts";

interface GitIdentityWorld {
  readonly commits?: Readonly<Record<string, CommitId>>;
  readonly refs?: Readonly<Record<string, GitRef>>;
  readonly tracking?: Readonly<Record<string, BranchTracking>>;
  readonly remotes?: readonly RemoteUrl[];
}

/** In-memory Git identity for matching a range against a GitHub repository. */
export function memoryGitIdentity(world: GitIdentityWorld): GitIdentityPort {
  return {
    async resolve(revision) {
      return world.commits?.[revision] ?? null;
    },
    async symbolicRef(revision) {
      return world.refs?.[revision] ?? null;
    },
    async branchTracking(branch) {
      return world.tracking?.[branch] ?? { kind: "unconfigured" };
    },
    async remotes() {
      return world.remotes ?? [];
    },
  };
}
