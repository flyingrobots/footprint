import { parseArgs } from "./args.ts";
import type { GhRepository } from "./ports/gh.ts";
import { mergeUnavailable, notRun, type MergeResult } from "./merge.ts";
import { sharedFiles } from "./overlap.ts";
import type { MergePair } from "./ports/merge-batch.ts";
import type { ListedPullRequest, PullsResult } from "./pulls.ts";
import { FULL_COMMIT } from "./remote.ts";
import { pullStack } from "./stack.ts";
import { edgeKey, type Failure } from "./symbols.ts";

export const BOARD_PULL_LIMIT = 24;
export const BOARD_PAIR_BUDGET = 36;

type BoardOptions = { readonly pairBudget: number; readonly fetch: boolean } | Failure;

export function boardOptions(argv: readonly string[]): BoardOptions {
  const parsed = parseArgs(argv, ["--pair-budget"], ["--no-fetch"]);
  if (!parsed.ok) return { code: "usage.board_arguments", reason: parsed.problem };
  if (parsed.positionals.length > 0) return { code: "usage.board_arguments", reason: "The board command takes no positional arguments." };
  const supplied = parsed.flags["--pair-budget"];
  const pairBudget = supplied === undefined ? BOARD_PAIR_BUDGET : Number(supplied);
  if (supplied !== undefined && (!/^\d+$/.test(supplied) || !Number.isSafeInteger(pairBudget) || pairBudget > BOARD_PAIR_BUDGET)) {
    return { code: "usage.board_budget", reason: `--pair-budget must be an integer from 0 through ${BOARD_PAIR_BUDGET}.` };
  }
  return { pairBudget, fetch: parsed.flags["--no-fetch"] === undefined };
}

export interface BoardPull {
  readonly number: number;
  readonly title: string;
  readonly base: string | null;
  readonly head: string | null;
  readonly revisions: "confirmed" | "unconfirmed";
  readonly stack: { readonly below: readonly number[]; readonly status: "observed" | "unknown" } | null;
}

export interface BoardPair {
  readonly left: number;
  readonly right: number;
  readonly paths: { readonly shared: readonly string[] } | Failure;
  readonly merge: MergeResult;
}

export interface IntegrationBoard {
  readonly repository: GhRepository | null;
  readonly evaluatedAt: string;
  readonly listing: { readonly limit: number; readonly incomplete: boolean; readonly unavailable: Failure | null };
  readonly openListings: { readonly initial: readonly number[] | null; readonly confirmation: readonly number[] | null };
  readonly pulls: readonly BoardPull[];
  readonly pairBudget: number;
  readonly compared: number;
  readonly pairs: readonly BoardPair[];
  readonly groups: readonly (readonly number[])[];
  readonly ungrouped: readonly number[];
}

type BoardMerges = { mergeMany(pairs: readonly MergePair[]): Promise<readonly MergeResult[]> };

function sameBranches(first: ListedPullRequest | undefined, latest: ListedPullRequest): boolean {
  return first !== undefined && first.baseBranch === latest.baseBranch && first.headBranch === latest.headBranch &&
    first.crossRepository === latest.crossRepository;
}

function pinned(value: string | undefined): string | null {
  return value !== undefined && FULL_COMMIT.test(value) ? value : null;
}

function waveGroups(pulls: readonly BoardPull[], pairs: readonly BoardPair[]): Pick<IntegrationBoard, "groups" | "ungrouped"> {
  const knownIndependent = new Set(pairs.flatMap(({ left, right, paths, merge }) =>
    "shared" in paths && paths.shared.length === 0 && merge.result === "clean" ? [edgeKey(left, right)] : [],
  ));
  const byNumber = new Map(pulls.map((pull) => [pull.number, pull]));
  const groups: number[][] = [];
  const placed = new Map<number, number>();
  let pending = pulls.filter(({ revisions }) => revisions === "confirmed");
  while (pending.length > 0) {
    const delayed: BoardPull[] = [];
    for (const pull of pending) {
      const parent = pull.stack?.below[0];
      const parentGroup = parent === undefined ? -1 : placed.get(parent);
      if (parentGroup === undefined) {
        delayed.push(pull);
        continue;
      }
      const compatible = pull.stack?.status === "observed"
        ? groups.findIndex((group, index) => index > parentGroup && group.every((number) =>
          byNumber.get(number)?.stack?.status === "observed" && knownIndependent.has(edgeKey(number, pull.number))))
        : -1;
      if (compatible < 0) {
        placed.set(pull.number, groups.length);
        groups.push([pull.number]);
      } else {
        groups[compatible]?.push(pull.number);
        placed.set(pull.number, compatible);
      }
    }
    if (delayed.length === pending.length) break;
    pending = delayed;
  }
  return { groups, ungrouped: pulls.flatMap(({ number }) => placed.has(number) ? [] : [number]) };
}

