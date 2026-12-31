# Composition

The composition report answers one question: **is this change shaped the way you think it is?**

## Reading it

```bash
bun src/cli.ts origin/main --human
```

The default output is JSON Lines (see [Output](../output/README.md)); `--human` prints the
comment. The comment opens with the gut check — a file and line count, then any flags — because that is what
a reviewer reads first. Everything else is collapsed behind `<details>`.

| Flag | Fires when |
| --- | --- |
| `N files changed` | 40 or more files, the threshold where a branch has usually grown past its intent |
| `Source changed, no tests changed` | a `source` row exists and a `test` row does not |
| `% generated or vendored` | `generated` is at least half the changed lines, so most of the diff needs skimming rather than reading |
| `🔁 Added lines found on target` | the patch adds at least one line and the ordered added lines match at the pinned target commit |
| `Documentation only` | all changed files classify as `docs`, with no detected source extensions in documentation directories |

The human opening warns when the diff touches a source-language extension under `doc/` or
`docs/`, or a tracked path under `build/` or `out/`. It shows examples and keeps the counts from
the existing classification rules. For source-looking paths under a documentation directory,
the warning takes the place of the documentation-only observation in Markdown.

Flags are observations, not verdicts. A large change is not automatically risky.

## Where it changed

The folded table places changed hunks under their files. Source rows name the top-level
symbol and the compared side. Markdown rows name heading paths. JSON and YAML rows
name changed key paths and label array indices and non-string YAML keys. One row can
contain several paths from the same hunk, with its
Git additions and removals shown once. A hunk outside those locations says where the
placement scope ended. When the source outline budget runs out, a single line counts
the affected hunks and files. Other unplaced hunks keep their rows and reasons.
When space runs short, measured placements and symbol boundary crossings take
priority. The displayed rows keep their original file and hunk order.
The receipt retains full operational diagnostics.

Files without hunk records show their file totals. Binary files use a dash for unavailable
line counts. The table states how many rows it omitted for space, and the composition
result and receipt retain the measured placements and paths.

## Changes already on the target

For `A...B`, footprint reads added lines from the merge-base-to-`B` diff and compares
them with the committed file at `A`. For `A..B`, the diff starts at `A` directly.
For a stacked change, set a different integration target while preserving the range
that isolates the change under review.

```bash
bun src/cli.ts candidate-parent..candidate --target origin/main --human
```

The target may have extra lines before, between or after the additions. Footprint looks
for the added lines in their original order and compares their bytes, including spaces,
line endings and repeated lines. A deleted file counts as contained when the target also
lacks the path. For a renamed file with text additions, the old path must be absent too.
Binary paths, mode-only changes, deletions within an existing file that add no text, and
unreadable or ambiguously decoded paths have unavailable evidence. The report shows contained paths independently
in a partial change. The badge describes the checked lines and paths. A replacement's old
lines and the behavior of the program are outside the comparison.

