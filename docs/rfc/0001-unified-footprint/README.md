---
status: accepted
date: 2026-12-02
---

# RFC 0001. A unified Footprint report

Open the report with the most useful observed fact about the evaluated head. Follow it with the evidence that explains what changed, where it can affect callers, what other work intersects it, and what landing requires. Keep the same report useful when a pull request is a draft, when its head moves, and after it closes.

The maintainer accepted the [Wesley #900 example](wesley-900-example.md) on 2026-12-02 as the reference for the official `--human` format. This decision sets the layout and wording. Renderer and measurement work proceeds through the linked implementation issues.

This RFC reconciles the [imported comparison matrix](source-matrix.md) with the status and report redesign filed on 2026-12-01. The matrix is a snapshot of the 0.7.1 discussion. Its two local prototype links are recorded as portable path references. The earlier [Echo mockup](echo-1071-mockup.md) exercises the design against a merged pull request.

## Product boundary

Footprint supplies inspectable evidence. The people reviewing a change and the policies they operate make the decision. The report can say which files conflicted, which test outcomes changed, or where a name occurs. It can display an unmeasured section as unavailable and say which command or source could not answer.

The project stays independently installable. Git plumbing belongs behind the existing ports, and structural analysis consumes graft's versioned CLI contract. Keep the package's Git-native entry point, the existing `footprint` alias, independent Parley result versions, and the README's two questions about what the change touches and what else is moving. Use those questions in package and repository descriptions when they are next updated. [Working agreement](../../../AGENTS.md), [README](../../../README.md), [changelog](../../../CHANGELOG.md).

## What the report looks like

Start with one `# Footprint` title and a `##` status heading. Explain the selected observation in a sentence, list other observed statuses in the same order under **Also found**, and place independent descriptive badges on the next line when applicable. Follow with a short behavior summary attributed to its author when one is available. Put review entry points, scope, shared-path overlap, and the exact evaluated head near the top. Include UTC evaluation time and the available author or process and reason. Record the full base and head in Sources. If a live check sees the head move, put the old and new SHAs in a visible freshness notice. Refresh the report from the new head even for drafts or while checks are pending. [Head provenance (#77)](https://github.com/flyingrobots/footprint/issues/77), [report structure (#124)](https://github.com/flyingrobots/footprint/issues/124), [status heading (#126)](https://github.com/flyingrobots/footprint/issues/126), [badges (#127)](https://github.com/flyingrobots/footprint/issues/127).

| In reading order | What the reader gets |
| --- | --- |
| Status and facts | Headline finding, other findings, badges, evaluated refs, freshness, composition totals |
| Intersecting work | The evaluated PR's shared paths, confirmed conflicts, or unresolved overlap above the fold, followed by links, stack, other intersecting work, contacts and any order that applies |
| Blast radius | Changed exports and contract surfaces, test and non-test name occurrences, ownership, and clearly attributed call-site readings |
| What it adds | Newly introduced API and named tests, with line evidence |
| Evidence | Structural findings, test results when supplied, and what the run could not establish |
| Where it changed | Per-hunk source symbol, Markdown heading, or structured key with before and after values where safe to display |
| Landing | Observed migrations, release and guard evidence, and quoted repository steps; keep findings separate from instructions |
| Appendices | A Sources row per numbered figure, table, or listing, then the Changelog last |

_Table 1. Report sections in reading order. The summary and timing evidence are visible before the detailed tables._

Open and close each section with prose. Fold detail with one-sentence summaries and number tables, figures, and listings in reading order. Keep GitHub alerts outside `<details>`; use a labelled ordinary blockquote for a finding inside a fold. Report a missing path-pattern guard as a note. Reserve a warning for a named, evidenced hazard, and surface overlap that needs attention without equating an unresolved comparison with a confirmed merge conflict. [Alert calibration (#83)](https://github.com/flyingrobots/footprint/issues/83), [visible overlap (#84)](https://github.com/flyingrobots/footprint/issues/84), [Sources appendix (#125)](https://github.com/flyingrobots/footprint/issues/125).

Group identifier matches by symbol and file. Link every listed line to the commit whose contents were scanned. Consolidate identical readings within a group and preserve distinct readings, total counts, and evidence availability. Call whole-word matches **identifier matches**, and name location categories plainly. Where the report has an aggregate count, state its scope and point to the details available in the result. Keep method notes and full evidence sources in the Sources appendix. Use the composition tables for both the category totals and the file list, with the latter under **Where it changed**.

Put waves that concern other pull requests in a fold explicitly labelled as such. The opening reports the evaluated PR's own overlap. Keep the Changelog last and retain the existing one-comment identity and size bound.

## Emoji vocabulary

The [repository working agreement](../../../AGENTS.md#human-report-vocabulary) defines the status order, badge conditions, and human-only boundary. The approved Wesley example provides the chosen report wording.

The Echo replay shows the reason to distinguish target containment from a verified merge. Its merge is in the target history, and literal containment fails in both architecture documents after later editing. If a historical head conflicts with open work, attach the comparison scope to **Also found**. [Echo replay](echo-1071-evidence.md).

Keep the path-pattern guard note for #83 while the per-hunk analysis is evaluated. The latter supplies a heading only when it observes an unguarded hunk. [Path-pattern note (#83)](https://github.com/flyingrobots/footprint/issues/83) · [Per-hunk implementation (#137)](https://github.com/flyingrobots/footprint/issues/137).

## Unified feature inventory

The work falls into three slices. First render existing facts in the new shape. Then fill the evidence gaps that make the headings and sections useful. Finally evaluate features that need separate policy, operational support, or a proof of value.

| Area | Keep or reuse | Add or refine |
| --- | --- | --- |
| Composition and entry points | Git-native binary and compatibility alias on main; git `--numstat` category totals; bounded report and full results | Display facts and direct raw-count pointers to affected files. Count changed exports, external occurrences, and overlapping PRs separately. Keep an explicit stable tie order and a Sources citation. |
| Provenance and layout | One comment, UTC Changelog, measured figures, mention neutralisation on main | Full evaluated head, base and freshness; house layout, alerts and sources; verify a stale notice cannot replace a newer completed evaluation. [#77](https://github.com/flyingrobots/footprint/issues/77), [#78](https://github.com/flyingrobots/footprint/issues/78), [#83](https://github.com/flyingrobots/footprint/issues/83), [#84](https://github.com/flyingrobots/footprint/issues/84), [#121](https://github.com/flyingrobots/footprint/issues/121), [#124](https://github.com/flyingrobots/footprint/issues/124), [#125](https://github.com/flyingrobots/footprint/issues/125), [#126](https://github.com/flyingrobots/footprint/issues/126), [#127](https://github.com/flyingrobots/footprint/issues/127) |
| Hunk placement and test declarations | Changed paths and their counts | Place hunks under top-level source symbols, Markdown headings or structured keys and name added test declarations. Retain an explicit unknown placement for unrecognised or unavailable data. Separate discovery from test execution. [#128](https://github.com/flyingrobots/footprint/issues/128), [#129](https://github.com/flyingrobots/footprint/issues/129), [#130](https://github.com/flyingrobots/footprint/issues/130), [#131](https://github.com/flyingrobots/footprint/issues/131), [#132](https://github.com/flyingrobots/footprint/issues/132) |
| Blast radius and contacts | Versioned graft export comparison, tracked whole-word search, mitigation rules, and attributed Impact and Data flow | Clarify signature coverage. Partition test and non-test occurrences, group by workspace package with the existing fallback, and show file author, last relevant maintainer, and CODEOWNERS with ref provenance. Add attributed `Changes behaviour when`, `For good`, and `For bad` readings. Count canonical name occurrences, including the existing false positives. [#81](https://github.com/flyingrobots/footprint/issues/81), [#85](https://github.com/flyingrobots/footprint/issues/85), [#123](https://github.com/flyingrobots/footprint/issues/123), [#138](https://github.com/flyingrobots/footprint/issues/138), [#139](https://github.com/flyingrobots/footprint/issues/139), [#140](https://github.com/flyingrobots/footprint/issues/140) |
| Contracts, tests and guards | Path-based landing observations and repository-declared steps | Watch schema, migration, OpenAPI and configured contract paths even when signatures stay the same. Add redacted added-credential evidence, supported per-hunk guard attribution and test differences. Settle operator-selected execution and isolation before a test adapter runs PR code. Investigate gap detection before assigning a status. [#89](https://github.com/flyingrobots/footprint/issues/89), [#120](https://github.com/flyingrobots/footprint/issues/120), [#133](https://github.com/flyingrobots/footprint/issues/133), [#134](https://github.com/flyingrobots/footprint/issues/134), [#135](https://github.com/flyingrobots/footprint/issues/135), [#136](https://github.com/flyingrobots/footprint/issues/136), [#137](https://github.com/flyingrobots/footprint/issues/137) |
| Target and timeline | Shared-path and symbol intersection, bounded `git merge-tree` on main, and explicit unavailable results | Show target containment and target-ref call sites. Find cross-file added callers of removed or re-signed exports. Show stack, recent merges, linked issues and matched open issues within budgets, with author, reviewers and CODEOWNERS. Label stacking as an option and explain target and auto-merge implications where relevant. Draw a merge graph only when evidence establishes an order, and a Gantt chart when the time window and intersections are available. [#80](https://github.com/flyingrobots/footprint/issues/80), [#88](https://github.com/flyingrobots/footprint/issues/88), [#141](https://github.com/flyingrobots/footprint/issues/141), [#142](https://github.com/flyingrobots/footprint/issues/142), [#143](https://github.com/flyingrobots/footprint/issues/143), [#144](https://github.com/flyingrobots/footprint/issues/144), [#145](https://github.com/flyingrobots/footprint/issues/145), [#146](https://github.com/flyingrobots/footprint/issues/146), [#147](https://github.com/flyingrobots/footprint/issues/147), [#148](https://github.com/flyingrobots/footprint/issues/148), [#149](https://github.com/flyingrobots/footprint/issues/149) |
| Comment, CI and receipts | One update-in-place comment, owner checks, mention hygiene, bounded Changelog and read-only generation | Compare matching prior receipts to fill the Change cell, keep a first-run/explicit override path, and read back the comment body after an update. Prefer a stable GitHub App identity for team automation with ordinary GitHub edit permissions. Use one identity per repository deployment. [#86](https://github.com/flyingrobots/footprint/issues/86), [#87](https://github.com/flyingrobots/footprint/issues/87), [#99](https://github.com/flyingrobots/footprint/issues/99) |

_Table 2. Unified inventory. Main already contains the Git-native binary, mention neutralisation and scratch merge-tree evidence. The remaining items range from report presentation to new evidence sources._

Ship the report shape and source citations first. Add each new observation when its measurement and unavailable path are both testable. Keep design studies for assumption drift, hotspot history, semantic interference and prospective footprints open as research. Defer Git notes and cross-author comment adoption. Keep review verdicts, aggregate risk scores, estimated figures and prototype-specific workflow integrations outside this proposal. Use the [imported comparison matrix](source-matrix.md) for the original alternatives and rationale.

## Acceptance for the renderer

Use the [accepted Wesley example](wesley-900-example.md) to check presentation and the [Echo replay](echo-1071-mockup.md) to check historical comparisons. Test the opening against both an ordinary change and a closed change. A fixture with several observations should preserve their order and render each as plain text next to its icon. A missing data source should produce a visible limitation and leave its corresponding status, badge, or diagram absent. Each published figure should be traceable to the computation that produced it, with titles and owners treated as data and comment mentions neutralised.

For implementation, keep current result lines compatible during the presentation slice. Version every changed result schema and give each additional result type a separate message. Use the relevant result for machine-readable evidence. Test deterministic output, caption order, balanced folds, size limits, stale-head races, and readback mismatches at their respective boundaries. Verify that a report with the new title updates the existing marked comment and preserves its Changelog. The [Echo replay evidence](echo-1071-evidence.md) records the measured inputs for the closed-PR example.