export async function readIntegrationBoard(
  merges: BoardMerges, pulls: PullsResult, repository: GhRepository | null, evaluatedAt: string,
  pairBudget: number = BOARD_PAIR_BUDGET,
): Promise<IntegrationBoard> {
  if ("code" in pulls) {
    return {
      repository, evaluatedAt, listing: { limit: BOARD_PULL_LIMIT, incomplete: true, unavailable: pulls },
      openListings: { initial: null, confirmation: null },
      pulls: [], pairBudget, compared: 0, pairs: [], groups: [], ungrouped: [],
    };
  }

  const first = new Map(pulls.pullRequests.map((pull) => [pull.number, pull]));
  const latest = new Map((pulls.branchSnapshot ?? []).map((pull) => [pull.number, pull]));
  const numbers = [...new Set([...first.keys(), ...latest.keys()])].sort((a, b) => a - b);
  const topologyIncomplete = pulls.branchSnapshot === null || first.size >= pulls.limit || latest.size >= pulls.limit ||
    first.size !== latest.size || [...latest.values()].some((row) => !sameBranches(first.get(row.number), row));
  const rows = numbers.flatMap((number): BoardPull[] => {
    const initial = first.get(number);
    const observed = latest.get(number);
    const row = observed ?? initial;
    if (row === undefined) return [];
    const base = pinned(row.baseCommit);
    const head = pinned(row.headCommit);
    const confirmed = base !== null && head !== null && observed !== undefined && initial !== undefined &&
      initial.headMoved !== true && initial.baseCommit === base && initial.headCommit === head && sameBranches(initial, observed);
    return [{ number, title: row.title, base, head, revisions: confirmed ? "confirmed" : "unconfirmed", stack: null }];
  });
  const observedRows = new Map(rows.map((row) => [row.number, row]));
  const boardPulls: BoardPull[] = rows.map((row) => {
    if (row.revisions !== "confirmed") return row;
    const stack = pullStack([...latest.values()], row.number, topologyIncomplete);
    if (stack === null || stack.cycleAt !== null) return { ...row, stack: { below: [], status: "unknown" } };
    const parents: number[] = [];
    let descendant = row;
    for (const number of stack.below) {
      const parent = observedRows.get(number);
      if (parent?.revisions !== "confirmed" || parent.head !== descendant.base) {
        return { ...row, stack: { below: parents, status: "unknown" } };
      }
      parents.push(number);
      descendant = parent;
    }
    return { ...row, stack: { below: parents, status: stack.base?.match === "none" ? "observed" : "unknown" } };
  });

  const queue: MergePair[] = [];
  const pending: { readonly pair: BoardPair; readonly work?: number }[] = [];
  for (const [index, left] of boardPulls.entries()) {
    for (const right of boardPulls.slice(index + 1)) {
      const pair = { left: left.number, right: right.number };
      if (left.revisions !== "confirmed" || right.revisions !== "confirmed" || left.head === null || right.head === null) {
        pending.push({ pair: {
          ...pair, paths: { code: "board.revisions_unconfirmed", reason: "A PR’s base or head could not be confirmed across listings." },
          merge: notRun("The compared heads could not be confirmed."),
        } });
        continue;
      }
      if (queue.length >= pairBudget) {
        pending.push({ pair: {
          ...pair, paths: { code: "board.pair_budget", reason: "The pair comparison budget was spent." },
          merge: mergeUnavailable("merge.budget_spent", "The pair comparison budget was spent."),
        } });
        continue;
      }
      const a = first.get(left.number)?.files;
      const b = first.get(right.number)?.files;
      const paths = a === undefined || a === null || b === undefined || b === null
        ? { code: "board.paths_unavailable", reason: "GitHub did not supply both file lists." }
        : { shared: sharedFiles(a, b) };
      const work = queue.push({
        a: { pr: left.number, commit: left.head }, b: { pr: right.number, commit: right.head },
      }) - 1;
      pending.push({ work, pair: { ...pair, paths, merge: notRun("Git did not return this merge check.") } });
    }
  }
  const results = queue.length === 0 ? [] : await merges.mergeMany(queue);
  const pairs = pending.map(({ pair, work }) => work === undefined ? pair : { ...pair, merge: results[work] ?? pair.merge });
  return {
    repository, evaluatedAt,
    listing: {
      limit: pulls.limit,
      incomplete: topologyIncomplete || boardPulls.some(({ revisions }) => revisions !== "confirmed"),
      unavailable: pulls.branchSnapshot === null
        ? { code: "board.confirmation_unavailable", reason: "GitHub did not supply the confirmation listing." }
        : null,
    },
    openListings: { initial: [...first.keys()], confirmation: pulls.branchSnapshot === null ? null : [...latest.keys()] },
    pulls: boardPulls, pairBudget, compared: queue.length, pairs, ...waveGroups(boardPulls, pairs),
  };
}
