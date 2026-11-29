// The gh adapter (flyingrobots/footprint#107): the only code that runs gh or reads its JSON.
import type { PullsFailure } from "../pulls.ts";
import type { GhPort } from "../ports/index.ts";

export interface GhCliOptions {
  readonly remoteBudget?: number;
  readonly remoteTimeoutMs?: number;
}

/** `gh` on PATH (or on `path`, when given), or null. */
export function resolveGh(path?: string): string | null {
  throw new Error(`not implemented: resolveGh(${String(path)})`);
}

/** Why gh could not answer, from what it said. */
export function classifyFailure(stderr: string, exitCode: number): PullsFailure {
  throw new Error(`not implemented: classifyFailure(${stderr}, ${exitCode})`);
}

/** gh run from `location` in `cwd`. */
export function ghCli(location: string, cwd: string, opts: GhCliOptions = {}): GhPort {
  throw new Error(`not implemented: ghCli(${location}, ${cwd}, ${JSON.stringify(opts)})`);
}
