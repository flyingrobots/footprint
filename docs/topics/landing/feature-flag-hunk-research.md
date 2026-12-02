# Flag names in an enclosing function

A declared flag name in an enclosing function supports the observation “flag named nearby.”
It cannot establish that a change takes effect only under one flag value. In a sample of
eleven one-line hunks across five repositories, the heuristic matched five hunks that
had no local flag-value guard. One guarded hunk had no match because its flag name
lived in a helper. This answers [#136](https://github.com/flyingrobots/footprint/issues/136)
and supplies evidence for [#137](https://github.com/flyingrobots/footprint/issues/137).

## Method

The sample used public source retrieved on 2026-12-02. For each row, we treated the source
line as a candidate hunk by changing one expression or literal without moving its enclosing
condition. These were synthetic edits of pinned source. They preserve the condition governing
whether evaluation reaches that expression. Each `git diff -U0` emitted a single one-line
replacement at the cited line. We ran the comparisons from 18:48:41 to 18:48:42 UTC.

```sh
gh api -H 'Accept: application/vnd.github.raw+json' \
  "repos/${repository}/contents/${file}?ref=${commit}" > "$original"
git diff --no-index --no-ext-diff --no-color -U0 -- "$original" "$edited"
sed -n "${first},${last}p" "$original" | rg --fixed-strings --word-regexp --quiet "$flag"
```

The matcher used the declared identifier or literal, case sensitively, over the manually
bounded enclosing function. Giving it exact function boundaries and the spelling used in
the source gives the heuristic a favorable test. We assessed each target expression by
reading its branch, including short-circuit evaluation and early returns. A branch can
depend on a flag being on or off. Evaluating the flag predicate itself can happen in either
state. The comparison concerns whether execution reaches the expression, so a flag passed
as data to an expression that runs in both states counts as either. An exception path can
be reached without resolving the flag value. No sampled code ran.

## Results

| Source | Declaration | Base line | Expression or action at the hunk | Name match | Flag value required to reach it |
| --- | --- | ---: | --- | --- | --- |
| [Kubernetes `addPod`](https://github.com/kubernetes/kubernetes/blob/95543ece9b16e17d866212c9079d7757fee5220e/pkg/scheduler/eventhandlers.go#L124-L142) | `InPlacePodVerticalScalingSchedulerPreemption` | 134 | Add an assigned pod to the cache | Yes | Either |
| Kubernetes `addPod` | Same | 137 | Test for a deferred resize after evaluating the flag | Yes | On |
| [VS Code `_readTreatment`](https://github.com/microsoft/vscode/blob/95934b214a2085ce8a42c5bba4ccdef76449021b/src/vs/workbench/contrib/chat/browser/remoteAgentHost/missionControlAvailabilityService.ts#L34-L46) | `GitHubEnvironmentsAvailabilityTreatment` | 38 | Update availability using the treatment value | Yes | Either |
| VS Code `_readTreatment` | Same | 44 | Log an exception during treatment handling | Yes | None on the exception path |
| [Kitsune `edit_settings`](https://github.com/mozilla/kitsune/blob/3d58498103f94f57a3c8f37c4701b4bd64953bb6/kitsune/users/views.py#L387-L419) | `DARK_MODE_FLAG` | 401 | Read current settings | No | Either |
| Kitsune `edit_settings` | Same | 417 | Initialize the theme setting after the helper returns true | No | On |
| [Sentry `has_notebooks_access`](https://github.com/getsentry/sentry/blob/b9faa32bd8ee0ce5ae932b7403e53995308a071a/src/sentry/notebooks/access.py#L20-L27) | `NOTEBOOKS_FEATURE` | 25 | Evaluate the flag predicate before inspecting the organization | Yes | Either |
| Sentry `has_notebooks_access` | Same | 26 | Read the organization membership property | Yes | On |
| [Superset `list`](https://github.com/apache/superset/blob/76a661e923a1ad8f9d0ed069837ec054f0d2b547/superset/views/tags.py#L45-L49) | `TAGGING_SYSTEM` | 46 | Evaluate the flag predicate | Yes | Either |
| Superset `list` | Same | 47 | Return the fallback listing | Yes | Off |
| Superset `list` | Same | 49 | Render the application template after the early return | Yes | On |

The matched hunks include four flag-dependent expressions and five expressions without a
local flag-value guard. Of the two unmatched hunks, the assignment inside Kitsune's
`if theme_enabled` depends on the flag, and the settings read does not. The
[helper](https://github.com/mozilla/kitsune/blob/3d58498103f94f57a3c8f37c4701b4bd64953bb6/kitsune/sumo/theme.py#L3-L7)
contains the declared identifier. Declaring the helper name too would match both hunks and
would still fail to distinguish their reachability.

These examples were selected to exercise different control-flow forms. They establish
counterexamples without estimating an error rate for real pull requests. Caller-only checks
and deployment configuration were outside the study. The report can name a flag found in the
function and leave guard evidence unknown.
