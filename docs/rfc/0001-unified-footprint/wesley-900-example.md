# Footprint

## 🦶 Treads lightly

The posted evidence surfaced no higher-priority status for this PR. Test results and target mergeability were unavailable in this replay.

✨ Export additions (crate-private) · 🚢 Version file matched

**SDL errors gain file, line, and column on stderr.** A schema error names the schema input, and an operation error names the operation input. Usage errors still exit with status 2. Other errors still exit with status 1. *Code reading.*

**Start here** · [CLI wiring](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L86) and [error formatting](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L59)\
**Scope** · 7 files, +426/−116 · 4 source, 2 test, 1 docs\
**Open PRs** · No shared paths with the 5 other open PRs checked\
**Evaluated head** · `938f89fdc1b965b97b831a9c01b728a1df5ebe53` · Evaluation time unavailable in the source report · Formal review of [Wesley #900](https://github.com/flyingrobots/wesley/pull/900)

## Intersecting work

The scan found no shared path between #900 and the five other open PRs. #900 links to [Wesley #871, SDL parse error location](https://github.com/flyingrobots/wesley/issues/871).

<details>
<summary>See the three proposed waves for overlap among other PRs</summary>

| Wave | Pull requests |
| --- | --- |
| 1 | #894, #898, #899 |
| 2 | #895 |
| 3 | #896 |

_Table 1. The posted waves for other PRs. The original first wave also contained #900, whose overlap is reported above._

The edges are #894–#895, #894–#896, and #895–#896. Each pair shares `Cargo.lock`. Graft has no grammar for that file, so each symbol comparison is undetermined. The planner separated those pairs using file-level overlap. These edges do not establish a landing dependency for #900.

</details>

## Blast radius

Graft's export scan reported 3 additions, 0 removals, and 0 signature changes. It classified the change as `minor`. All three additions use Rust's `pub(crate)` visibility. Footprint counted 123 whole-word identifier matches in 386 scanned files.

<details>
<summary>See the three identifiers, grouped locations, and the code reading</summary>

| Identifier | Matches | Locations |
| --- | ---: | --- |
| `at_input_path` · function | 19 | `wesley-cli/src/main.rs` [7](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L7), [91](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L91), [283](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L283), [295](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L295), [315](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L315), [328](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L328), [330](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L330), [363](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L363), [365](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L365), [386](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L386), [388](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L388), [409](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L409), [411](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L411), [436](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L436), [438](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L438), [477](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L477), [479](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L479), [482](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L482). Definition in `error.rs` at [33](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L33). |
| `CliError` · enum | 97 | The posted report grouped all 97 under `crates/`. Its location rule counted 89 outside the declaring file and outside files classified as tests. [Definition](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L10). |
| `SchemaSdlInput` · struct | 7 | `wesley-cli/src/main.rs` [12](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L12), [1341](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1341), [1360](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1360), [1364](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1364), [1381](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1381), [1385](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1385). Definition in `schema_sdl_input.rs` at [6](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/schema_sdl_input.rs#L6). |

_Table 2. Identifier matches grouped by symbol and file. The 97 `CliError` locations are available in the original result data._

The recorded helper signature is `at_input_path(path: &Path, error: WesleyError): CliError`. The listing includes imports, definitions, and other whole-word matches.

**Code reading from the posted review**

- **`at_input_path`.** CLI and manifest paths travel with `WesleyError` into `CliError::AtInputPath`, which main prints. Some commands also label lowering failures. Successful runs use the same formatter outputs.
- **`CliError`.** The enum moved to its own crate-private module. The new variant carries the owned path and original error to the formatter. Matches include annotations and unchanged variants.
- **`SchemaSdlInput`.** The diff command pairs each filesystem or Git input buffer with a display path before lowering. For revision input, the displayed spelling can differ from the Git object lookup.

</details>

The counts show where to inspect the names. The behavior notes describe the code paths the reviewer read.

## What it adds

The change adds a diagnostic path label and seven named test declarations.

<details>
<summary>See the CLI, parser, and formatter test declarations</summary>

| Area | Tests added |
| --- | --- |
| CLI | [schema_commands_report_parse_error_file_line_and_column](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/tests/schema_parse_location.rs#L7) · [operation_selections_attribute_parse_error_to_operation_file](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/tests/schema_parse_location.rs#L83) |
| Core parser | [missing_field_colon_parse_error_keeps_line_and_column](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/tests/parse_location.rs#L6) · [parse_error_column_counts_utf8_characters_not_bytes](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/tests/parse_location.rs#L37) · [parse_error_line_advances_past_blank_lines](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/tests/parse_location.rs#L53) |
| Core formatter | [parse_error_display_includes_line_and_column](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/src/domain/error.rs#L97) · [parse_error_display_without_location_keeps_prefix](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/src/domain/error.rs#L108) |

_Table 3. Added test declarations found in the pinned diff, including two unit tests in a source file._

</details>

The tests describe the intended diagnostics. Their execution results are unavailable in this replay.

## Evidence

Graft's structural review found changes in 4 files, with 8 symbols added, 5 removed, 1 changed, and 0 files labelled formatting-only. All four changed source files use a language supported by the structural scan.

<details>
<summary>See composition totals for source, tests, and docs</summary>

| Kind | Files | Added | Removed | Share of changed lines |
| --- | ---: | ---: | ---: | ---: |
| Source | 4 | 229 | 116 | 63.7% |
| Test | 2 | 196 | 0 | 36.2% |
| Docs | 1 | 1 | 0 | 0.2% |
| **Total** | **7** | **426** | **116** | **100%** |

_Table 4. Composition from Git line counts, with independently rounded category shares._

</details>

The structural review and the export scan count different surfaces. The replay used the posted scan. It has no per-test results, per-hunk guard analysis, or credential scan.

## Where it changed

Start with the two CLI files. `main.rs` wires the paths into command errors, and `error.rs` owns the formatter and exit codes.

<details>
<summary>See all seven changed files and selected locations in the evaluated head</summary>

| File | Where | Added | Removed |
| --- | --- | ---: | ---: |
| `wesley-cli/src/main.rs` | [normalize](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L86) · [schema](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L269) · [emit](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L348) · [operation](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L458) · [diff input reader](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/main.rs#L1339). Also imports and removal of the inline error implementation. | 60 | 115 |
| `wesley-cli/src/error.rs` | New module with [CliError](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L10), [at_input_path](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L33), and [Display](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/error.rs#L59). | 120 | 0 |
| `wesley-cli/src/schema_sdl_input.rs` | New [SchemaSdlInput](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/src/schema_sdl_input.rs#L6) struct. | 9 | 0 |
| `wesley-core/src/domain/error.rs` | [WesleyError](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/src/domain/error.rs#L8) · [format_parse_error](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/src/domain/error.rs#L37) · [formatter tests](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/src/domain/error.rs#L93). | 40 | 1 |
| `wesley-cli/tests/schema_parse_location.rs` | New [CLI diagnostic tests](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-cli/tests/schema_parse_location.rs#L7). | 133 | 0 |
| `wesley-core/tests/parse_location.rs` | New [parser location tests](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/crates/wesley-core/tests/parse_location.rs#L6). | 63 | 0 |
| `CHANGELOG.md` | [Unreleased → Fixed](https://github.com/flyingrobots/wesley/blob/938f89fdc1b965b97b831a9c01b728a1df5ebe53/CHANGELOG.md#L35). | 1 | 0 |

_Table 5. Changed files with selected review links. The line counts apply to each whole file in the evaluated diff._

</details>

The links point to the evaluated commit so the evidence stays stable as the branch moves.

## Landing

`CHANGELOG.md` is the one path that matched the version-file rule. `RELEASE.md` has no steps under **3. Publish**. `AGENTS.md` declares no release or landing section.

## Appendix. Sources

The overlap snapshot and graft observations come from the posted report. Test declarations, visibility, and review links were checked against the pinned diff for this preview.

<details>
<summary>See exact commit IDs, tool sources, and scan limits</summary>

**Base** · `34d1df25289aad74b7fe9ebd72324d5a4d35b8b4`\
**Head** · `938f89fdc1b965b97b831a9c01b728a1df5ebe53`

| Item | Shows | Computed by |
| --- | --- | --- |
| Table 1 | Merge waves proposed for other PRs | `gh pr list` and `gh pr diff --name-only`. Symbol placement uses zero-context diffs and graft outlines when available. The run used 0 of 24 available outline calls. Waves are a greedy first-fit proposal. |
| Table 2 | Export additions and identifier matches | Graft's `graft.cli.struct_exports` 1.0.0 and Footprint's whole-word scan of tracked non-binary working-tree files. The code reading comes from the posting agent. |
| Table 3 | Added Rust test declarations | Rust `#[test]` declarations and pinned head lines, checked against the base-to-head diff. |
| Table 4 | Composition by file kind | `git diff --numstat` and Footprint's file classifier. `graft struct review` supplies the structural counts above it. |
| Table 5 | Changed paths and review entry points | `git diff --numstat`, changed hunk ranges, and selected anchors from the evaluated head. |
| Table 6 | Evidence source for each numbered item | RFC prototype source mapping. |
| Table 7 | Publication record | Changelog in the posted report. |

_Table 6. Each numbered table's evidence source._

A name match can be a declaration, annotation, comment, string, or prose. Dynamic dispatch and renamed re-exports can escape a name scan. The original scan groups by first path segment, with a separate group for root files, which is why `CliError` totals are available at `crates/` granularity here. Its location rule excluded declaring-file and test-file matches from the outside-file count.

</details>

## Changelog

This row records the original report on Wesley #900.

| Timestamp | SHA | Change | Reason | Remarks |
| --- | --- | --- | --- | --- |
| 2026-12-02T10:23:45Z | 938f89f | First report. Seven files, +426/-116. | Formal review of Wesley #900 | The case records the diagnostic changes and the release wording to amend. |

_Table 7. The original report's first Changelog entry._