When all paths are contained, footprint checks up to 24 paths and 24 first-parent changes
per path in local history. It attributes a path to a merge with a GitHub pull-request
subject when the merge contains its evidence and the first parent lacks it. History
lookups cover the pinned target, and attribution can be absent in a shallow clone, after
a squash merge, or when the relevant merge falls outside the examined history.
[Target containment issue](https://github.com/flyingrobots/footprint/issues/141)

## Categories

`source`, `test`, `docs`, `config`, `ci`, `generated`, `assets`. Classification is an ordered rule
list in `src/classify.ts`, first match wins, and the order matters: a test fixture classifies as
`test` before extension rules apply, and a lockfile as `generated` before the JSON rule claims it.

An agent skill is `config`, not `docs`: Markdown (`.md`, `.mdx`) under a `skills/` path
component, and any file named `SKILL.md`. A skill is instructions an agent executes, so a change to
one is not "documentation only", and the landing plan reports the after-merge steps a repository
declares for it (flyingrobots/footprint#34). It is `config` rather than a category of its own
because a new category would change the shipped `footprint.composition` schema's `category` enum,
and rather than `source` because a skill is not code in a language graft could analyse. A skill
fixture under a test path is still `test`.

A documentation extension (`.md`, `.mdx`, `.rst`, `.adoc`, `.txt`) under `spec/` is `docs`, so a
specification-first repository's `spec/*.md` is not counted as test (flyingrobots/footprint#42).
Code and data under `spec/` (`user_spec.rb`, `helpers.ts`, `fixtures/x.json`) stay `test`, and so
does prose under another test directory (`spec/fixtures/x.md`, `tests/spec/x.md`). A repository
that keeps Markdown test fixtures directly under `spec/` will see them counted as docs.

Licence and notice texts are `docs` by whole file name, at any depth: `LICENSE`, `LICENSE.<anything>`,
`NOTICE` and `COPYING`. They have no extension for the other rules to see, and without that rule
they would count as source and read as code in an unanalysed language. One under a generated or
test path keeps that category, because those rules come first.

Vendored code and generated files are `generated` (flyingrobots/footprint#68): a `dist/`, `build/`,
`out/`, `target/`, `node_modules/` or `vendor/` path component; any file ending `.lock`, plus
`package-lock.json`, `npm-shrinkwrap.json`, `packages.lock.json`, `bun.lockb`, `pnpm-lock.yaml`,
`go.sum`, `Package.resolved` and `gradle.lockfile`; and the names `*.generated.*`, `*.pb.go`,
`*_pb2.py`, `*_pb2_grpc.py` and `*.g.dart`, as well as minified files and source maps. The directory
rules come first, so `test/fixtures/node_modules/...` stays `generated`. The test rules then take
precedence over generated filenames and CI conventions, including fixture workflows and
container files. Any `vendor/` path component is `generated`, hand-written code in a
directory named `vendor` included. Not every lockfile is covered:
`.terraform.lock.hcl` is `source`, and Julia's `Manifest.toml` and `conda-lock.yml` are `config`.

Unrecognised files fall through to `source` on purpose — an unknown file should look like code that
needs review rather than disappear.

## Computed, not estimated

Totals come from `git diff --numstat`. Category rows are required by test to sum to the reported
total. Binary files report no line counts and are counted separately rather than as zero-line text
files.

The range uses three dots (`base...HEAD`), so the comparison is against the merge base and
unrelated commits on the default branch are excluded.

## Structural signal

For a three-dot range (`origin/main...HEAD`, the default) graft is given the **merge base** and the
head, the same base the composition and the exports use, so symbols the default branch gained after
the branch was cut are not reported as removed by it. A two-dot range is compared end to end, as
written. A three-dot range with no merge base leaves the section unavailable, with a
`graft.review_failed` warning naming why. (OUT-20a, OUT-20b)

When graft resolves, the report adds a line path-based classification cannot produce:

```text
**Structural**, from `graft struct review`: 1 file labelled `structural` (2 added, 0 removed, 0 changed symbols), 1 labelled `formatting`. Graft compares method names and parameters. Bodies and modifiers are outside that signature comparison.
```

The report lists each file graft labelled `formatting`. Edits to a body, modifier or
initializer can carry that label. For example, graft labelled `src/classify.ts` as
`formatting` when a new entry changed the `RULES` array in flyingrobots/footprint#43.
The structural counts describe Graft's comparison. The composition counts describe
changed lines and file kinds.

When graft is unavailable the report says so explicitly. It never omits the section silently.

### Structural history cost

flyingrobots/footprint#7 measured what building graft's structural history costs on a repository
that has none, from a cold start, on three repositories (small, medium, large; commands and full
output in that issue's comment):

| Repo | Size | Cold `graft struct review --json` | Full-history `graft index` (no `--path`) |
| --- | --- | --- | --- |
| footprint (small) | 14 commits, 32 files, 4,926 lines | 1.1s wall, no `.git` growth | succeeds: 12 files indexed, 2.3s, `.git` +0.7 MB |
| theme-book (medium) | 17 commits, 41 files, 7,159 lines | 1.3s wall, no `.git` growth | succeeds: 16 files indexed, 3.0s, `.git` +1.1 MB |
| git-warp (large) | 5,027 commits, 3,944 files, 495,627 lines | 23.9s wall, no `.git` growth | refused: `indexHead refused to index 3493 files in one call. Lazy indexing policy allows at most 64 files; pass explicit paths or index on read.` |

graft has no single command that builds a repository's full structural history up front: `graft
index` without `--path` is lazy and capped at 64 files per call, and above that cap it refuses
rather than chunking the work itself. The number that matters for CI is the cost of the first real
call instead — `graft struct review --json` against a cold repository that has never been
indexed. That cost tracked total indexable file count, not the size of the diff being reviewed:
about a second on footprint- and theme-book-sized repositories, about 24 seconds on a
5,000-commit, ~496k-line repository reviewing a 10-commit range.

**Verdict:** a first-run `graft struct review --json` is acceptable inside a CI job at every size
measured here, but because its cost scales with the repository's indexable surface rather than
the pull request's diff, a much larger monorepo should be measured before assuming the same holds.

## Known gaps

- **No call-site analysis yet.** Graft has the primitives — `struct exports`, `symbol blame`,
  `symbol difficulty` — but footprint does not use them yet.
- **Thresholds are fixed.** The 40-file and 50% figures are not configurable.
- **Renames are git's.** The numstat call pins the config settings known to change its counts to
  git's defaults (`-M`, `-l1000`, `--diff-algorithm=myers`, `--no-relative`, `--no-ext-diff`,
  `--no-textconv`, `--ignore-submodules=none`, `core.bigFileThreshold=512m`,
  `core.attributesFile=/dev/null`); other settings, `safe.directory` among them, are read as usual.
  The repository's `.gitattributes` and `.git/info/attributes` still apply, with `diff.<driver>.binary`
  for a driver they name, and so does `core.useReplaceRefs`. For renames: a renamed file is counted once, at its new path, with the lines
  git says changed (`0/0` for a pure rename). A copy is not detected; it counts as a new file.
