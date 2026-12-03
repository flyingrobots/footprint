import type { PatchGitPort } from "../../ports/patch.ts";

export function gitPatchReads(_cwd: string, _maxPatchBytes: number): PatchGitPort {
  const unavailable = { code: "git.patch_unavailable", reason: "Patch comparisons are unavailable." };
  return {
    patchId: async () => unavailable,
    commitRanges: async () => unavailable,
  };
}
