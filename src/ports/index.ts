// footprint's ports: every IO and every external tool, in footprint's own types (AGENTS.md,
// "Architecture"; flyingrobots/footprint#103). Adapters live in src/adapters/ and are the only
// code that encodes or decodes a tool's wire format.
export type { ClockPort } from "./clock.ts";
export type { EnvironmentPort } from "./environment.ts";
export type { FetchPort } from "./fetch.ts";
export type { FileFailure, FilesPort } from "./files.ts";
export type { GhFailure, GhPort, GhRepository, WrittenComment } from "./gh.ts";
export type { BranchTracking, CommitId, ContributionGitPort, GitContributor, GitIdentityPort, GitPort, GitRef, HunkGitPort, MergedHistoryGit, PathHistoryEntry, RemoteUrl, TargetGitPort, TargetHistory, TargetIdentifierGitPort } from "./git.ts";
export type { GraftPort } from "./graft.ts";
export type { MergesPort } from "./merges.ts";
export type { FetchCounts, MergeAnalysis, MergeCounts, MergeResult, MergeUnavailableCode, Side } from "../merge.ts";
export type { CommentOutcome, FootprintResult, OutputPort, Problem, StepDetail } from "./output.ts";
export type { RandomPort } from "./random.ts";
