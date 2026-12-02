import type { PullRequest } from "./overlap.ts";

type StackPull = Pick<PullRequest, "number" | "baseBranch" | "headBranch" | "crossRepository">;

interface StackBase {
  readonly branch: string;
  readonly match: "none" | "ambiguous" | "unconfirmed";
}

export interface PullStack {
  /** Ancestors in order, starting with the open pull request directly below this one. */
  readonly below: readonly number[];
  /** Descendants by distance and parent, with each branch link intact. */
  readonly above: readonly { readonly number: number; readonly parent: number }[];
  /** Listed PRs target this head branch, with their parent unconfirmed. */
  readonly aboveUnconfirmed: boolean;
  /** Whether the branch snapshot reached its listing limit. */
  readonly truncated: boolean;
  readonly base: StackBase | null;
  /** The first repeated pull request encountered while following base branches. */
  readonly cycleAt: number | null;
}

/** Read the stack from the listed branch links without consulting commit ancestry or file overlap. */
export function pullStack(prs: readonly StackPull[], self: number | null, truncated: boolean): PullStack | null {
  const start = prs.find((pull) => pull.number === self);
  if (start === undefined) return null;

  // A fork's head is a different branch, even when its name matches.
  const heads = new Map<string, StackPull | null>();
  const unknownHeads = new Set<string>();
  let hasUnnamedHead = false;
  for (const pull of prs) {
    if (pull.crossRepository === true) continue;
    if (!pull.headBranch) {
      hasUnnamedHead = true;
    } else if (pull.crossRepository === undefined) {
      unknownHeads.add(pull.headBranch);
    } else {
      heads.set(pull.headBranch, heads.has(pull.headBranch) ? null : pull);
    }
  }

  const parentFor = (branch: string): StackPull | null | undefined => {
    const match = heads.get(branch);
    return match === null || (!truncated && !hasUnnamedHead && !unknownHeads.has(branch)) ? match : undefined;
  };

  const below: number[] = [];
  const seen = new Set([start.number]);
  let cursor = start;
  let base: StackBase | null = null;
  let cycleAt: number | null = null;
  while (cursor.baseBranch) {
    const branch = cursor.baseBranch;
    const parent = parentFor(branch);
    if (parent == null) {
      const incomplete = truncated || hasUnnamedHead || unknownHeads.has(branch);
      base = { branch, match: parent === null ? "ambiguous" : incomplete ? "unconfirmed" : "none" };
      break;
    }
    if (seen.has(parent.number)) {
      cycleAt = parent.number;
      break;
    }
    below.push(parent.number);
    seen.add(parent.number);
    cursor = parent;
  }

  const children = new Map<number, number[]>();
  for (const pull of [...prs].sort((a, b) => a.number - b.number)) {
    if (pull.baseBranch === undefined) continue;
    const parent = parentFor(pull.baseBranch);
    if (parent == null) continue;
    const siblings = children.get(parent.number) ?? [];
    siblings.push(pull.number);
    children.set(parent.number, siblings);
  }

  const above: Array<{ number: number; parent: number }> = [];
  const pending = [start.number];
  for (const parent of pending) {
    for (const number of children.get(parent) ?? []) {
      if (seen.has(number)) continue;
      seen.add(number);
      above.push({ number, parent });
      pending.push(number);
    }
  }

  const startBranch = start.crossRepository === false ? start.headBranch : undefined;
  const aboveUnconfirmed = Boolean(startBranch && parentFor(startBranch)?.number !== start.number &&
    prs.some((pull) => pull.number !== self && pull.baseBranch === startBranch));
  return { below, above, aboveUnconfirmed, truncated, base, cycleAt };
}
