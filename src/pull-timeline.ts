export interface PullLifetime {
  readonly number: number;
  readonly title: string;
  readonly group: "stack" | "open" | "merged";
  readonly openedAt: string;
  readonly mergedAt: string | null;
  readonly parent?: number;
}

export interface PullTimeline {
  readonly evaluatedAt: string;
  readonly pulls: readonly PullLifetime[];
  readonly unavailable: readonly number[];
}

export function pullTimelineChart(_timeline: PullTimeline, _limit: number): string {
  return "";
}
