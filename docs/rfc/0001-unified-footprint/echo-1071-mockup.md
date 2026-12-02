# Footprint

## 🔁 Merged into `main`

Echo #1071 merged on 2026-11-30 at 13:16:57 UTC. Its merge commit is in the observed target history. Later edits changed the text in both architecture documents.

**Also found** · 🥊 Historical-head conflict with #974

📚 Docs only · 🚢 Release

**3 files, +427/−49** · The release badge in this draft comes from the version-path rule matching `CHANGELOG.md`. [Echo #1071](https://github.com/flyingrobots/echo/pull/1071).

Evaluated on 2026-12-02 at 08:34:14 UTC for the RFC replay. Historical base `2e11d01a2e6cdf5e61f2e004a25ac607b2d5afa6`. Evaluated head `d0f9c2839af19130821b345614c00b5b80f582ab`. Observed target `1aac89b8f831047137cfc10c0c2dbba7ec8a0b18`. [Run evidence](echo-1071-evidence.md).

## Merge order and intersecting work

Six of seven open PRs shared at least one path with this historical change. GitHub did not return the changed paths for #1029.

> [!IMPORTANT]
> The historical head and #974's sampled head conflict in a text merge, including in `CHANGELOG.md`. Echo #1071 has already landed. The comparison concerns those two heads.

<details>
<summary>Table 1 names the shared files and text-merge results, and Figure 1 shows when the changes were open.</summary>

| Open Echo PR | Shared paths | Text merge with #1071's historical head |
| --- | --- | --- |
| [#974](https://github.com/flyingrobots/echo/pull/974) | `CHANGELOG.md` | Conflicted |
| [#1190](https://github.com/flyingrobots/echo/pull/1190) | `CHANGELOG.md`, `docs/architecture/one-admission-path.md` | Clean |
| [#1193](https://github.com/flyingrobots/echo/pull/1193) | `CHANGELOG.md` | Clean |
| [#1199](https://github.com/flyingrobots/echo/pull/1199) | `CHANGELOG.md` | Clean |
| [#1202](https://github.com/flyingrobots/echo/pull/1202) | `CHANGELOG.md`, `docs/architecture/one-admission-path.md` | Clean |
| [#1204](https://github.com/flyingrobots/echo/pull/1204) | All three changed paths in Table 2 | Clean |
| [#1029](https://github.com/flyingrobots/echo/pull/1029) | Unavailable | Unavailable |

_Table 1. Shared-path evidence at evaluation time. Graft could not compare the shared Markdown files by symbol. The text-merge result is a separate Git observation._

```mermaid
gantt
    dateFormat YYYY-MM-DD HH:mm:ss
    axisFormat %b %d
    todayMarker off
    section Sampled change
    Echo #1071 :done, sample, 2026-11-30 11:16:46, 2026-11-30 13:16:57
    Merged :milestone, landed, 2026-11-30 13:16:57, 0d
    section Open shared-path work
    Echo #974 :active, echo974, 2026-11-10 14:41:49, 2026-12-02 08:34:14
    Echo #1190 :active, echo1190, 2026-12-01 02:30:38, 2026-12-02 08:34:14
    Echo #1193 :active, echo1193, 2026-12-01 03:12:35, 2026-12-02 08:34:14
    Echo #1199 :active, echo1199, 2026-12-01 04:07:26, 2026-12-02 08:34:14
    Echo #1202 :active, echo1202, 2026-12-01 04:17:37, 2026-12-02 08:34:14
    Echo #1204 :active, echo1204, 2026-12-01 04:25:43, 2026-12-02 08:34:14
```

_Figure 1. The sampled PR opened and merged on 2026-11-30. The six confirmed shared-path PRs opened on 2026-11-10 or 2026-12-01 and are drawn through the UTC evaluation time._

The confirmed intersecting PRs list `flyingrobots` as author and have no requested reviewers in the snapshot. The observed target's `CODEOWNERS` resolves the shared paths to `flyingrobots`. The sampled PR closed [Echo issue #1051](https://github.com/flyingrobots/echo/issues/1051).

</details>

The table records intersections visible during the replay. There is no landing order for the sampled PR, which is already merged.

## Blast radius

Graft's export-surface comparison found zero added, removed, or signature-changed exported symbols. That leaves the architecture text itself as the surface to review. There are no changed-export call sites to annotate.

## What it adds

The architecture document adds a section on how the bound `U` is computed and carried. The decisions log adds the corresponding `Bound U` entry. [Historical PR diff](https://github.com/flyingrobots/echo/pull/1071/files).

## Evidence

The diff contains documentation only. Graft reported no structural symbol changes. This replay did not execute Echo's tests or run proposed guard, credential, or contract detectors.

## Where it changed

The prototype places added lines with the headings at the historical head and removed lines with the headings at the merge base.

<details>
<summary>Table 2 places the Markdown changes under their level-two headings.</summary>

| File | Heading | Added | Removed |
| --- | --- | ---: | ---: |
| `CHANGELOG.md` | Unreleased | 10 | 0 |
| `docs/architecture/one-admission-path-decisions.md` | Bound U | 14 | 0 |
| `docs/architecture/one-admission-path.md` | B8. Risks and limits | 11 | 11 |
| `docs/architecture/one-admission-path.md` | The scalar semantic budget (O7) | 30 | 30 |
| `docs/architecture/one-admission-path.md` | Bounded-read program variant | 1 | 1 |
| `docs/architecture/one-admission-path.md` | Validation outcome matrix | 7 | 7 |
| `docs/architecture/one-admission-path.md` | The bound `U`: computation and carriage | 354 | 0 |

_Table 2. Changed lines by Markdown section. The new computation and carriage section has the most added lines._

</details>

The placement rows add up to the measured file totals.

## Landing

The landing scan found no source change that would trigger its guard rule. It found a version-path match on `CHANGELOG.md` and no repository-declared after-merge steps for this documentation-only change.

## Appendix. Sources

The figures and tables carry both historical diff evidence and live observations sampled during the replay.

<details>
<summary>Table 3 identifies the source of each numbered item.</summary>

| Item | Shows | Computed by |
| --- | --- | --- |
| Table 1 | Open shared paths and historical-head text merges | `footprint.overlap` 2.3.0, from GitHub's open PR file lists and scratch `git merge-tree` |
| Figure 1 | Open and merge timestamps of intersecting PRs | `gh pr list`, `gh pr view` and the replay evaluation time |
| Table 2 | Added and removed lines under headings | `git diff --unified=0` and Markdown headings from the two compared trees. Totals checked with `git diff --numstat` |
| Table 3 | Evidence source for each numbered item | RFC prototype source mapping |
| Table 4 | Replay entry | Exact range and measured composition from the run, with the RFC author's reason and remarks |

_Table 3. The sources used in the replay. The Markdown placement and timeline are prototype computations over Git and GitHub data._

</details>

The [run evidence](echo-1071-evidence.md) records the exact inputs and the differences between the released CLI, the checkout and this mockup.

## Changelog

This is the first local replay for the RFC.

| UTC | Head | Change | Reason | Remarks |
| --- | --- | --- | --- | --- |
| 2026-12-02 08:34:14 | `d0f9c28` | 3 files, +427/−49 | RFC layout replay | #1029's changed paths were unavailable. |

_Table 4. The mock Changelog entry for the evaluated historical head._

This entry belongs to the RFC preview.
