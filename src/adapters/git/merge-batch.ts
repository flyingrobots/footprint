import GitPlumbing, { ShellRunnerFactory } from "@git-stunts/plumbing";
import { z } from "zod";
import { runBounded } from "../../bounded.ts";
import type { MergeBatchPort, MergeBatchFailure } from "../../ports/merge-batch.ts";

const Answer = z.array(z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("clean") }),
  z.object({ kind: z.literal("conflicted"), paths: z.array(z.string()) }),
]));

const ErrorDetails = z.object({
  code: z.string().optional(), stderr: z.string().optional(), exitCode: z.number().optional(),
  signal: z.string().nullable().optional(),
});

function failure(error: unknown): MergeBatchFailure {
  const parsed = z.object({ message: z.string(), details: ErrorDetails.optional() }).safeParse(error);
  const detail = parsed.success ? parsed.data.details : undefined;
  return {
    code: detail?.code ?? "GIT_PROTOCOL_ERROR",
    reason: parsed.success ? parsed.data.message : "plumbing could not compare the merge batch",
    stderr: detail?.stderr ?? "",
    ...(detail?.exitCode === undefined ? {} : { exitCode: detail.exitCode }),
    ...(detail?.signal == null ? {} : { signal: detail.signal }),
  };
}

export function gitMergeBatches(cwd: string, executable: string, timeout: number, env: Record<string, string | undefined>): MergeBatchPort {
  const { sessionRunner } = ShellRunnerFactory.createPorts();
  // Plumbing owns the session lifecycle and environment, including its private Git directory.
  // Use the same executable for its version/configuration probes and for the merge session.
  const plumb = new GitPlumbing({
    cwd,
    sessionRunner: Object.assign(
      (command: Parameters<typeof sessionRunner>[0]) => sessionRunner({ ...command, command: executable }),
      { capabilities: sessionRunner.capabilities },
    ),
    async runner({ args, cwd: directory }) {
      const answer = await runBounded([executable, ...args], directory, timeout, "git merge session probe", env);
      const out = answer.ok ? answer.out : "";
      const result = answer.ok ? { code: answer.code, stderr: answer.err } : { code: 1, stderr: answer.reason };
      return { stdoutStream: new Blob([out]).stream(), exitPromise: Promise.resolve(result) };
    },
  });
  return {
    async compare(base, pairs) {
      try {
        const session = await plumb.openMergeTreeSession({ attributesFrom: base, timeout });
        try {
          const answer = Answer.safeParse(await session.mergeMany(pairs.map(({ a, b }) => ({ ours: a.commit, theirs: b.commit }))));
          if (!answer.success || answer.data.length !== pairs.length) {
            return { code: "GIT_PROTOCOL_ERROR", reason: "plumbing returned an invalid number or shape of merge answers", stderr: "" };
          }
          return answer.data.map((result) => result.kind === "clean" ? { result: "clean" } : {
            result: "conflicted", paths: [...new Set(result.paths)].sort(),
          });
        } finally {
          await session.close();
        }
      } catch (error) {
        return failure(error);
      }
    },
  };
}
