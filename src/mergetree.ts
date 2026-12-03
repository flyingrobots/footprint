// Compatibility for callers of the scratch merge runner. Implementations live behind the ports.
export { defaultCacheDir, isPartialClone, mergeRunner, ownedScratch, SCRATCH_MARKER, type MergeOptions, type MergeRunner } from "./adapters/git/merge-runner.ts";
export { fetchConfigEnv, redactUrl } from "./adapters/fetch/git.ts";
export { fetchSourceFor, notRun, pullSide, type MergeAnalysis, type MergeResult, type MergeUnavailableCode, type Side } from "./merge.ts";
