import { runBounded } from "../bounded.ts";

interface Ran {
  /** The exit code; "timeout" past the deadline; "failed" when git could not start or died of a signal, with `err` saying which. */
  readonly code: number | "timeout" | "failed";
  readonly out: string;
  readonly err: string;
}

/** One git call under one deadline on the process, both pipes and its process group (flyingrobots/footprint#100). */
export async function spawnGit(cmd: readonly string[], cwd: string, timeoutMs: number, env?: Record<string, string | undefined>, stdin?: string): Promise<Ran> {
  const r = await runBounded(cmd, cwd, timeoutMs, cmd.slice(0, 2).join(" "), env, undefined, stdin);
  if (r.ok) return { code: r.code, out: r.out, err: r.err };
  return { code: r.kind === "timeout" ? "timeout" : "failed", out: "", err: r.reason };
}
