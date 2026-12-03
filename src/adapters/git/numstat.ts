import { $ } from "bun";
import { parseNumstat } from "../../footprint.ts";
import type { NumstatGitPort } from "../../ports/git.ts";
import { ambiguousNumstatPaths } from "./hunks.ts";

export function gitNumstat(cwd: string): NumstatGitPort {
  return {
    async numstat(range, ignoreWhitespace) {
      // Both counts use the same rename detection, diff algorithm and attribute basis.
      const filter = ignoreWhitespace ? ["-w", "--ignore-blank-lines"] : [];
      const diff = await $`git -c core.attributesFile=/dev/null -c core.bigFileThreshold=512m diff --numstat -z -M -l1000 --diff-algorithm=myers --no-relative --no-ext-diff --no-textconv --ignore-submodules=none ${filter} ${range}`.cwd(cwd).quiet().nothrow();
      if (diff.exitCode !== 0) return { exitCode: diff.exitCode, detail: diff.stderr.toString().trim() || "(no message)" };
      return { changes: parseNumstat(diff.text()), ambiguous: ambiguousNumstatPaths(diff.stdout) };
    },
  };
}
