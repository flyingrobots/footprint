// Whether pull request heads merge, answered in a scratch repository footprint owns (ADR 0001).
// The adapter (flyingrobots/footprint#105) runs plumbing's merge-tree session, which owns the
// isolation from user configuration and attributes.
export type { MergeAnalysis, MergeResult, MergeRunner as MergesPort, Side } from "../mergetree.ts";
