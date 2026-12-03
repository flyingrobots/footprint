# Often changed together

Footprint lists historical partner paths that are absent from the evaluated diff. Each pair's denominator is the number of eligible commits in the sample that changed its touched subject path. The numerator is the number of those commits that also changed the partner. For example, **8 of 10** means both paths changed in eight of the ten eligible sampled commits that changed the subject.

## Sample

The observation reads at most 256 commits reachable from the evaluated target, in Git topological order. The result records the pinned target, the first and last scanned commit, the number examined and whether the commit limit left more reachable commits outside the sample. These are commit boundaries. Commit timestamps play no role in the count.

A commit contributes each distinct path once. The scan skips merge commits and commits touching more than 32 paths before filtering. The broad-commit rule measures diff breadth. It does not infer whether a commit was mechanical. The existing file classifier excludes generated paths from both sides of every pair. Empty or generated-only commits contribute no eligible paths. Rename detection is disabled, so the path names at each historical commit are used as written. Both sides of renames in the evaluated diff are treated as separate touched names and excluded from the unchanged-partner results.

To qualify, a pair must appear in at least two sampled commits and in at least half the subject's eligible commits. Each subject has its own denominator. The independent `footprint.cochanges` 1.0.0 result includes denominators for as many as 32 touched paths and up to eight qualifying partners per subject. Subjects are selected by path order. Partners are ordered by descending shared count and then by path. The record counts rows omitted at these limits. The fold can show fewer rows than the machine result.

## Availability

The reader stops a Git call after five seconds and keeps at most 1 MiB of history output. A shallow repository, an unresolved target, ambiguous changed paths, or a failed or capped history read yields unavailable evidence. If paths within the sample cannot be decoded as UTF-8, Footprint reports partial evidence and excludes those commits. The sampled window and its filtering counts remain visible. A bounded window is measured evidence for that window.

The finding describes recorded paths. It does not determine whether a partner still exists at the target or whether it should be edited.

## Initial limits

An independent Git probe read 256 commits plus one lookahead from these pinned revisions on the same machine. Times cover the Git history command and are representative observations.

| Repository and target | Output bytes | Merges in window | Non-merge commits wider than 32 paths | Elapsed |
| --- | ---: | ---: | ---: | ---: |
| Footprint `49cd47f` | 51,806 | 34 | 1 | 16.7 ms |
| Echo `d35b68a` | 150,435 | 88 | 11 | 40.8 ms |
| Wesley `4d88efd` | 43,889 | 81 | 3 | 24.1 ms |

The all-ancestor window retained more non-merge commits than a first-parent-only probe at the same window size. The measured output fit under 1 MiB in all three repositories. The width cap removed the widest commits in each sample while preserving the narrower history. The two-commit floor prevents a one-off from qualifying, and the share requirement keeps the selection relative to each subject's sample.
