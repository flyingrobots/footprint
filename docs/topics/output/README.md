# Output

footprint speaks the [Parley output protocol](https://github.com/flyingrobots/parley) (spec v0.2)
through `@flyingrobots/parley-emit`. This page is the reference for what a caller receives; the
[test plan](test-plan.md) beside it is the contract ledger.

## The streams

| Stream | Carries |
| --- | --- |
| stdout | The bootstrap line, the result lines in the order described below, and the `end` line. JSON Lines, always; nothing depends on a TTY. |
| stderr | Structured `error` and `warning` lines, and nothing else. |
| receipt | `.parley/receipts/<run>.jsonl` under the working directory: the head with `argv` and the resolved interpretation (range, both commit ids, the graft setting), one `receipt.step` per decision, the file listing and the Markdown beside the result, and `end`. A record over 64 KiB is written beside it as `.parley/receipts/<run>/<seq>.json`, with a `parley.sidecar` line in the receipt naming it and carrying its SHA-256; the blast radius crosses that whenever the range moves many symbols, because its call-site lists are complete. Read the bundle, not only the `.jsonl`. |

`--human` (alias `--humanize`) prints one Markdown report on success. It opens with `# Footprint` and the first supported status. **Also found** lists other supported observations in order, and the opening identifies unavailable test and target-merge evidence. Intersecting work and Blast radius follow. What it adds appears when the export comparison finds additions or a test name occurs only on added lines for its path. Evidence, Where it changed, and Landing complete the report. Open the folds for details and numbered captions.

The status opening lists independently supported badges on one line. 📚 Docs only comes from
path classification, and 🤖 Mostly generated uses the computed generated or vendored share at
50% or above. ✨ Export additions describes the export diff and marks visibility as unverified.
🗄️ Migration and 🚢 Version file matched use Landing's measured paths. 🐣 Draft requires GitHub
to identify the evaluated pull request head as a draft. Find any matched version path in Landing.

Save the report and use `footprint comment` to update the pull request's single report and append a Changelog row. [Pull-request comment workflow](../comment/README.md).

`--max-chars <n>` (40960 to 65536, default 65536) bounds the `--human` report to `n` characters
instead of GitHub's 65536, so a caller can put something beside it; the skill uses 57344.
`--impact <file>` adds the posting agent's Impact and Data flow columns to the call-site tables of
`--human` only; no result line carries them. Both are described on
[the pull-request comment](../comment/README.md).

## The results

In a successful per-range run, composition, landing, and blast radius come first. CI test results, dependency registry evidence, configuration names, revert scenarios, and persisted-format signals follow when applicable, in that order. Credential evidence follows, then patch comparisons when available, cross-pull-request overlap, and optional co-change evidence. Read through the Parley `end` record to reach the end of the stream. Each result type has its own schema and version.

### `footprint.composition` 1.7.0

What the change touches, schema `schemas/footprint.composition.schema.json`:

| Field | Meaning |
| --- | --- |
| `range` | The git range compared, as given to `git diff` |
| `composition` | `files`, `added`, `removed`, `binaryFiles`, and `byCategory` rows that sum to the totals (the invariant under test) |
| `gut_check` | The `headline` and the `flags`, observations and never verdicts |
| `structural` | `available: false` when graft could not be resolved or failed; otherwise the counts and `breakingChanges`, which is `graft struct review`'s list (the `--human` line says so; the blast radius's `semver_impact` is `graft struct exports`'s reading, a separate measure). The section is stated, never omitted. |
| `hunk_placements` | Source-file hunks and their top-level symbol placements, with the outline calls used and the call limit |
| `markdown_placements` | Head-side heading paths for hunks in `.md` and `.markdown` files |
| `config_placements` | JSON and YAML hunk ranges and the typed values that changed under each key path |
| `test_declarations` | Literal names found on changed lines of supported test files and Rust source files, listed under `added` or `removed` with a path and line number. Reads that failed appear under `unavailable`. |
| `whitespace` | Per-file and total differences between raw and whitespace-filtered numstat. Git compares the same range with `-w --ignore-blank-lines`. Binary files are inapplicable. Path changes, increased counts, and command failures leave the affected comparison unavailable. |
| `moved_blocks` | Exact-text matches between removed and added hunk lines. Counts include each position once per side and list possible source paths with matching removals. Binaries, renames and copies are outside this comparison. The result records unavailable paths. |
| `target_containment` | The pinned target, the status, contained and unavailable paths, and introducing pull requests found in local history |
| `digest` | SHA-256 over the canonical JSON of the evidence fields above, so two runs compare with one string |

Footprint checks decoded strings in selected before-side JSON and YAML snapshots and their
existing key paths against the shared credential shapes. For text selected through a YAML alias,
it checks exact decoded strings also present in the same file at the comparison base. When an
alias changes targets, this includes a newly selected final path segment that was a mapping key
in that base file. Matched text is withheld in emitted
evidence and receipts. If different keys would get the same placeholder in a mapping, numbered
placeholders preserve each associated value and any original key using that spelling. The human
report marks the affected configuration location. The independent credential result and its
**㊙️ Possible secret** heading still describe added-line matches.

Test declaration detection applies to paths classified as test files. It scans JavaScript and
TypeScript `it`, `test` and `describe` calls with a literal first argument, Rust
`#[test]` and `proptest!` functions, and Python `def test_…` declarations.
The JavaScript and TypeScript parser identifies call expressions with literal names. Names retain source spelling inside the quotes, including escapes.
The added side uses the head path and Git line numbers. The removed side uses the base.
A declaration whose body changed on the same line can appear on both sides. Test execution
and coverage have their own evidence. The human report shows up to ten declarations and
directs readers to the receipt for omitted entries and unavailable reads. It puts test names
under **What it adds** when a name occurs only on the added side for its path or the export
comparison reports additions. Otherwise it uses **Changed test declarations**.

The target result reports `no_changes` for an empty range and `contained` when every path
has matching evidence. One measured miss sets `not_contained`, and any unmeasured paths
remain in `unavailable_files`. If evidence is missing and no measured path misses, the
status is `unavailable`. These wire fields also carry evidence about whole-file deletions.
The human report's **🔁 Added lines found on target** heading uses the added-line comparison.
It requires a complete nonempty measurement with every added line present in order per path.
The heading names the compared commits and target. The report states when there are no
added lines and lists unavailable paths. It names an introducing PR only when target history
establishes the transition for the matched additions.

Each entry in `hunk_placements.files` names the source file and, for a rename or copy, its
`previous_path`. Each text hunk carries `base` and `head` ranges with `start` and `count` from
`git diff -U0`. Line ranges start at one. A side with no changed lines has a zero count and keeps
Git's anchor, which can be zero. Placement uses the base outline for a hunk with removals,
including replacements, and the head outline for an insertion. Use `hunk_placements.base_commit`
and `head_commit` to open the exact revisions for the ranges. For `A...B`, the base is the
merge base. For `A..B`, the base is the resolved `A`. The receipt head separately records the
resolved endpoints at startup. Both placement commit IDs are null when the comparison
could not be pinned.

Placement has three outcomes. `symbol` names the single top-level symbol that encloses the
entire hunk and gives its `symbol_kind`. `outside` means the range intersects no top-level
symbol in a usable outline. `unplaced` includes a code and reason, such as a hunk crossing
a symbol boundary or a file Graft cannot outline. A file with no text changes has an empty
`hunks` array. If Git cannot supply ranges, including for a binary file, `hunks` is null
and the file has its own reason.

The placement pass uses at most 24 Graft outlines per run and records the count in
`outlines_run`. It reads at most one outline per selected file side. The composition field
is available in JSON Lines and the receipt. Rendering the placements is tracked separately.
[Where it changed issue](https://github.com/flyingrobots/footprint/issues/132)

The Markdown placement pass reads each changed document from the compared head commit.
It records `base_commit` and `head_commit`, the original Git ranges, and the head-side locations
reached by each hunk. Locations contain the heading path and the one-based line of the
heading declaration. Nested paths omit the document title when its first heading is level one.
The `new` field is true when the hunk includes added lines from the heading declaration,
including a Setext underline. A deletion with no head lines uses Git's head anchor.

The scanner recognizes document-level ATX and Setext headings. An unindented line of prose
can continue a list item. Headings inside that item stay out of the document outline.
The scanner skips fenced code, HTML
blocks and leading YAML or TOML front matter with a recognizable field and closing delimiter.
It retains the heading text as written in Markdown. A hunk can reach multiple heading paths.
The part before any heading is `outside`. Unavailable head text leaves the Git ranges and an
`unplaced` reason. A whole-file text deletion uses `git.hunk_file_deleted`. If Git cannot
provide a file's ranges, `hunks` is null with a file-level reason. Rendering is tracked separately.
[Where it changed issue](https://github.com/flyingrobots/footprint/issues/132)

The configuration placement pass reads the committed documents on both sides. Each parsed
file includes Git's original hunk ranges and the changed key paths whose declarations
or values overlap those ranges. YAML alias values also carry the source of the resolved
anchor declaration. A path uses string keys, zero-based array indexes, and tagged
`yaml_key` values for non-string scalar keys. Float keys include `yaml_type: float` to
distinguish them from integer keys with the same numeric value. A change in array length
reports the whole array at its containing path under the hunks that change its items.
Formatting and key order alone produce no edits.
A changed YAML version directive carries the value edits that the alternate YAML
version produces while reading the same document.

Each side of an edit carries its value or an explicit `absent` state. JSON-compatible
values use `kind: value` directly. Numbers that would lose precision as JSON numbers
carry their exact decimal text. A mapping or sequence containing a value that needs a
tag retains that value's tag in its entries or items. The YAML reader handles a single
document with scalar mapping keys. An unparsed document retains its ranges and reports
the affected side and reason. A file whose Git ranges are unavailable has `hunks: null`
and its own reason.

A changed string version in a recognized manifest dependency produces `dependency_bump`
on the edit and ⬆️ Dependency bump in the composition observations. The npm, pnpm, and
NuGet lockfile readers report package paths and versions. Rendering the hunk details is
tracked separately. [Where it changed issue](https://github.com/flyingrobots/footprint/issues/132)

The receipt copy of the same line also carries `files` (the listing from `git diff --numstat`) and
`markdown` (the composition's Markdown evidence, with its own caption numbering).

### `footprint.landing` 1.1.0

How the change lands, schema `schemas/footprint.landing.schema.json`. The reference for what is
read and how the guard rule is computed is [landing](../landing/README.md).

| Field | Meaning |
| --- | --- |
| `range` | The git range compared, as given to `git diff` |
| `before_merge.items` | An entry per matching before-merge rule: `migration`, `generated`, `regenerate`, or `contract`. Each carries the matching `paths` and what the rule `says`. |
| `before_merge.guards` | The changed files matching the guard rule, each with its `kind`: `migration`, `flag` or `version` |
| `before_merge.unguarded` | True when a changed file classifies as `source` and no changed file matches the guard rule. Path patterns only; an observation, never a verdict. |
| `before_merge.unguarded_because` | Always stated: the guards found, that no source file changed, or the rule that found none |
| `after_merge.read` | Every document footprint looked in — `RELEASE.md` then `AGENTS.md` — with `present` and the `headings` of its landing sections, whether or not it was there |
| `after_merge.steps` | The steps that apply, in document order; each quotes the document verbatim and cites the `file` and `heading` it was read from |
| `after_merge.declared` | True when any document declared a step. False means the fallback was stated, not that there is nothing to do. |
| `after_merge.nothing_to_do` | True when the change touches no executable surface; the statement then says "nothing to do after merge" plainly |
| `after_merge.statement` | The one plain sentence: the steps and where they came from, the stated fallback, or that there is nothing to do |
| `digest` | SHA-256 over the canonical JSON of `range`, `before_merge` and `after_merge` |

The receipt copy also carries `markdown`. Under `--human` the plan appears in **Landing**, after **Where it changed**. The guard alert stays visible above the fold.

### `footprint.blast_radius` 1.7.0

When exports are added, `exports.added_export_mentions` carries the number of matching test and
non-test lines for each added name outside its declaring file. Unreadable tracked files make
the counts partial. An unavailable scan produces no counts.

The export-surface diff and the call sites of every symbol in it, grouped by the system that
contains them, the third result line of the run, after the landing plan (`schemas/footprint.blast_radius.schema.json`). What it lists, the graft
contract the symbols come from, and why the call sites are footprint's own scan rather than
graft's, is [Blast radius](../blast-radius/README.md); these are its fields. The measured wall-time
bound for the call-site scan is stated there too, under
[Performance](../blast-radius/README.md#performance).

| Field | Meaning |
| --- | --- |
| `range` | The git range compared, as given to `git diff` |
| `exports.available` | `false` when graft could not be resolved, failed, or answered under a contract version footprint does not read |
| `exports.reason` | Present when `available` is `false`: `code` — one of `graft.not_resolved`, `graft.exports_failed`, `graft.output_unreadable`, `graft.schema_mismatch`, `range.unresolved` — and a `detail` to act on. The section is stated, never omitted. |
| `exports.base`, `exports.head` | The refs passed to graft: the merge base for a three-dot range, the given base otherwise |
| `target_identifier_matches` | Whole-word matches in the pinned target tree after complete added-line evidence. Includes the target commit, an optional GitHub repository for links, matches grouped by name, and scan limits or unavailable evidence. |
| `contributions` | Git history at the pinned merge base. Each file carries `file_author` and rows with a working-tree `line`, its `base_line`, and the last `contributor`. An unavailable history carries the reason. |
| `exports.added`, `exports.removed`, `exports.signature_changed` | The symbols, each with `symbol` and `file`, plus `kind` and `signature` when graft reported them, and `previous_signature` on a signature change. Sorted by file then symbol, so the digest follows the surface rather than graft's ordering. |
| `<symbol>.call_sites` | Where that symbol's name occurs as a whole word in the tracked, non-binary files of the working tree: one entry per line, ordered by file then line. Each carries `file`, `line`, the `system` containing it, its `mitigation` and the `mitigation_basis` that derived it. Empty means the scan found none — a symbol nothing references is listed, never dropped. Absent means no scan ran, which `call_site_scan.reason` states. |
| `<symbol>.call_site_counts` | Observed matching lines split between files classified as `test` and all other scanned files. Contains `test` and `non_test`, including explicit zeros. Their sum equals the length of `call_sites`. Declaring files follow the same classifier. |
| `exports.call_site_systems` | The grouping, with the rule named on it: `rule` is `workspace_package_or_path_prefix` when a package was resolved and `path_prefix` otherwise. `rule_detail` and `mitigation_rule` state the rules in words, `unassigned` is the literal `(unassigned)`, and `systems` lists each system with its `call_sites` count, ordered by name with the unassigned group last. The counts sum to `counts.call_sites`. Present exactly when the scan ran. |
| `exports.call_site_systems.unavailable_workspace_manifests` | Paths and reasons for tracked workspace manifests the run could not use. The list is present when there was an unavailable manifest. |
| `exports.call_site_scan` | How the call sites were found: `method` is always `identifier_scan`, with `files_scanned` and `files_skipped` (`binary`, `unreadable`). `available: false` carries a `reason` — `scan.not_run` or `scan.ls_files_failed` — and then no symbol carries `call_sites` at all. |
| `exports.counts` | `added`, `removed`, `signature_changed` — the lengths of those three lists — and `call_sites`, their call sites added up, present only when the scan ran |
| `exports.semver_impact` | graft's own judgement, verbatim; `null` when it reported none. footprint derives no semver impact. |
| `exports.contract` | The graft CLI contract that answered: `graft.cli.struct_exports` 1.0.0 |
| `unanalysed_languages` | Changed source files in languages footprint does not recognise as one graft's grammars can parse, grouped by extension with a count. Present and empty when every changed file was in a supported language — never omitted. Independent of `exports`: a parse failure in a *supported* language is never counted here, because this is extension-only and does not depend on whether graft ran or what it returned. |
| `codeowners` | Ownership declarations from the pinned left endpoint. `available` includes the selected `source`, `base_commit` and one `files` row per unique matching file. Empty `owners` means the rules assigned no declared owner. `missing` means no file was found. `unavailable` carries a reason. |
| `digest` | SHA-256 over the canonical JSON of `range`, `exports`, `unanalysed_languages` and `codeowners` when present |

Every `symbol`, `kind` and `signature` is graft's, passed through unchanged. The `call_sites` are
footprint's own conservative whole-word identifier scan — `grep -w`'s boundary, a letter, digit or
underscore in any script, over `git ls-files` — so they count the declaration itself and a mention in a comment, a string or
prose, and they miss dynamic dispatch and a re-export under another name. Both limits are printed
under the list in the `--human` section. The receipt copy carries the `markdown` of this section.

The blast-radius section of `--human` carries an `Identifier matches` column split by file classification on the symbol table and, below
it, one Markdown table per system — `| Symbol | Call site | Mitigation |` — in the same order as
`call_site_systems.systems`. Inside a system it spells out up to twenty call sites per symbol and
names the remainder in a sentence under the table, because the result line carries every one of
them, a pull-request comment should not be buried by a symbol with four hundred, and a row with
nothing in its mitigation cell is exactly the padded row flyingrobots/footprint#11 forbids. A
symbol with no call site at all is in no system and so in no table; it is stated under them
instead, because leaving it out would read as a symbol that was never looked up.

### `footprint.test_results` 1.0.0

Use `--ci-checks <app-id>:<base-check-id>:<head-check-id>` to compare repository CI results.
Each value is a positive GitHub ID. Pass `-` in place of one check ID when that check is unavailable.
For `base...head`, the compared base is the merge base. For `base..head`, it is the named base.
The JSON Lines result records both commits, the evidence sources, each test's observations,
the comparison outcome, and any limitations.

Use a dedicated GitHub App that the repository operator trusts to publish CI test evidence.
Select the app and check IDs from trusted configuration outside the proposed change. The App must
attach each check to the actual checked-out revision and verify job and shard attribution before
publishing. Footprint uses the check's App ID and commit from GitHub, then requires the supplied
checkout in the payload to equal that commit. A check attached to a synthetic merge commit remains
evidence for that synthetic commit. [GitHub check runs](https://docs.github.com/en/rest/checks/runs).

The completed check's `output.summary` is a JSON object with `version: 1`, the full
`checkedOutCommit`, the CI `run` identifier, and a nonempty `jobs` array. Each job has a
`job` identifier, positive `attempt` number, a `context`, and a `result`. The context contains
`target`, `suite`, `shard`, ordered `options` and `matrix` entries with `name` and `value`.
For `result.state: "results"`, each entry in `cases` gives its `name`, ordered `parameters`
and chronological `outcomes` from `passed`, `failed` and `skipped`. For an unavailable job,
set `state` to `missing-artifact`, `cancelled`, `setup-failed`, `absent-shard` or `unreadable`.
Include expected shards with unavailable evidence so completed shards remain interpretable.

Footprint pairs the same test name and parameters within the same target, suite, shard, options
and matrix. It compares the highest recorded attempt for that context and the last invocation
of the test in that attempt. Earlier observations remain visible. An unavailable or ambiguous
latest attempt leaves the comparison unpaired. A pass at base and failure at head describes
what CI observed for those commits. The structured result retains rows beyond the Markdown
display budget.

When an added-line credential finding also occurs in CI metadata, the report uses distinct labels
for withheld text within that evaluation. A withheld checkout or expected commit ID is represented
by null in the structured result. The remaining attributable evidence stays available.

### `footprint.dependency_registry` 1.0.0

Emitted when the pinned manifest comparison identifies changed direct dependencies or unreadable manifests.
Each package carries its manifest, lockfile, requested constraint, exact locked version when known,
observations from public registry responses, and limitations. Each observation identifies the endpoint
URL and response field. The digest covers the range, package records and unavailable manifest paths.

The supported lockfiles are `package-lock.json`, `npm-shrinkwrap.json`, `pnpm-lock.yaml`,
`Cargo.lock`, and `uv.lock`. The report follows a dependency to the public registry only when the
lock identifies an exact release. Pinned private npm routing prevents a public lookup.
An npm shrinkwrap takes precedence over a package lock in the same directory. Registry requests share the [32-read allowance for remote evidence](../overlap/README.md#remote-reads).
`--no-registry` preserves the pinned dependency comparison and skips public registry requests.

### `footprint.configuration_names` 1.0.0

Emitted when a supported literal configuration read or flag definition appears on an added source
line, or when the scan has a stated limitation. Each name carries its added file and line, its
novelty relative to the pinned base, and other tracked text paths with whole-word mentions at the
pinned head. A missing base or mention observation remains explicit.

The source patterns cover `process.env.NAME`, `Bun.env.NAME`, `std::env::var("NAME")`,
`os.getenv("NAME")`, `os.environ["NAME"]`, and long flags in recognized Commander, Clap and argparse
definitions. For example, Commander accepts the long alias in `-p, --port <value>`. The scan skips
computed names, indirect reads, JavaScript template literals and JSX expressions. The result
contains names and locations only.

### `footprint.revert_scenarios` 1.0.0

When Footprint identifies the open subject pull request or receives `--target`, this result
records the pinned target and subject commits, the target-alone checkpoint, and one checkpoint
per proposed wave that contains other pull requests. Each checkpoint carries their numbers and the result of a
text merge. Conflicts include paths. A failed or bounded forward integration identifies
excluded pull requests and leaves dependent checkpoints unavailable.

Footprint subtracts the simulated subject integration from the target and from each cumulative
wave. The scratch merge uses the integrated subject as its explicit ancestor and the pinned
pre-integration target as the inverse side. If open pull request evidence is unavailable, an
explicit target still permits the baseline simulation. The fallback records why waves are missing.

### `footprint.persisted_formats` 1.0.0

The result records one row per measured hunk with an observed signal. Schema and migration path
matches name the changed path on the applicable side. For lexical candidates, the result names
the changed type, side, and whole-word locations in decoder or recovery contexts in that pinned
tree. The scan excludes declaration spans, test files, fixture or fuzz directories, and Rust
items with explicit `#[test]` or `#[cfg(test)]` attributes and modules with `#![cfg(test)]`.

The two signals come from [the persisted-format study](../../research/persisted-format-signals.md).
They indicate where to inspect the change. A claim about persistence or decoder behavior
requires evidence from the producer or consumer. The result reports scan limitations alongside
the measured evidence.

### `footprint.credential_evidence` 1.0.0

Footprint checks added head lines from pinned zero-context Git hunks against `@flyingrobots/secret-shapes` 0.1.0. A finding records the destination path, head line, and matched detector. Each detector appears once per line. Paths that themselves match a supported shape are withheld in this result.

The schema is `schemas/footprint.credential_evidence.schema.json`. `base_commit` and `head_commit` identify the comparison. `scanned_lines` counts the added text lines actually checked, `binary_files` counts skipped binaries, and `unavailable` gives the reason for each unreadable or unverified path. The file read limit is 2 MiB. Footprint checks a single line at a time and does not scan removed lines, unchanged text, or earlier history. Zero matches apply to the measured scope and supported shapes.

The human report can place **㊙️ Possible secret** immediately after the higher-priority **🔁 Added lines found on target** observation in the status order. The structured result and its receipt carry only locations and detector names. If an added-line match also occurs in another result, report section, or diagnostic, Footprint replaces the captured value there before writing it. The digest describes the evidence as emitted.

Footprint measures the pinned range before Parley records the invocation, so Parley can withhold a measured value that also occurs in the raw arguments or receipt location. Git still reads the actual revision. In structured evidence, a commit identity withheld for this reason appears as null where the existing schema permits it. Footprint uses Ajv and `ajv-formats` to validate changed records and receipt copies against their shipped schemas. Parley’s built-in subset does not handle the local references, uniqueness rules, or URI and date formats those schemas use. When a record cannot represent the withheld value within its schema, Footprint leaves out the record and emits `credential_evidence.result_withheld` with its result type.

### `footprint.patch_comparisons` 1.0.0

This result reports whitespace-insensitive patch matches with other open PRs. Git’s `patch-id --stable` can match changes that differ in whitespace inside a string. That mode supports a patch match under its normalization rule.

Commit matches list pairs of commit IDs. Git compares each commit against its first parent. Complete patch comparisons cover the evaluated subject range and each peer’s pinned head against its merge base with the observed base tip. A commit match can survive in history after a revert. A complete match can exist when separate commits were regrouped.

The wire result pins each compared range, gives the commit-patch coverage on both sides, and records each unavailable comparison by PR or commit. A skipped or incomplete comparison remains qualified in the human report. The comparison considers at most eight peers, reads at most twelve historical commits per range, and accepts at most 256 KiB per patch. It uses the existing scratch fetch allowance for missing peer heads and honors `--no-fetch`.

See [Git patch ID modes](https://git-scm.com/docs/git-patch-id) for the normalization rule.

### `footprint.overlap` 2.10.0

The overlap result follows the blast radius and any applicable additional results. Its schema is
`footprint.overlap` 2.10.0
(`schemas/footprint.overlap.schema.json`). What it means and how the waves are built is
[the overlap reference](../overlap/README.md); this is the field list.

| Field | Meaning |
| --- | --- |
| `range` | The Git range whose files were compared with open and merged pull requests |
| `linked_issues` | Issues linked by the evaluated and intersecting pull requests. Each entry gives the resolved repository, number, state, source pull requests and any declared `blocked_by` entries. Failed or bounded reads are explicit. |
| `new_uses` | Bounded added-line matches for removed or re-signed export names. Includes the request and accepted-byte limits, fully scanned PR numbers, hit locations, named limitations, and the confirmed wave subject when available. |
| `pull_timeline` | GitHub opening and merge times for intersecting pull requests, the saved evaluation time for open bars, stack parents, and any unavailable dates. |
| `issue_mentions` | Open issue searches for changed paths and exported names. Each term reports GitHub's candidate count, verified issue matches and any search limitation. Common symbol terms report candidate counts. |
| `pull_contacts` | GitHub authors and requested reviewers for intersecting PRs, alongside the declared CODEOWNERS of shared files at the pinned base. Missing evidence is shown explicitly. |
| `overlap.available` | `false` when `gh` could not answer; the section is stated, never omitted |
| `overlap.summary` | The plain statement, present in both cases: the counts, that there is no overlap, or the limitation |
| `overlap.code`, `overlap.reason` | Only when `available: false`: the stable code and `gh`'s own message |
| `overlap.self` | Open PR matching the range commit. A unique same-repository branch breaks commit ties or supplies a match when there is no commit match. Overlap uses the lowest number if several candidates still match |
| `overlap.stack` | Open PR ancestors in `below`, nearest first, and descendants in `above` as `{number, parent}`. The terminal `base` gives the branch and whether its open PR match is `none`, `ambiguous`, or `unconfirmed`. `cycleAt` is the first repeated PR in a cycle. `aboveUnconfirmed` records a listed branch target whose parent remains unconfirmed. `truncated` describes the second listing. `stack` is null when the latest listing does not uniquely identify the evaluated PR |
| `overlap.openPullRequests`, `limit`, `truncated` | How many open pull requests were listed, the `gh pr list --limit` used, and whether the list came back at it |
| `overlap.overlapping` | Open pull requests changing a file this change changes: `number`, `title`, `isDraft`, `sharedFiles`, `symbolLevel` with this change as side `a`, and `merge`, git merge-tree on this change's head and that pull request's. Ascending by number |
| `overlap.conflicts` | One edge per pair of open pull requests sharing a file: `a`, `b`, `sharedFiles`, a `reason` naming them, `symbolLevel`, and `merge`, git merge-tree on the two heads |
| `…symbolLevel` | `level` (`symbol-disjoint`, `symbol-overlapping` or `undetermined`) and one entry per shared file: `path`, `level`, each side's `a` and `b` as `{symbols, outside}`, `shared` when overlapping, `github` (`["a"]`, `["b"]` or both) naming the sides read over the GitHub API because their commits are not in the clone, and `code` and `reason` when undetermined. See [the overlap reference](../overlap/README.md#the-symbol-level) |
| `…merge` | `result`: `clean`; `conflicted` with the conflicted `paths`; or `unavailable` with a `code` and a `reason`. See [the overlap reference](../overlap/README.md#merge-results) |
| `overlap.baseMerge` | A `merge`: git merge-tree on this change's head and its base's tip |
| `overlap.mergeAnalysis` | `fetch` (false with `--no-fetch`), `mergesRun`, `mergeBudget`, `mergeTimeoutMs`, `fetched`, `fetchBudget` and `fetchTimeoutMs`: how the merges and the read-only fetches of missing heads were bounded |
| `overlap.waves` | The proposed merge order: `wave` and its `pullRequests`. Two that share a file are in different waves when their merge is `conflicted`, may share one when it is `clean`, and otherwise share one only when the edge is symbol-disjoint. An added-line name match separates the confirmed, uniquely identified evaluated PR from an eligible peer. Stack prerequisites take precedence |
| `overlap.symbolAnalysis` | `outlinesRun`, `outlineBudget` and `outlineTimeoutMs`: how many graft outline calls the symbol level took, the most a run may take, and the timeout on each; `remoteCalls`, `remoteBudget` and `remoteTimeoutMs` the same for the read-only `gh api` calls that read a pull request not in the clone |
| `overlap.undetermined` | Open pull requests whose files `gh` would not report, kept out of the graph and the waves rather than assumed disjoint |
| `merged_since_base` | Pinned `merge_base` and `target_commit`, the supplied `target_ref`, the GitHub `repository` and `target_branch` when identified, and `pull_requests` with their `number`, `base_branch`, `integration_commit` and `shared_files`. Incomplete evidence includes `reason` |
| `digest` | SHA-256 over the canonical JSON of all the semantic fields |

With `merged_since_base.status` of `complete`, all relevant first-parent candidates were
checked within the stated budget. `partial` preserves verified rows and explains where
coverage stopped or a read failed. `unavailable` describes an unresolved range or an
unavailable tool. An empty array accompanied by a limitation does not establish that
no merged pull request shared a path.

`isDraft` is an observation, like every flag footprint emits. The receipt copy of this line also
carries `markdown` for **Intersecting work**.

Unlike the composition, this result is **live state**: it depends on which pull requests are open
right now, not on the two commits being compared. Two runs with the same `inv` can carry different
overlap, and the `digest` is what moves when they do.

The JSON Lines result order follows evaluation. The Markdown report follows reading order and numbers its captions across the assembled report. Receipt fragments number captions within each result.

### Draft badge attribution

The Draft badge uses an exact head match from the latest GitHub listing. If the evaluated range identifies a branch in that repository, the matching PR must also agree with that branch or its configured upstream. A detached checkout can still use an unambiguous exact head match.

### Sources in the human report

The folded Sources appendix pairs each displayed caption with the command or computation behind
it. Caption numbers follow the final reading order. When the size limit removes a table, its
citation is removed too. Omitted rows are available in the corresponding result record. A detector
that could only measure part of its input states that limitation separately.

### The size of the `--human` report

GitHub rejects a comment body over **65536 characters**, and the report is one comment, so
`--human` is bounded to that in total (flyingrobots/footprint#51). The JSON Lines records and the
receipt are not bounded and carry every row; only the Markdown is cut, and every cut says how much
it left out. Nothing is dropped silently.

| Section | What is cut | How |
| --- | --- | --- |
| Composition | Hunk placements and file rows, and the paths graft labels `formatting` | Up to 200 placement and file rows and 20 formatting paths. The report gives the omitted row counts. The receipt carries the full measured placements and paths. At most 16384 characters for the section. |
| Blast radius, `Exported symbols` | Table rows | 100 rows, signature-changed and removed before added, then `N more exported symbols omitted` |
| Blast radius, `Call sites by system` | Rows of each system's table, the summary table, and the names of symbols with no call site | 100 rows per system, rows whose mitigation is not `None needed` first, then `N more call sites in this system omitted (K of them with a mitigation other than None needed)`; the `…and N more for <symbol>` remainder notes name at most 10 symbols per system and count the rest together |
| Overlap | Pull requests, conflicts, waves, and the files one pull request shares | 50 of each and 10 shared files, then `N more pull requests omitted`, `and N more files`; at most 8192 characters for the section |
| Landing | Items and steps | 50 of each, then `N more steps omitted` naming the files to read them in; at most 8192 characters for the section |

Past those starting limits the blast radius is held to what the other sections leave of 65536:
while it is over, the larger of its two tables has its limit halved and it is rendered again. The
same input gives the same text. The overlap section's 8192 characters are reserved, not measured,
because it is rendered after the blast radius; a report with no overlapping pull request leaves
most of that unused.

**Summarised, not listed.** A symbol with more than **50** call sites in all systems together is
not given a row per site. One `Symbols with more than 50 call sites` table gives its total, its
count in each system, and how many of its sites carry a mitigation other than `None needed`. The
reason is the names: a field of a JSON Schema file, or of any config file graft parses, is an
exported symbol called `type` or `id`, and the whole-word scan finds it in every file that uses the
word. footprint still scans for those names and still records every site; it reports and does not
judge which names are worth scanning. The per-symbol cap of 20 rows in one system still applies
below the threshold.

**Last resort.** Each section is also clamped to its own budget (composition 16384, landing 8192, overlap 8192, blast radius the rest), so the total cannot exceed 65536 whatever the input: text still over its budget after every list was cut to nothing is cut again at a line boundary, any `<details>` it left open is closed, and the end says `N characters of <section> omitted`.

## On-demand integration board

Run `footprint board --human` from a clone with GitHub CLI access to the repository. The board links each observed open PR and identifies the evaluated base and head, the evaluation time, and which comparisons were skipped. It publishes no GitHub content.

To compare a local branch named `board` with `HEAD`, run `footprint refs/heads/board --human`. The qualified ref selects the per-range report.

Each listing requests up to 24 open PRs. File and merge checks use matching base and head observations across the two listings. The board uses at most 36 pair slots in PR-number order. Use `--pair-budget <n>` to select a lower limit, including zero, or `--no-fetch` to restrict Git's merge checks to objects already available in the clone or Footprint scratch repository.

Rows use the same file-overlap and Git text-merge operations as the per-PR report. Stack links use reported branch metadata with a pinned child base equal to its parent's head. A group shares only observed non-overlapping paths and clean text-merge checks. Group numbers give display order, with verified stack links shown separately. An unavailable pair cannot place two PRs into the same group.

Omit `--human` for the independent `footprint.integration_board` 1.0.0 result. It contains all listed pairs, including those omitted from the human display. The existing per-PR result types are unchanged.

## Identity

Every line carries the run id. The bootstrap line and the receipt head also carry `inv`, the
identity of the question: SHA-256 over the tool name and version, the command, and the resolved
interpretation, which is the range after the default base is applied, **both ends as commit ids**,
and the `FOOTPRINT_GRAFT` setting, and `--max-chars` and `--impact` when they are given. footprint
declares no file input but the `--impact` file, whose bytes then enter `inv` through
`receipt.inputs`, because the subject matter is the two commits rather than files on disk; the
commit ids are its content addresses, so the same `inv` means the same comparison of the same
trees, and a new commit on either end changes it.
What `inv` does not cover: which graft version answered, so a structural section can differ under
one `inv` when graft is upgraded; which pull requests were open, so the overlap result can differ
under one `inv` as pull requests open and land; and the state of the **working tree**, which the
call-site scan reads, so two runs under one `inv` can carry different `footprint.blast_radius`
digests if the checkout moved between them while the two commits did not. Resolving the range costs two `git rev-parse` calls before the
bootstrap line is written; that is the only work done before it. The derivation is the writer's, documented in
`@flyingrobots/parley-emit`'s README.

## Errors

| Code | When | Exit |
| --- | --- | --- |
| `base.not_found` | No base given and none of `origin/main`, `origin/master`, `main`, `master` exists | 2 |
| `git.diff_failed` | `git diff --numstat` exited non-zero; `problem` carries git's message | 2 |
| `args.invalid` | An unknown flag, a flag without its value, more than one range, or `--max-chars` outside 40960 to 65536 | 2 |
| `impact.invalid` | The `--impact` file could not be read, or a line of it is not an entry; `problem` names the line | 2 |
| `uncaught.exception` | A defect in footprint; `detail.stack` is in the receipt | 2 |

### Stated limitations

A limitation is not an error: the run succeeds and the result says what it could not establish.
`structural.available` is false when graft could not be resolved or its review could not be read,
and `exports.available` is false with a stated `reason` when graft could not answer the
export-surface question. `exports.call_site_scan.available` is false, with its own reason, when the
call sites could not be looked for — and then no symbol carries `call_sites` at all, so a scan that
did not run is never read as one that found nothing. `overlap.available` is false for one of these,
and `overlap.code` says which:

| `overlap.code` | When |
| --- | --- |
| `gh.not_found` | `gh` is not installed or not on PATH |
| `gh.unauthenticated` | `gh` said it is not logged in, or GitHub answered 401 |
| `gh.rate_limited` | `gh` said the API rate limit was hit |
| `gh.no_remote` | No GitHub remote to ask about, or not a git repository |
| `gh.list_failed` | `gh pr list` failed for another reason; `reason` carries its message |
| `gh.list_unreadable` | `gh pr list --json` returned output footprint could not read |

### Warnings

| Code | When | Exit |
| --- | --- | --- |
| `graft.review_failed` | graft resolved but its review could not be read: it failed, answered with something unreadable, or did not answer within 60 seconds and was stopped (flyingrobots/footprint#100); the problem says which. `structural.available` is false | 0 |
| `graft.exports_failed` | graft resolved but the export surface could not be read; `exports.available` is false with the reason on the result. graft being absent entirely is not a warning — it is the `graft.not_resolved` reason and a step saying so | 0 |
| `gh.unauthenticated`, `gh.rate_limited`, `gh.no_remote`, `gh.list_failed`, `gh.list_unreadable` | `gh` resolved but could not list the open pull requests; `overlap.available` is false. No warning when `gh` is simply absent — that is not a failure of anything footprint ran | 0 |
| `gh.diff_failed` | GitHub did not provide a complete changed-file list for some pull requests; they are in `overlap.undetermined` | 0 |
| `gh.list_truncated` | The pull-request list came back at the limit, so there may be more than were considered | 0 |
| `symbols.cleanup_failed` | The temporary directory the graft outlines were written to could not be removed; the symbol levels already computed are kept | 0 |
| `symbols.analysis_failed` | The symbol-level comparison threw. Every edge is file-level, with `symbols.not_analysed` on each shared file. A graft or git failure on one file is not this warning; it is that file's `undetermined` code | 0 |
| `callsites.scan_failed` | The call-site scan could not list the tracked files; `exports.call_site_scan.available` is false with its reason and no symbol carries `call_sites` | 0 |
| `impact.unmatched` | An `--impact` entry matches no call-site row of the range: a typo, or an entry written for an earlier head | 0 |

The `comment` command's errors and warnings are listed on [the pull-request comment](../comment/README.md).

## Discovery

`footprint --help` and `footprint --schema` are runs too: they bootstrap, write a receipt, emit
`command` lines and the schemas footprint can emit, and close with `end`. `--help` describes the
default command, `footprint`, and carries `footprint.composition` 1.7.0, `footprint.landing`
1.1.0, `footprint.blast_radius` 1.7.0, `footprint.overlap` 2.10.0, `parley.error` 2.0.0 and
`parley.startup.failed` 1.0.0, in that order. `footprint comment --help` describes the `comment`
command and carries `footprint.comment` 1.0.0, `parley.error` 2.0.0 and `parley.startup.failed`
1.0.0. `--schema` describes both commands and adds
every protocol schema the writer itself emits.

## Exit status

`0` success, `2` a structured error was reported, `3` no writable receipt location (one
`startup.failed` line on stderr), `4` the output or receipt could not be written. Spec §3.4.

**Arguments are checked after the bootstrap line** (spec §3.2), in the command's handler. A usage
error, such as an unknown flag, a second range or an out-of-range `--max-chars`, is therefore a
command error: one `parley.error` line with code `args.invalid`, exit `2`, and a complete receipt
whose `end` records the failure. It is never exit `3`.

## Retention and hygiene

Fifty receipts per location; the oldest bundles beyond that are deleted at the start of a run and
the deletion is recorded as a step. `.parley/.gitignore` is created with `*` on first use and never
overwritten, so the receipts stay out of the repository.
