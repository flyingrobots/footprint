# Persisted-format signals in merged changes

The trial compared ten landed changes with their first parents on 2026-12-02 UTC. Five
introduced a data format at a producer, consumer or database boundary. Five control
changes touched nearby code, tests, documents or human output. The sample was selected
for this comparison and does not estimate prevalence across repositories. Annotated types
and lexical references cover only formats represented in the repository.

The path signal identified both schema or migration-directory changes and missed the three
other format changes. The decoder and recovery name signal flagged four format changes
and two controls. In two of the four flagged format changes its evidence pointed to a
different type than the one that established the format change. The annotation signal
found no candidate in the available outlines. This trial supports a schema or migration
path observation with an exact file, and a separate lexical candidate that points to the
evidence for manual inspection. A format or migration heading needs its own evidence.

## Trial results

| Landed comparison | Human reading | Annotated changed types | Schema or migration paths | Decoder or recovery name matches | Unavailable outlines |
| --- | --- | ---: | ---: | ---: | ---: |
| [echo #1211](https://github.com/flyingrobots/echo/pull/1211) · [`be9bc19a…1ca8942a`](https://github.com/flyingrobots/echo/compare/be9bc19aaf636a70b3ba2a489838cc0a73cfa36a...1ca8942aa0bb0e618b6e836bf83f10693a5e2f77) | Format. Adds a canonical grant decoder and encoding and carries the admission basis into durable recovery. [File](https://github.com/flyingrobots/echo/blob/1ca8942aa0bb0e618b6e836bf83f10693a5e2f77/crates/warp-core/src/echo_operation/bounded_read_grant.rs) | 0 | 0 | 3 | 11 of 40 |
| [echo #715](https://github.com/flyingrobots/echo/pull/715) · [`9c1d9617…c354d531`](https://github.com/flyingrobots/echo/compare/9c1d9617bdd5dd2d27f59a8ee533c68f533605ed...c354d531679861fb7bbd52ab7b7703807909ab86) | Format. Writes and recovers a new checksummed writer-epoch ledger. [File](https://github.com/flyingrobots/echo/blob/c354d531679861fb7bbd52ab7b7703807909ab86/crates/warp-core/src/causal_wal.rs) | 0 | 0 | 4 | 3 of 9 |
| [school #54](https://github.com/flyingrobots/school/pull/54) · [`7e3f7a19…b424a920`](https://github.com/flyingrobots/school/compare/7e3f7a197a8bef2fad4d985ef197158b2c2f0c93...b424a920943f6a8a5226c65ad10d6315a1a66f98) | Format. Introduces SQL tables and a migration runner that applies the schema to the record store. [File](https://github.com/flyingrobots/school/blob/b424a920943f6a8a5226c65ad10d6315a1a66f98/server/db/migrations/0001_init.sql) | 0 | 1 | 0 | 0 of 5 |
| [keep #56](https://github.com/flyingrobots/keep/pull/56) · [`f1c626ac…e4b40824`](https://github.com/flyingrobots/keep/compare/f1c626ac13d65daed2580eb4ed7302c8504fbdc7...e4b408242a149f547ee555a4f161907c3c9dc07d) | Format. First stores and admits complete on-disk version-1 segments with fixed framing, records, and seals. [File](https://github.com/flyingrobots/keep/blob/e4b408242a149f547ee555a4f161907c3c9dc07d/src/adapters/filesystem_segment_stage.rs) | 0 | 0 | 22 | 0 of 101 |
| [footprint #159](https://github.com/flyingrobots/footprint/pull/159) · [`857b85fb…fe3b7f9d`](https://github.com/flyingrobots/footprint/compare/857b85fbbcbc2179dd08215f7aa9b44114bd1808...fe3b7f9de4229a4844ceb532235d00727ecda453) | Format. Adds merged-history fields to the versioned Parley overlap record written to the receipt. [File](https://github.com/flyingrobots/footprint/blob/fe3b7f9de4229a4844ceb532235d00727ecda453/schemas/footprint.overlap.schema.json) | 0 | 1 | 2 | 0 of 41 |
| [echo #784](https://github.com/flyingrobots/echo/pull/784) · [`989521db…96c0257d`](https://github.com/flyingrobots/echo/compare/989521db07aa62adfa5e90c7782e942eee658003...96c0257d85b081ce7bb4fdda74c16e615cd90587) | Control. Changes WAL sync frequency and adds a test. The written record structure is unchanged. [File](https://github.com/flyingrobots/echo/blob/96c0257d85b081ce7bb4fdda74c16e615cd90587/crates/warp-core/src/causal_wal.rs) | 0 | 0 | 1 | 1 of 2 |
| [echo #1071](https://github.com/flyingrobots/echo/pull/1071) · [`2e11d01a…2ab3f741`](https://github.com/flyingrobots/echo/compare/2e11d01a2e6cdf5e61f2e004a25ac607b2d5afa6...2ab3f741a0bf833158ab02f4631d403a96bdd0e8) | Control. Changes architecture Markdown and its Changelog entry. [File](https://github.com/flyingrobots/echo/blob/2ab3f741a0bf833158ab02f4631d403a96bdd0e8/CHANGELOG.md) | 0 | 0 | 0 | 0 of 0 |
| [keep #162](https://github.com/flyingrobots/keep/pull/162) · [`80d23f51…5179ed78`](https://github.com/flyingrobots/keep/compare/80d23f51897085bac34bb5c4db067d0627748e13...5179ed78a74d19a3c24f300acbc5228144e6628a) | Control. Adds compatibility tests and fuzz seeds. The production adapter change registers a test module. [File](https://github.com/flyingrobots/keep/blob/5179ed78a74d19a3c24f300acbc5228144e6628a/src/adapters/store_migration.rs) | 0 | 0 | 1 | 0 of 9 |
| [graft #56](https://github.com/flyingrobots/graft/pull/56) · [`5a1c8a05…9f83c4fd`](https://github.com/flyingrobots/graft/compare/5a1c8a059babb6f6452424e6e2635dab4fdfc6b1...9f83c4fdcfaef3bc8a8edc34167ca4709444da5a) | Control. Describes the storage migration in design documents. The diff changes documentation and DAG assets. [File](https://github.com/flyingrobots/graft/blob/9f83c4fdcfaef3bc8a8edc34167ca4709444da5a/docs/design/CORE_structural-history-schema-and-echo-migration.md) | 0 | 0 | 0 | 0 of 0 |
| [footprint #150](https://github.com/flyingrobots/footprint/pull/150) · [`336e7b98…ee881a3f`](https://github.com/flyingrobots/footprint/compare/336e7b986e88175e52bf24e37d022fa151f0c413...ee881a3f6ae826dbfab09fbdc0047f9088a83472) | Control. Changes human Markdown and widens legacy heading recognition. Marked comments keep the same marker and Changelog format, and Parley result schemas are unchanged. [File](https://github.com/flyingrobots/footprint/blob/ee881a3f6ae826dbfab09fbdc0047f9088a83472/src/render.ts) | 0 | 0 | 0 | 0 of 25 |

_Table 1. A count is an observed candidate count on the retained evidence. An unavailable outline leaves that file side unassessed._

- The path hits were `server/db/migrations/0001_init.sql` in School #54 and
  `schemas/footprint.overlap.schema.json` in Footprint #159. Files outside those
  directories can still change a persisted contract.
- Echo #715's name matches included `WriterEpochLedger` where the WAL loads it.
  Keep #56's matches included `DecodedRecord` in the segment record decoder. These
  point to the format boundary described in the human reading.
- Echo #1211's name signal matched `Contexts`, `InstallationShape` and `Reader`.
  The canonical grant decoder and durable admission change establish the reading.
  The matched names alone could not identify that boundary. Footprint #159's
  `CommitPullRequest` and `PipeDecoder` hits came from reading GitHub or process
  output. Its versioned Parley overlap schema establishes the actual change.
- The two control hits came from `FilesystemWalStore` in Echo #784 and `Plan`
  in a Keep #162 recovery fuzz target. Sync frequency and new fuzz inputs account
  for those hits.

Of 232 outline requests, 15 returned partial outlines. The partials were on 11 Echo
#1211, three Echo #715 and one Echo #784 file sides. No hit on an unassessed side
cannot exclude a changed declaration. The migration SQL file and JSON Schema file are
covered by the path signal. The outline-based signals used source languages only.
Echo #1193 remained open during the study. Its merged successor, Echo #1211, is the
landed trial.

## Method

For each merged PR, record its merge commit from GitHub and use the first parent as
the landed baseline. Run identical commands against the pinned pair. Use the compare
links in Table 1 for the commits. Find both touched sides of each hunk with a nonzero
line count. Count either side once per changed outlined span for the annotation and use
one lexical result per type name and side for the decoder or recovery signal.

```bash
git diff --name-status -z --no-renames --no-ext-diff --no-textconv --ignore-submodules=none "$base" "$head" --
git diff --unified=0 --no-renames --no-ext-diff --no-textconv --ignore-submodules=none "$base" "$head" -- "$path"
git show "$ref:$path" > "$scratch/$(basename "$path")"
graft --cwd "$scratch" read outline "$(basename "$path")" --json
git grep -n -I -w -F -e "$name" "$ref" --
```

The trial used Graft 0.14.0 and the `graft.cli.read_outline` 3.x jump table. The trial checked `.rs`, `.ts`,
`.tsx`, `.js`, `.jsx`, `.py` and `.proto` file sides. Intersect hunk lines with
a struct, enum, type, interface, class or record span. The annotation lookup examined
the five lines before the span start and up to two lines after it inside the span
for Rust `serde` or `Serialize` and `Deserialize` derives, `@Entity`,
`BaseModel` or a protobuf message declaration. The path lookup matched full ancestor
components `schema`, `schemas` or `migrations`. The name lookup accepted a
whole-word mention in one of the source extensions above if the line contained a
`deserialize`, `decode`, `recover` or `replay` word or the path had a
`decode`, `decoder`, `recovery`, `recover` or `wal` component. The lookup
excluded the declaration span, test and fixture directories, and `.test.` and
`.spec.` files. It could still match fuzz or integration harness code outside those
paths.

Manual reading checked the changed producer, decoder, record, SQL or output schema
and the changed behavior in the controls. No tagged type, path or name match was
used to assign the human label. No migrations, changed code or tests from the trial
pull requests were executed.
