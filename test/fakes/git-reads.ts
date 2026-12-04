import type { GitReadPort, SymbolGitPort } from "../../src/ports/git.ts";
import type { ChangedLines, Failure } from "../../src/symbols.ts";

interface Reads {
  readonly tracked: readonly string[];
  readonly commits: ReadonlySet<string>;
  readonly mergeBases: ReadonlyMap<string, string>;
  readonly paths: ReadonlyMap<string, string>;
  readonly blobs: ReadonlyMap<string, string>;
  readonly changes: ReadonlyMap<string, ChangedLines>;
}

export function fakeGitReads(fixture: Reads): GitReadPort & SymbolGitPort {
  return {
    async trackedFiles() { return fixture.tracked; },
    async mergeBase(a, b) { return fixture.mergeBases.get(`${a} ${b}`) ?? null; },
    async commits(ids) { return new Map(ids.map((id) => [id, fixture.commits.has(id)])); },
    async blobId(commit, path) { return fixture.paths.get(`${commit}:${path}`) ?? null; },
    async blobs(ids) {
      return new Map<string, string | Failure<"git.show_failed">>(ids.map((id) => [id, fixture.blobs.get(id)
        ?? { code: "git.show_failed", reason: `git cat-file blob ${id} failed: the object is missing` }]));
    },
    async changedLines(a, b, path) {
      return fixture.changes.get(`${a} ${b} ${path}`) ?? { binary: false, hunks: 0, old: [], new: [], blank: { old: [], new: [] } };
    },
  };
}
