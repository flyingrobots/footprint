# Changelog

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versioning is
[SemVer](https://semver.org/). Pre-1.0: anything may change between minor versions.

## [Unreleased]

### Fixed

- Count hunks and files left unplaced by the outline budget so later placements stay visible. Call-site tables now name columns with no readings or unavailable contributors in one counted note. The result lines retain every record (flyingrobots/footprint#304).
- Keep multiline Markdown link reference definitions out of heading names when locating changed lines. Prose immediately after a definition can still form a heading (flyingrobots/footprint#273).
- Batch linked issues by repository and reserve reads for open issue search and other evidence within the existing 32-read allowance. The human report shows how many reads each used when evidence is missing (flyingrobots/footprint#302).
- Report direct dependency version changes in workspace members when only the shared lockfile changes. The registry check follows npm, Cargo and uv workspace declarations and pnpm lockfile importers (flyingrobots/footprint#270).

## [0.8.3] — 2026-12-07

### Fixed

- Stop opening the human report with **Conflicts** for target drift. Merged head against head, a peer that branched from an older target conflicted on paths the target changed in between, which the change never touched. A peer conflict now counts unless every conflicted path is one this change does not modify and on which the peer also conflicts with the change's base alone (flyingrobots/footprint#291). The explanation names the peer pull request and the paths that count; any paths left out as drift follow in their own sentence. The intersecting-work callout names a peer's drift-only conflict paths. Each conflicted peer with a path outside the change costs one extra merge against the base, counted in `footprint.overlap`'s `mergeAnalysis.mergesRun` and drawn from the same merge budget.
- Stop offering a waves fold in the human report's Intersecting work section when every wave holds only the pull request under review. The fold read "See Overlap among other PRs (1 wave)" and listed only "Wave 1 — #N", naming the subject itself. It still renders whenever a wave holds another pull request, and the `footprint.overlap` record's `waves` field is unchanged. Without the fold, the stack note reads "Follow the stack prerequisites." rather than pointing at file-overlap waves (flyingrobots/footprint#295).

## [0.8.2] — 2026-12-05

### Changed

- Omit optional human-report sections when completed checks have no findings. Keep incomplete evidence and its reasons visible.
- Remove blank padding before the report title and hide optional call-site columns that have no supplied readings.

## [0.8.1] — 2026-12-04

### Fixed

- Preserve leading and trailing spaces in pull request filenames when computing overlap.
- Bound GitHub subprocess time and output. Check for a saved comment after an uncertain write, and retain its link when confirmed.
- Stream call-site scans and stop reading files as soon as their binary prefix is detected.

## [0.8.0] — 2026-12-04

### Upgrade from 0.7.1

If you validate Footprint's JSON Lines, update the schema allowlist for the result types below. Dispatch records by both `_schema.id` and `_schema.version`. The `footprint.comment` result stays at 1.0.0. Install validators for the additional result types below. Consumers that assume a fixed list of types or positions should handle the additional records.

| Result type | In 0.7.1 | In 0.8.0 |
| --- | --- | --- |
| `footprint.composition` | 1.0.0 | 1.7.0 |
| `footprint.landing` | 1.0.0 | 1.1.0 |
| `footprint.blast_radius` | 1.1.0 | 1.7.0 |
| `footprint.overlap` | 2.2.0 | 2.10.0 |

_Table 1. Versions of the per-range result schemas that changed in 0.8.0._

A successful range run always emits `footprint.credential_evidence` 1.0.0. Depending on the inputs and requested evidence, the range command can also emit `footprint.cochanges`, `footprint.configuration_names`, `footprint.dependency_registry`, `footprint.patch_comparisons`, `footprint.persisted_formats`, `footprint.revert_scenarios`, and `footprint.test_results`, all at 1.0.0. The `board` command emits `footprint.integration_board` 1.0.0.

The overlap timeline can include `date-time` fields. Enable that format in validators that check formats. [Output documentation](https://github.com/flyingrobots/footprint/blob/v0.8.0/docs/topics/output/README.md) · [Date-time compatibility note](https://github.com/flyingrobots/footprint/blob/v0.8.0/docs/topics/output/date-time-compatibility.md)

### Added

- **Often changed together** (flyingrobots/footprint#161). The independent
  `footprint.cochanges` result reports per-path denominators and unchanged-partner counts from
  a bounded target-history sample.

- **Integration board listing counts** (flyingrobots/footprint#256). Show the count from the latest successful open listing and mark rows retained from only one listing.
- **On-demand integration board** (flyingrobots/footprint#163). `footprint board` reports
  pinned open PR revisions, measured path and Git merge checks, stack links, and pairs left unknown.

- **Measured report badges** (flyingrobots/footprint#127). One human-only line identifies the
  applicable composition, export, Landing and draft observations.

- **Open PR patch comparisons** (flyingrobots/footprint#162). The separate
  `footprint.patch_comparisons` result reports whitespace-insensitive stable patch matches
  for historical commit pairs and complete PR patches, with pinned inputs and comparison limits.

- **CI test result comparisons** (flyingrobots/footprint#134). Opt-in GitHub App check evidence
  records each tested revision, comparable outcomes, retries and limitations in the independent
  `footprint.test_results` result.

- **Evidence-led status heading** (flyingrobots/footprint#126). The human report opens with
  the first supported observation, lists the remainder in priority order, and states the scope
  of the added-line comparison and unavailable evidence.

- **Added credential evidence** (flyingrobots/footprint#120). `footprint.credential_evidence` 1.0.0 reports named detector matches with redacted locations and scan coverage. The human report can surface **㊙️ Possible secret**.
- **Historical configuration values** (flyingrobots/footprint#224). Withhold supported credential shapes from selected before-side JSON and YAML evidence and historical text selected through a YAML alias. Preserve hunk locations and ordinary values.
- **Retargeted YAML aliases** (flyingrobots/footprint#246). Withhold newly selected credential-shaped keys that already appear as mapping keys in the pinned base document.
- **Rebound YAML anchors** (flyingrobots/footprint#258). Apply historical-key withholding when an unchanged alias resolves elsewhere or the anchor identity is uncertain because its location is positional.

- **Computed Footprint comment changes** (flyingrobots/footprint#87). A bounded report summary
  persists with each comment and supports factual Changelog differences across runners.

- **Layout warnings** (flyingrobots/footprint#69). The human report opening identifies source
  extensions under documentation directories and tracked paths under `build/` or `out/`.

- **Whitespace-filtered line counts** (flyingrobots/footprint#166). Composition 1.7.0
  shows the difference from a second Git numstat run for each comparable file.

- **Registry evidence for changed dependencies** (flyingrobots/footprint#168). The independent
  `footprint.dependency_registry` result cites the registry's release fields and reports
  unavailable facts within the shared remote-read budget.

- **Simulated revert checkpoints** (flyingrobots/footprint#170). The independent
  `footprint.revert_scenarios` result reports a textual revert on the pinned target and after
  proposed waves, including conflicted paths and unmeasured scenarios.

- **Unchanged moved blocks** (flyingrobots/footprint#165). Composition 1.6.0 reports
  matched additions, removals and source paths within the existing diff totals.

- **Persisted-format signals** (flyingrobots/footprint#172). A separate result reports changed
  hunks in schema and migration paths and lexical decoder candidates for changed types.

- **Contract paths in landing evidence** (flyingrobots/footprint#89). Landing 1.1.0 names
  changed paths that match documented schema, protocol, OpenAPI or environment conventions.

- **New configuration names** (flyingrobots/footprint#169). The report shows literal environment
  reads and long flag definitions on added source lines, with lexical mention paths and visible scan limits.

- **Intersecting work timeline** (flyingrobots/footprint#148). The human report charts
  when intersecting pull requests were open. Overlap 2.9.0 preserves the times and the
  evaluation boundary behind the chart.

- **Export names in other open PRs’ added lines** (flyingrobots/footprint#88). Overlap 2.10.0
  records lexical matches for removed or re-signed exports, their locations and scan limits.

- **Test and non-test matches per export** (flyingrobots/footprint#81). Blast radius 1.7.0
  splits each scanned export’s lexical matching lines by file classification. Its
  `scan.ls_files_failed` description covers both command failures and unreadable index output.

- **Added exports with no other non-test mentions** (flyingrobots/footprint#173).
  Blast radius 1.6.0 reports whole-word matching lines outside the declaring file,
  with test and non-test counts and scan availability.

- **Open issues mentioning changed paths or symbols** (flyingrobots/footprint#146).
  Overlap 2.7.0 records bounded GitHub Search evidence and verified literal mentions.

- **Roles for intersecting pull requests** (flyingrobots/footprint#147). Overlap 2.8.0
  shows PR authors, requested reviewers and declared owners of shared files.

- **Issues linked by intersecting pull requests** (flyingrobots/footprint#145). Overlap
  2.6.0 records closing and textual issue references, issue state and declared dependencies.

- **Identifier matches on the pinned target** (flyingrobots/footprint#142). Blast radius
  1.5.0 adds target-tree matches after complete added-line evidence.

- **Attributed call-site behaviour readings** (flyingrobots/footprint#140). The human
  report accepts three optional `--impact` fields and credits the posting agent in Sources.

- **Call-site contribution history** (flyingrobots/footprint#139). Blast radius 1.4.0
  reports file introductions and last line contributors from Git history at the merge
  base, with names separate from declared CODEOWNERS.

- **Workspace call-site systems** (flyingrobots/footprint#138). Blast radius
  1.3.0 groups call sites by declared Cargo, npm, and pnpm workspace packages.
  Paths outside packages use their first directory.

- **Changed test declarations** (flyingrobots/footprint#131). Composition 1.5.0
  records added and removed names found in changed test files for JavaScript, TypeScript,
  Rust and Python. The human report shows a bounded list of declarations.

- **Declared CODEOWNERS for call-site files** (flyingrobots/footprint#85). Blast radius
  1.2.0 records ownership declarations from the pinned comparison base and reports when
  the chosen source is missing or unavailable.

- **Merged pull requests on the target** (flyingrobots/footprint#144). Overlap 2.5.0
  lists confirmed merged pull requests sharing paths with the candidate after the target merge
  base and reports gaps in the history or GitHub evidence.

- **Target containment** (flyingrobots/footprint#141). Composition 1.4.0 identifies
  added lines already on the target, lists the contained paths, and names their introducing
  merge pull requests where local history supports it. `--target` allows a separate integration
  target for a stacked comparison.

- **Configuration hunk key paths** (flyingrobots/footprint#130). Composition 1.3.0
  reports typed before-and-after values for JSON and YAML hunks. It preserves ranges
  when one side cannot be parsed and adds a ⬆️ Dependency bump observation for
  changed dependency versions in recognized manifests.

- **Markdown hunk headings** (flyingrobots/footprint#129). Composition 1.2.0 reports the
  compared head's heading paths for Markdown hunks and marks headings introduced by the
  hunk. It preserves outside and unplaced ranges and ignores fenced code.
- **`.markdown` file classification** (flyingrobots/footprint#129). The documentation
  extension rules now include `.markdown`, including in `spec/`. Under `skills/`, the
  extension follows the existing configuration rule for Markdown instructions.

- **Source hunk placements** (flyingrobots/footprint#128). Composition names the top-level
  symbol and kind that enclose each source hunk, or records when a hunk is outside or why it is unplaced.
  Hunks with removals use the base outline. The versioned result carries both line ranges and commit IDs in
  `footprint.composition` 1.1.0.

- **Pull request stacks** (flyingrobots/footprint#143). Intersecting work shows open pull requests
  below and above the evaluated change and names the base branch. A direct open parent adds
  ⏳ Waits on #N, and an observed stack adds 🧱 Stacked. Fork branch names, incomplete listings,
  ambiguous parents, and cycles are handled explicitly. `footprint.overlap` moves to 2.4.0.

- **A `git-footprint` binary** (flyingrobots/footprint#74), beside `footprint`, so an installed
  package runs as `git footprint <range>` and macOS's unrelated `/usr/bin/footprint` no longer
  matters. `bunx @flyingrobots/footprint` still runs `footprint` (checked against a packed
  tarball). For help, run `git-footprint --help`: git turns `git footprint --help` into a man-page
  lookup. The skill uses `git footprint` when `command -v git-footprint` answers.
- **git merge-tree results on overlap edges** (flyingrobots/footprint#80). Every edge, every
  overlapping pull request and this change against its base carry a `merge`: `clean`,
  `conflicted` with the paths git stops on, or `unavailable` with a code and a reason, from
  `git merge-tree --write-tree`, which merges without a checkout or the index. A conflicted edge
  separates waves and a clean one does not; without a result the symbol level decides as before.
  A clean merge is textual evidence, not a claim that the changes work together. Merges are
  bounded (300 a run, 10 s each) and recorded in `mergeAnalysis`. A git without
  `merge-tree --write-tree` or `--attr-source` is a stated limitation
  (`git.merge_tree_unsupported`). `footprint.overlap` moves to 2.3.0.
- **Merges run in a scratch repository footprint owns**, never in the clone (ADR 0001). It
  borrows the clone's objects, runs with no user configuration, and reads the repository's
  committed `.gitattributes` from the merge base, so neither a user's settings nor their checkout
  changes which paths conflict. It lives at `$XDG_CACHE_HOME/footprint/scratch/` (default
  `~/.cache/footprint/scratch/`); the effects declaration names that write.
- **A pull request head the clone lacks is fetched into the scratch repository** (at most 100 a
  run, 30 s each), so the merge and the symbol level read it locally while the clone stays
  unwritten, even when git has set `GIT_DIR` (a hook, an alias, a linked worktree). The source is
  the repository `gh` lists pull requests from, through the clone's matching remote, so a fork with
  an upstream fetches from upstream; the clone's `http.*`, `credential.*` and `url.*` settings come
  along. After a fetch times out or cannot reach the remote, the rest are not attempted that run.
  Refs of pull requests no longer open are pruned each run, and scratch repositories of clones
  that no longer exist are removed. A shallow clone (`git.shallow_clone`) and a partial clone
  (`git.partial_clone`) are stated limitations, and no read the overlap makes into the clone
  fetches lazily (in a partial clone, the composition's diff still lets git fetch the blobs it
  needs, as any `git diff` there does; the effects declaration says so);
  SHA-256 repositories merge. **`--no-fetch`** turns the fetch off: such an edge is
  `unavailable` with the `git fetch` to run, and the symbol level falls back to the GitHub API as
  before.

- **Verified stack order graph** (flyingrobots/footprint#149). The human report highlights
  the evaluated pull request in the stack and shows any proposed conflict waves separately.

- **Comment readback verification** (flyingrobots/footprint#86). After a write, Footprint
  compares the saved comment and reports a warning when the body differs or the read fails.

### Fixed

- Require compatible branch evidence for the Draft report badge (flyingrobots/footprint#230).

- **Managed evaluation identity** (flyingrobots/footprint#221). Status reports keep the evaluated
  head and timestamp in the preamble read by the publisher.

- **A stalled graft no longer holds the run** (flyingrobots/footprint#100). `graft struct review`
  and `graft struct exports` were awaited with no limit, and one review call was seen to take
  969743 ms, failing an unrelated test by timeout. Each now runs under its own 60-second deadline
  on the process and both its pipes, as `graft read outline` does, so the two together wait at
  most about 120 seconds. Past it the process group (graft and anything it started) is killed and
  the section is stated unavailable with the reason: `graft.review_failed` and
  `graft.exports_failed`, existing codes, so no schema changes. The review warning now carries
  footprint's reason (could not start, the exit code and graft's first line of stderr, the signal,
  or the timeout) instead of a fixed sentence.
- **A graft killed by a signal is reported as killed, not as timed out.** `graft read outline`
  reported any signal death, a crash included, as "did not answer within … ms", a duration that
  did not happen; it, struct review and struct exports now say `was killed by SIGSEGV` (or
  whichever signal). The outline deadline also stops the process group now, not only graft.
- **The composition table's total share is computed** (flyingrobots/footprint#67). It was a
  literal `100%`, so a change with files but no changed lines showed `0%` on every row and `100%`
  in the total. It is now `0%` for such a change and `100%` otherwise. No schema changes: the
  total share appears in the `--human` report only.
- **Vendored code, the common lockfiles of each major ecosystem and common generated sources
  classify as `generated`** (flyingrobots/footprint#68). The gut check's flag names "generated or
  vendored" lines, but nothing classified as vendored, and most lockfiles outside JavaScript, Rust and
  Go fell through to `source` (`packages.lock.json` and `npm-shrinkwrap.json` to `config`). New rules: a `vendor/` path component; any `*.lock` file, plus
  `npm-shrinkwrap.json`, `packages.lock.json`, `Package.resolved` and `gradle.lockfile`; and the
  names `*.generated.*`, `*.pb.go`, `*_pb2.py`, `*_pb2_grpc.py` and `*.g.dart`. The lockfile and
  name rules now come after the test rules, so a fixture such as `test/fixtures/package-lock.json`
  is `test`, where it was `generated`; so is a real lockfile under a test directory, such as
  `tests/e2e/package-lock.json`. Any `vendor/` path component is `generated`, including hand-written
  code in a directory named `vendor`. Not covered: `.terraform.lock.hcl`, Julia's `Manifest.toml`,
  `conda-lock.yml`. No schema changes.
- **A renamed or unusually named file is reported under its real path**
  (flyingrobots/footprint#66). footprint read `git diff --numstat` without `-z`, so a rename came
  through as `dir/{old => new}/file` and a path with a tab or a non-ASCII byte came through
  C-quoted. Classification, the landing plan, the unanalysed-language list and the overlap with
  other pull requests all read a path that did not exist. footprint now reads `git diff --numstat
  -z` and reports each file under its post-change path. The config settings known to change
  numstat's counts are pinned to git's defaults, whether the user's config or the repository's sets
  them: `diff.renames` (`-M`), `diff.renameLimit` (`-l1000`), `diff.algorithm`
  (`--diff-algorithm=myers`), `diff.relative` (`--no-relative`), external diff and textconv
  commands (`--no-ext-diff`, `--no-textconv`), `diff.ignoreSubmodules` (`--ignore-submodules=none`),
  `core.bigFileThreshold` (`512m`) and the user's attributes file (`core.attributesFile=/dev/null`).
  Other settings are read as usual, `safe.directory` among them. The repository's committed
  `.gitattributes` and the clone's `.git/info/attributes` still apply, and so does
  `diff.<driver>.binary` for a driver those attributes name, as does `core.useReplaceRefs`.
  Every changed-file path, extension, call-site system name (in both call-site tables),
  symbol-level reason and overlap edge reason that names a path writes it as a code span with
  control characters escaped, so a file name holding a newline or a backtick cannot break out into
  the posted comment. In the overlap result line, an edge's `reason` and a shared file's
  symbol-level `reason` now write paths and extensions in backticks; no schema changes.
- **No `@handle` can mention anyone through a Footprint report or comment**
  (flyingrobots/footprint#78). footprint puts an invisible zero width space (U+200B) straight
  after every spelling of `@` (`@`, `&#64;`, `&#x40;`, `&commat;`) in the whole `--human` report as
  it is written, and in the whole body `footprint comment` posts. GitHub links a mention only when
  a letter or digit follows the `@` directly, so none can form, whatever Markdown surrounds it or
  whichever path the text took: quoted pull request titles, landing steps, reasons, symbol names,
  signatures, or a branch name in the range. The costs: the space copies with the text; a link
  whose address holds an `@` then points at that address with the space encoded in it; an email
  address is no longer a `mailto:` link. Every size bound measures the escaped text, so the space
  never takes a report past `--max-chars`. A first version wrapped handles in code, and three review
  rounds found inputs that escaped it; the test corpus holds them, and GitHub renders none of them
  as a mention once escaped. Changelog rows posted before this change are escaped when the comment is next
  updated.

### Changed

- **Generated wire contracts** (flyingrobots/footprint#110). One annotated Wesley SDL
  declares nine existing result contracts. CI checks generated TypeScript, Zod and
  JSON Schema against the existing published versions.

- **Git reads behind typed adapters** (flyingrobots/footprint#104). Symbol overlap batches
  local commit checks and reads the needed blob contents together for each comparison file.
  Scratch pruning uses one ref transaction. Composition keeps both native numstat passes
  and their existing attributes and rename handling.

- **Overlap merges share a Git process per merge base** (flyingrobots/footprint#105). Fetching and
  merging sit behind separate ports. The pinned `@git-stunts/plumbing` release candidate runs
  the ordinary pairs in isolated sessions on Git 2.43 or later. Revert checkpoint simulations
  keep their explicit-base scratch merge. The JSON Lines schemas are unchanged.

- **The human report follows reading order** (flyingrobots/footprint#124). It has one title, folded evidence, numbered tables, and a Changelog at the foot of the posted comment. The JSON Lines results keep their existing schemas and order.

- **Output goes through an output port** (flyingrobots/footprint#109). `src/adapters/output.ts` is
  the only code that imports `@flyingrobots/parley-emit`: it encodes every result, step, warning and
  error, and defines the tool. `src/report.ts` is gone, and the logic hands domain values to the
  port. Output is byte-identical on the history fixture across 12 ranges and error paths.

- **`zod` is a runtime dependency** (flyingrobots/footprint#103), the second after
  `@flyingrobots/parley-emit`. Adapters use it to check what git, graft and `gh` answer before it
  reaches footprint's logic. This starts moving all IO behind ports (flyingrobots/footprint#112):
  `src/ports/` declares them, and `test/architecture.test.ts` keeps new IO out of the logic. No
  output changes.
- **graft runs, and its JSON is read, only in its adapter** (flyingrobots/footprint#106),
  `src/adapters/graft.ts`, which checks each answer with `zod` against its `_schema` contract. The
  output does not change for any answer graft 0.14.0 gives. A `graft struct review` answer under
  another `_schema` id or version, or without its `files` or `breakingChanges`, is now a stated
  limitation (`graft.review_failed`), where it used to be read as it came.
- **gh runs, and its JSON is read, only in its adapter** (flyingrobots/footprint#107),
  `src/adapters/gh.ts` and `src/adapters/gh-remote.ts`, which check each answer with `zod`. The
  output does not change for any answer gh gives today. `footprint comment` now states an answer
  it cannot read as `gh.response_invalid`: a comment line that is not JSON or lacks its id, body
  or date, and a write answered without an id and URL, whose remedy says the comment may have been
  written. These used to throw, or to be read as they came. A listed pull request that is not an
  object (`null`, say) is left out, where reading it used to throw.

## [0.7.1] — 2026-11-24

### Changed

- **On `@flyingrobots/parley-emit` `^0.4.0`** (flyingrobots/footprint#64), up from `^0.2.4`, with
  Parley spec 0.2.1. What a caller can see:
  - retention keeps a receipt that has no `end` for 24 hours before it may delete it;
  - a `.parley/.gitignore` negation the writer cannot evaluate sends receipts to the state
    directory, with a `receipt.relocated` warning;
  - records the writer raises itself can never be withheld, and a run always ends with `end`.
  The writer's new refusal of a redacted record it cannot check (status 4) cannot fire here:
  footprint declares no secrets, so nothing is ever redacted. No footprint schema changes.

## [0.7.0] — 2026-11-23

### Changed

- **On `@flyingrobots/parley-emit` `^0.2.4`** (flyingrobots/footprint#41), up from `^0.1.0`.
  **BREAKING for a consumer that pins the discovery output:** `footprint --help` and `footprint
  comment --help` now list `parley.startup.failed@1.0.0` after `parley.error@2.0.0` (Parley spec
  §4.2). Receipt retention follows spec §5.1: an incomplete receipt is exempt until it has gone
  unmodified for 24 hours. No footprint schema changes.

### Documented

- Where arguments are checked (Parley spec §3.2): after the bootstrap line, in the handler, so a
  usage error is `args.invalid` with exit `2` and a complete receipt, never exit `3`.

## [0.6.1] — 2026-11-23

### Changed

- **Releases are staged, then approved by the owner** (flyingrobots/footprint#61). The release
  workflow's `publish` job runs `npm stage publish` in place of `npm publish`: the npm trusted
  publisher is allowed to stage and nothing else, and a version becomes installable only when the
  owner approves it with two-factor authentication. `RELEASE.md` and the release workflow page say
  how. No behaviour or schema of footprint changed. No earlier version is on npm.

## [0.6.0] — 2026-11-23

### Added

- **One Footprint comment per pull request** (flyingrobots/footprint#59). `footprint comment <pr>
  --report <file> --change <text> --reason <text> [--remarks <text>]` posts a `--human` report as
  the pull request's one Footprint comment:
  - it finds the comment whose first line is the hidden marker `<!-- footprint:report -->`, written
    by the current `gh` user, and edits it in place; failing that it adopts the most recent
    comment by that user beginning `## Footprint`, and says so in the row's Remarks; failing that
    it creates one;
  - it never edits another user's comment: a marked comment by someone else is
    `comment.other_author`, and nothing is written;
  - every earlier row of the **Changelog** at the comment's foot is carried over verbatim, and one
    row is appended: UTC timestamp, the head's 7-character SHA, Change, Reason, Remarks, with `|`
    escaped and newlines as `<br>`;
  - the comment stays within 65536 characters: when the Changelog does not fit, the newest rows are
    kept and the comment states how many older rows were dropped, across runs;
  - a new result type, **`footprint.comment` 1.0.0** (`schemas/footprint.comment.schema.json`);
    `--dry-run` writes nothing.
- **`--impact <file>`**: the posting agent's reading of the call sites, one JSON object per line
  (`{symbol, system, file?, impact, dataFlow}`), rendered as **Impact** and **Data flow** columns
  in every call-site table of `--human`, `not assessed` where no entry covers a row, and labelled
  as the agent's reading rather than footprint's measurement. No result line carries it. An
  invalid file is `impact.invalid`; an entry that matches no row is an `impact.unmatched` warning.
- **`--max-chars <n>`** (40960 to 65536) bounds `--human` below GitHub's 65536, so the Changelog
  has room beside the report; the skill uses 57344.

### Changed

- **The skill** (`skills/footprint/SKILL.md`) posts with `footprint comment` instead of `gh pr
  comment`, runs the report at `--max-chars 57344`, has the agent assess the call sites for
  `--impact` proportionately, and says what to write in Change, Reason and Remarks. Reinstall it.
- An unknown flag, a flag without its value, or a second range is now `args.invalid` (exit 2);
  before, an unknown flag was ignored and a flag's value could be read as the range.
- `footprint --help` still describes the default command; `footprint comment --help` describes the
  new one, and `--schema` both.

## [0.5.0] — 2026-11-23

### Added

- **Symbol-level overlap for pull requests whose commits are not in the local clone**
  (flyingrobots/footprint#55). A pull request whose head or base commit is absent locally, as a
  fork's head is in CI, was always `undetermined` with `git.head_missing`. It is now read over
  read-only `gh api` calls pinned to exact commit ids, and never fetched (`git fetch` writes to
  `.git`; footprint declares no writes):
  - `gh api repos/{owner}/{repo}/compare/<baseRefOid>...<headRefOid>` gives the merge base
    (`merge_base_commit.sha`) and each file's patch from that merge base to the head, the same
    comparison `git diff` makes locally. `gh pr diff` is not used: it diffs against the pull
    request's current merge base, which can differ from the pinned one;
  - the file's content at the merge base and at the head comes from
    `gh api -H 'Accept: application/vnd.github.raw' repos/{owner}/{repo}/contents/<path>?ref=<sha>`,
    each path segment percent-encoded;
  - nothing is sent but full commit ids and the file's own path, and every call is a GET;
  - bounded like the outline calls: at most 32 calls per run (`REMOTE_BUDGET`), each stopped after
    20 seconds (`REMOTE_TIMEOUT_MS`), contents over 1 MiB not read, and no call after a rate limit;
  - the rule of 0.4.1 holds: a merge base the compare does not state as a commit id, a file with
    no patch or renamed, a file the compare did not list, a failed, timed-out or rate-limited call,
    and a head that moved or a base `gh` did not report all leave the file `undetermined` with the
    reason, never `symbol-disjoint`.
  - `--human` marks a file whose side was read over the API, and the overlap section counts the
    calls.

### Changed

- **`footprint.overlap` 2.2.0.** Additive. `symbolLevel.files[].github` (`["a"]`, `["b"]` or both)
  names the sides read over the GitHub API; the undetermined `code` enum gains `gh.remote_failed`,
  `gh.rate_limited`, `gh.timeout`, `gh.budget_spent`, `gh.compare_unpinned`,
  `gh.compare_incomplete`, `gh.patch_unavailable` and `gh.content_too_large`; `symbolAnalysis`
  gains `remoteCalls`, `remoteBudget` and `remoteTimeoutMs`.
- The second side of a shared file is not resolved once the first is undetermined, so a pair
  already undetermined spends no `gh api` call.

## [0.4.1] — 2026-11-22

### Fixed

- **Symbol-level overlap no longer calls an edge `symbol-disjoint` when the comparison is not
  exact.** Fourteen review claims on flyingrobots/footprint#54, each reproduced with a failing test
  or refuted. When the analysis cannot be tied to exact commits or exact content, the file is now
  `undetermined` with the reason (flyingrobots/footprint#56):
  - a pull request's merge base is taken against the base commit `gh` reports (`baseRefOid`),
    never a local branch tip, which on a fork could already hold the head and make the diff empty.
    An unreported base is `gh.base_unknown`; a base commit that is not local is `git.base_missing`;
  - `gh pr list` runs again after the file lists, and a pull request whose head commit moved is
    `gh.head_moved`;
  - a file listed as changed whose own diff changes no line of it is `symbols.file_unchanged`;
  - the range's two ends are pinned to commit ids before any section reads them, so a branch that
    advances during the `gh` calls is not read once for the files and again for the symbols;
  - the attribution diff reads raw content (`--no-textconv`) and takes the path root-relative and
    literally (`:(top,literal)`, `--no-relative`), so a textconv driver, a run from a subdirectory
    or a `[` in a file name cannot empty or merge its hunks;
  - a whitespace-only line inside a symbol's span is attributed to that symbol;
  - outlines are cached by blob and path, since graft picks the grammar by the path;
  - valid JSON of the wrong shape from `graft read outline` is `graft.outline_unreadable`, not a
    throw that cost every edge its symbol level;
  - the outline timeout covers reading graft's output, not only its exit;
  - a pair with one side already undetermined spends no outline call;
  - a failure to remove the outline directory is a `symbols.cleanup_failed` warning, not an
    uncaught exception that lost the overlap result.
- The `docs/topics/overlap` reference describes wave 1 as a plan, not a promise that its pull
  requests merge in any order.
- `test/symbols.test.ts` skips its real-graft cases by name when graft does not resolve (and runs
  them under `FOOTPRINT_REQUIRE_GRAFT=1`, as CI does), removes the directories it makes, and links
  `git` and `node` into its stand-in PATH instead of wrapping them in a shell script that split a
  path holding a space.
- `package-lock.json` names the package version again; it had been left at 0.3.3.

### Changed

- **`footprint.overlap` 2.1.0.** The undetermined `code` enum gains `gh.head_moved`,
  `gh.base_unknown` and `symbols.file_unchanged`. `gh pr list` also asks for `baseRefOid`.
  (flyingrobots/footprint#56)

## [0.4.0] — 2026-11-22

### Added

- **Symbol-level overlap between open pull requests.** A file shared by two open pull requests
  (or by this change and an open pull request) is now compared symbol by symbol. Each side's
  changed lines, from `git diff -U0` against its own merge base, are attributed to the top-level
  symbols in `graft read outline`'s jump table: removed lines at the merge base, added lines at the
  head. A rename is therefore never read as disjoint from an edit to the old name. The file is
  reported as `symbol-disjoint` with each side's symbols named, as `symbol-overlapping` with the
  shared symbols named, or as `undetermined` with a stable code and a reason (graft absent, no
  grammar, timeout, budget spent, head commit not local, and others). The analysis covers only the
  shared files of pairs that share a file. It is limited to 24 outline calls per run, cached by
  blob, with a 20-second timeout on each. `--human` names the symbols in nested lines under each
  shared file, inside the overlap section's budget. On flyingrobots/taskalisk#21 against #19 it
  reports `tests/test_taskalisk.py` as different symbols (`CrossRepositoryPRs` against
  `Mutation`, `Parsing`, `Trust`) and `taskalisk.py` as the same symbols
  (`collect_frontmatter_dag`, `compile_from_github`). (flyingrobots/footprint#33)

### Changed

- **`footprint.overlap` 2.0.0.** `overlapping[]` and `conflicts[]` carry a required `symbolLevel`,
  and the result carries `symbolAnalysis`. An edge's `reason` now states its symbol level. A
  **symbol-disjoint edge no longer separates waves**, so two pull requests in one wave may share a
  file. That breaks 1.0.0's waves invariant, which is why this is a major version of the message
  schema. Overlapping and undetermined edges separate waves as before. `gh pr list` also asks for
  `baseRefName`, the branch each pull request's merge base is taken against.
  (flyingrobots/footprint#33)

## [0.3.3] — 2026-11-22

### Fixed

- **The `--human` report always fits one GitHub comment.** On flyingrobots/taskalisk#71 it was
  284007 characters and GitHub refused it at 65536. It is now bounded to 65536 characters in total:
  the `Files` list, the exported-symbols table, each system's call-site table, the lists of symbols
  with no call site, and the overlap section are cut to a limit, and each cut says how many entries
  it left out and that the result line carries every one; if the report is still too long the larger
  table is halved until it fits, deterministically. A symbol with more than 50 call sites (the
  fields of a JSON Schema file, such as `type` and `id`, were the cause) is summarised as a count per
  system instead of a row per site. footprint still scans for those names and still records every
  site. The same range now renders at 54368 characters. The JSON Lines records are unchanged and not
  bounded. The landing section, the formatting-labelled paths and the per-symbol remainder notes are
  bounded too, and a last-resort clamp on every section makes the total bound hold for any input,
  stating what it cut. (flyingrobots/footprint#51)

## [0.3.2] — 2026-11-22

### Fixed

- **The structural section compares a three-dot range from the merge base.** `footprint
  origin/main...origin/branch` handed `graft struct review` the base ref itself, `origin/main`'s
  tip, while the composition and exports sections used the merge base. Every symbol the default
  branch gained after the branch was cut was reported as removed by the branch and as a breaking
  change (35 of them on a one-file test change in flyingrobots/school). graft is now given the
  merge base, from the same `rangeBase` the exports section uses, so the three sections compare
  one range. A two-dot range, which was split on `...` and so handed graft the whole range as one
  ref, is now compared from its written base. A range with no merge base states the limitation
  as a `graft.review_failed` warning. No schema moved. (flyingrobots/footprint#39)

- **Markdown under `spec/` is documentation, not test.** The `spec/` directory rule, meant for
  RSpec-style test code, classified a specification repository's prose (`spec/parley-v0.2.md`) as
  `test`. A documentation extension under `spec/` is now `docs`; code and fixtures there stay
  `test`. No schema changed; compositions of such repositories shift from `test` to `docs`.
  (flyingrobots/footprint#42)

- **The release page no longer says the npm and GitHub tarballs are the same bytes.** They hold
  the same files, but different npm versions gzip them differently: for `v0.3.1` the release
  asset's SHA-256 is `46f614f3...` and `npm pack` of the same tree under npm 11.20.0 gives
  `8c91dd6d...`, with `diff -r` of the unpacked contents empty. The page now says what is
  guaranteed and how to verify contents by comparing a file list and per-file digests, with the
  captured comparison. (flyingrobots/footprint#47)

- **The Structural line names graft as the source of its `formatting` reading.** It read "1
  formatting-only" for a change whose only edit was a new entry in a rule table, as if footprint
  had judged the change cosmetic. graft's own `struct review --json` labels such a file
  `formatting` (reproduced on flyingrobots/footprint#43's range with graft 0.14.0), so the label is
  graft's; the line now reads "as `graft struct review` reads it", says "labelled `formatting`",
  and lists each such file beneath it with a note that the label is graft's and that a changed
  value inside an existing symbol can carry it. The wording is the only change; no schema moved.
  graft's side is flyingrobots/graft#276. (flyingrobots/footprint#44)

## [0.3.1] — 2026-11-22

Fixes found by the first real use of 0.3.0 and the footprint skill. **Publish this, not 0.3.0**:
0.3.0 as tagged would publish without its `bin`. No schema changed: `footprint.composition` 1.0.0,
`footprint.landing` 1.0.0, `footprint.blast_radius` 1.1.0 and `footprint.overlap` 1.0.0 are as
0.3.0 shipped them. Two classification changes move composition shares: licence files and agent
skills are no longer counted as `source` and `docs` respectively. Reinstall the skill.

### Added

- **The release fails on a manifest npm would correct.** `scripts/manifest-check.ts`, run as the
  `sanity` job's last step with the npm the `publish` job uses, fails when `npm pkg fix` would
  change any field or `npm publish --dry-run` reports a correction. See
  [`docs/workflows/release/README.md`](docs/workflows/release/README.md#the-manifest-npm-publishes).
  (flyingrobots/footprint#35)

### Fixed

- **A change to an agent skill is not documentation only.** Markdown under a `skills/` path
  component, and any `SKILL.md`, classified as `docs`, so a skill-only change read "Documentation
  only" and the landing plan set aside the after-merge steps, including this repository's own
  "reinstall the skill". They now classify as `config`, which changes no schema; compositions of
  changes to skills shift from `docs` to `config`. (flyingrobots/footprint#34)
- **Licence files are docs.** `LICENSE`, `LICENSE.*`, `NOTICE` and `COPYING`, at any depth, fell
  through to `source`, so a change adding them inflated the source share and reported them as
  "changed files in unanalysed language: `(none)`". They now classify as `docs`; a composition
  that includes one shifts accordingly. (flyingrobots/footprint#36)
- **The skill's commands run in zsh.** `skills/footprint/SKILL.md` set `FP="bun …/src/cli.ts"` and
  ran `$FP …`, which zsh, the macOS default shell, does not word-split, so the command failed with
  exit 127. It now defines a shell function, `fp() { bun "$SCRATCH/footprint/src/cli.ts" "$@"; }`
  (or `bunx` once published), which bash and zsh call the same way; `test/skill.test.ts` runs the
  skill's step 3 verbatim under both. CI installs `zsh` for it. Reinstall the skill.
  (flyingrobots/footprint#37)
- **`bin.footprint` survives `npm publish`.** It was written `./src/cli.ts`, a form npm's
  publish-time normalization removes ("script name src/cli.ts was invalid and removed"), so 0.3.0
  as tagged would have published with no command and `bunx @flyingrobots/footprint` would have
  found nothing. It is now `src/cli.ts`. Do not publish 0.3.0. (flyingrobots/footprint#35)

## [0.3.0] — 2026-11-22

The first release to carry the landing plan, the blast radius and the cross-pull-request overlap.
**After this release no footprint schema is a draft**: `footprint.composition` 1.0.0,
`footprint.landing` 1.0.0, `footprint.blast_radius` 1.1.0 and `footprint.overlap` 1.0.0 have all
shipped, so a change to any of them is a new version of that schema, recorded under `### Schemas`,
rather than an edit to the entry below (spec §4.5).

### Added

- **A release workflow.** `.github/workflows/release.yml` runs on a tag `vX.Y.Z`: a `sanity` job
  refuses a tag that differs from `package.json`'s `version` or has no dated changelog heading,
  checks the manifest's publishing fields, runs the gate and dry-runs the pack; a `release` job
  creates the GitHub release with this section as its notes and the tarball plus `SHA256SUMS`
  attached; a `publish` job, in the GitHub environment `npm`, publishes with OIDC provenance
  through npm trusted publishing, with no token in the repository. The first publish of the package
  is manual. See [`docs/workflows/release/README.md`](docs/workflows/release/README.md).
  (flyingrobots/footprint#30)
- **`RELEASE.md`**, the after-merge steps in the form footprint's landing plan reads, so footprint
  run on a change to this repository reports its own landing steps. `test/release.test.ts` holds it
  to that form, and checks that the manifest version has a dated heading here. (flyingrobots/footprint#30)
- **The `footprint` agent skill**, `skills/footprint/SKILL.md`: on an open pull request, run
  footprint over its range, post the `--human` report as a comment, and act on what it lists
  before and after the merge, without reading it as a verdict. See
  [`docs/topics/agent-skill/README.md`](docs/topics/agent-skill/README.md). (flyingrobots/footprint#30)
- `package.json` carries `files`, `engines`, `publishConfig`, `homepage` and `bugs`, so the npm
  package ships the source, the schemas and the skill and nothing else.
- A measured wall-time bound for the call-site scan on a large repository: 4,823 tracked files,
  169 changed files, 142 changed symbols, 7,735 call sites, median 38.72s over three runs. See
  [Performance](docs/topics/blast-radius/README.md#performance). (flyingrobots/footprint#13)
- CI: a GitHub Actions workflow (`.github/workflows/ci.yml`) runs `bun install --frozen-lockfile`
  and `bun test` on every push to `main` and on every pull request. See
  [`docs/workflows/ci/README.md`](docs/workflows/ci/README.md). (flyingrobots/footprint#22)
- **CI proves graft answered, rather than merely installed.** `test/require-graft.test.ts` asserts
  `footprint.blast_radius`'s `exports.available` over a real range of this repository, naming graft
  and the reason it carried when that fails — but only when `FOOTPRINT_REQUIRE_GRAFT=1` is set, so
  a local run without it still passes. The workflow sets the variable, plus `GIT_AUTHOR_NAME`,
  `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME` and `GIT_COMMITTER_EMAIL`: graft writes its own lazy WARP
  index as git objects, through git-plumbing that strips `HOME` from the environment it hands its
  own git subprocesses, so without an identity in one of those four variables `git commit-tree`
  exited 128 on `ubuntu-latest` and every graft-backed assertion took its "unavailable" branch
  while the suite read green. See [`docs/workflows/ci/README.md`](docs/workflows/ci/README.md).
  (flyingrobots/footprint#25)
- A second result in the same run, `footprint.landing` 1.0.0
  (`schemas/footprint.landing.schema.json`), and two `--human` sections, **Before merge** and
  **After merge**. The after-merge steps are read out of the repository's own `RELEASE.md` and
  `AGENTS.md` — list items under a heading that names the landing process — and each cites the
  file and heading it came from; where neither document declares any, the result states that
  fallback rather than inventing steps, and where the change touches no executable surface it says
  "nothing to do after merge" plainly. Before merge reports what the changed-file list shows:
  migrations with their ordering constraint, generated files, a manifest changed with no lockfile
  beside it, and a loud warning when the diff changes source and no changed file is a migration, a
  flag, or a version or changelog entry. The guard rule is documented path patterns, never a
  judgement: [`docs/topics/landing/README.md`](docs/topics/landing/README.md).
  (flyingrobots/footprint#3)
- **Blast radius: the export-surface diff.** A third result line per run,
  `footprint.blast_radius` (`schemas/footprint.blast_radius.schema.json`), emitted after the
  landing plan, listing the exported symbols the change added, removed and signature-changed,
  each with its file and name. `--human` gains a `## Blast radius` section. The facts come from
  graft's CLI contract `graft struct exports <base-ref> <head-ref> --json`, bound to `_schema`
  `graft.cli.struct_exports` 1.0.0; a three-dot range is compared from the merge base. When graft
  is absent, fails, or answers under another contract version, the result carries
  `exports.available: false` with a `reason` — the section is stated, never omitted — and a
  `graft.exports_failed` warning is emitted when graft resolved but could not be read.
  (flyingrobots/footprint#9)
  - **1.1.0** (still unreleased, so recorded in this same entry rather than a new one): a required
    `unanalysed_languages` field names the changed source files, by extension with a count, in
    languages footprint does not recognise as one graft's grammars can parse — present and empty
    when every changed file was in a supported language, never omitted. Independent of `exports`:
    a parse failure in a *supported* language is never counted, because detection is extension-only
    and never looks at whether graft ran or what it returned. `--human`'s `## Blast radius` section
    states it alongside the symbol list. (flyingrobots/footprint#12)
- `docs/topics/blast-radius/README.md`: what the export-surface diff lists, which graft contract it
  comes from, and the two failure modes it inherits (re-exports read as changes, dynamic dispatch
  invisible).
- **Call sites for each changed symbol, with file and line.** Every symbol on the blast radius
  carries `call_sites`, each a `{ file, line }`; a symbol nothing references is listed with an
  empty list rather than dropped. `exports.call_site_scan` says how they were found and
  `counts.call_sites` adds them up, and the `## Blast radius` section of `--human` gains a
  **Call sites** column and a collapsed `file:line` list per symbol. These are footprint's own,
  not graft's: no graft CLI contract answers with a call site's *line* — `symbol blame --json`
  carries a `referenceCount` and no per-reference list, and `struct review`, `symbol difficulty`
  and `struct test-coverage` carry referencing file paths only. So the rule is the most
  conservative one an independent oracle can check: every whole-word occurrence of the name in the
  tracked, non-binary files of the working tree, `grep -w`'s boundary — a letter, digit or
  underscore in any script, which a differential fuzz against real grep proved had to be Unicode
  rather than ASCII. It counts the declaration, comments, strings and prose, and misses dynamic dispatch and a re-export under another name;
  both limits are stated in the result, in the schema and under the list in the comment. A binary
  file is skipped exactly as `grep -I` skips it and a tracked file no longer on disk is counted,
  not fatal; a scan that could not run is `call_site_scan.available: false` with a reason and a
  `callsites.scan_failed` warning, and then no symbol carries `call_sites` at all.
  (flyingrobots/footprint#10)
- **Call sites grouped by system, with a mitigation on every row.** Each call site now names the
  `system` containing it and carries a `mitigation` and the `mitigation_basis` that derived it, and
  `exports.call_site_systems` names the grouping rule, the mitigation derivation and every system
  with its call-site count — counts that sum to `counts.call_sites`. `--human`'s `## Blast radius`
  section renders one Markdown table per system, `| Symbol | Call site | Mitigation |`.
  A **system** is the first path segment of a call site's repository-relative path, the directory
  immediately under the repository root; a file at the repository root is grouped under
  `(unassigned)`, which is named and listed last rather than dropped. A **mitigation** is one of
  exactly three sentences, chosen by two reported facts and nothing else — whether the call site is
  in the very file the symbol is exported from, and what `classify()` calls that file: `None
  needed` for the declaring file or a test file, otherwise the system it is in, or that it is
  outside every known system. It is never a judgement about importance, risk or coverage and never
  advice, because footprint reports and does not judge (`AGENTS.md`); the guard is a test that
  matches every mitigation of the real Definition-of-Done run against an allowlist of those three
  forms, declared in the test rather than imported from `src/`. A scan that did not run carries no
  grouping at all, so an absent grouping can never be read as a change that reaches no system.
  **Still on the unreleased 1.1.0 draft rather than the 1.2.0 the issue proposed**: 1.1.0 has never
  been in a release, so `AGENTS.md`'s rule (spec §4.5) is to record the change in this entry rather
  than cut a second unreleased version. (flyingrobots/footprint#11)
- `test/languages-drift.test.ts`: checks `src/languages.ts`'s hand-mirrored extension list against
  the extensions the *installed* `@flyingrobots/graft` actually recognises, by reading its
  `dist/parser/lang.js` from disk and running footprint's extensions through its own `detectLang`.
  Fails loudly, naming the path, if that module moves or no longer exports what the test depends
  on, rather than skipping. (flyingrobots/footprint#21)
- **Cross-pull-request overlap.** A fourth result in the same run, `footprint.overlap` 1.0.0
  (`schemas/footprint.overlap.schema.json`), emitted after the blast radius: the open pull requests
  that change a file this change changes, named by number and title; the conflict graph between the
  open pull requests, with the shared files and a reason for every edge; and a proposed merge order
  as waves, where no two pull requests in a wave share a file. `--human` renders it as an
  `### Open pull requests` section. (flyingrobots/footprint#1)
- The open pull requests come from `gh pr list --json` and their files from
  `gh pr diff --name-only`; the pull request under review is the one whose head commit is the
  range's head commit (falling back to a same-repository head branch name), reported in `self`
  (null when none) and excluded from the overlap and its count while staying in the waves, so a
  report on an open pull request no longer lists it against itself. (flyingrobots/footprint#29) When `gh` is absent,
  unauthenticated, rate-limited, without a GitHub remote, or returns unreadable JSON, the result
  carries `available: false` with a stable code and `gh`'s own message, and the run still exits 0.
  A pull request whose files `gh` would not report is `undetermined` rather than assumed disjoint;
  a list that came back at the limit sets `truncated`.
- [`docs/topics/overlap/README.md`](docs/topics/overlap/README.md): the conflict graph, the merge
  waves, and why the greedy grouping is a reimplementation of graft's `findParallelGroups` rather
  than an import.

### Fixed

- `package-lock.json` was stale since 0.1.0: it named version 0.1.0 and lacked
  `@flyingrobots/parley-emit`. Regenerated.

### Changed

- The `--human` comment says where each severity statement comes from: "breaking change(s), as
  `graft struct review` lists them" and "`graft struct exports` reads this as a minor change", so
  the two cannot read as a contradiction. footprint reports both and picks neither.
  (flyingrobots/footprint#29)

### Decided

- footprint#2's call-site/structural analysis depends on graft's **CLI JSON contract**, not a
  library import: `struct review --json` (`graft.cli.struct_review` 2.0.0, already wired),
  `struct exports --json` (`graft.cli.struct_exports` 1.0.0), `struct diff --json`
  (`graft.cli.struct_diff` 2.0.0), and `symbol blame --json` (`graft.cli.symbol_blame` 1.0.0).
  Rejected: graft's MCP tools (ruled out by footprint#2 §2a — the agent must not be in the
  computation path) and waiting on a library barrel graft does not export today (its installed
  `exports` map resolves only `"."`, and the capability thought to require one,
  export-surface diffing, is already reachable as `struct exports`). (flyingrobots/footprint#8)

### Schemas

- `footprint.blast_radius` **1.0.0 → 1.1.0**, additive: `call_sites` on every symbol of `added`,
  `removed` and `signature_changed`; `exports.call_site_scan`; `counts.call_sites`. When
  `call_site_scan.available` is true the schema *requires* `call_sites` on every listed symbol, so
  "listed with an empty list, not dropped" is structural rather than a convention. A consumer
  pinned to 1.0.0 keeps reading every field it already read. (flyingrobots/footprint#10)

## [0.2.0] — 2026-11-22

### Changed

- **Breaking.** The default output is JSON Lines on stdout and stderr, through
  `@flyingrobots/parley-emit` (the Parley output protocol, spec v0.2): a bootstrap line, one
  `footprint.composition` 1.0.0 result, an `end` line; structured errors on stderr; a receipt per
  run under `.parley/receipts/`. The Markdown comment is `--human`. Pipelines that posted the
  default output to a pull request need `--human`. (flyingrobots/footprint#4)
- "No changes" is a result with zero files; a failing `git diff` is a `git.diff_failed` error and
  exit 2; a missing default branch is `base.not_found`.

### Added

- `schemas/footprint.composition.schema.json`, validated against real output in `test/cli.test.ts`.
- `--help` and `--schema` as runs that describe the tool.
- The receipt head's resolved interpretation carries the range after the default base, both
  commit ids and the graft setting, so `inv` identifies the comparison of two trees rather than
  the arguments alone.

## [0.1.0] — 2026-11-22

### Added

- Composition report: file and line counts by category, a mermaid pie, a gut check, and a
  collapsed file listing. Every figure computed from `git diff --numstat`.
- `src/classify.ts`: ordered, first-match-wins classification into `source`, `test`, `docs`,
  `config`, `ci`, `generated`, `assets`.
