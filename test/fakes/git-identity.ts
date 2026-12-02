import type { BranchTracking, CommitId, GitIdentityPort, GitRef, RemoteBranch, RemoteUrl } from "../../src/ports/git.ts";

interface GitIdentityWorld {
  readonly commits?: Readonly<Record<string, CommitId>>;
  readonly refs?: Readonly<Record<string, GitRef>>;
  readonly tracking?: Readonly<Record<string, BranchTracking>>;
  readonly trackingBranches?: Readonly<Record<string, RemoteBranch>>;
  readonly remotes?: readonly RemoteUrl[];
}

/** In-memory Git identity for matching a range against a GitHub repository. */
export function memoryGitIdentity(world: GitIdentityWorld): GitIdentityPort {
  const commits = new Map(Object.entries(world.commits ?? {}));
  const refs = new Map(Object.entries(world.refs ?? {}));
  const tracking = new Map(Object.entries(world.tracking ?? {}));
  const trackingBranches = new Map(Object.entries(world.trackingBranches ?? {}));
  return {
    async resolve(revision) {
      return commits.get(revision) ?? null;
    },
    async symbolicRef(revision) {
      return refs.get(revision) ?? null;
    },
    async branchTracking(branch) {
      return tracking.get(branch) ?? { kind: "unconfigured" };
    },
    async trackingBranch(ref) {
      return trackingBranches.get(ref) ?? null;
    },
    async remotes() {
      return world.remotes ?? [];
    },
  };
}
