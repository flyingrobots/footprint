import type { DiffHunk } from "../../src/hunks.ts";
import type { CommitId, HunkGitPort } from "../../src/ports/index.ts";
import type { Failure } from "../../src/symbols.ts";

interface HunkWorld {
  readonly base: CommitId;
  readonly head: CommitId;
  readonly hunks: ReadonlyMap<string, readonly DiffHunk[] | Failure>;
  readonly files: ReadonlyMap<string, string | Failure>;
}

export function memoryHunkGit(world: HunkWorld): HunkGitPort {
  return {
    async diffHunks(base, head, change) {
      const answer = base === world.base && head === world.head ? world.hunks.get(change.path) : undefined;
      return answer ?? { code: "git.hunks_failed", reason: "The fixture does not contain the requested diff." };
    },
    async readFile(commit, path, maxBytes) {
      const content = world.files.get(`${commit}\0${path}`) ?? null;
      if (maxBytes !== undefined && typeof content === "string" && new TextEncoder().encode(content).length > maxBytes) {
        return { code: "git.hunk_content_too_large", reason: `The committed file exceeds the ${maxBytes}-byte read limit.` };
      }
      return content;
    },
  };
}
