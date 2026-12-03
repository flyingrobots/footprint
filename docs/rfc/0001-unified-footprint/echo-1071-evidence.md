# Echo #1071 replay evidence

On 2026-12-02, the RFC replay used a uniform random draw from the 30 records returned by `gh pr list --repo flyingrobots/echo --state closed --limit 30`. The command returned merged and unmerged closed PRs. The draw selected [Echo #1071](https://github.com/flyingrobots/echo/pull/1071), “docs: rule how the bound U is computed and carried (C008)”, on the first draw from that pool.

## Inputs and commands

The composition, structure, export and landing evidence describes the historical PR. Open-PR evidence is a live snapshot from the replay. The exact inputs distinguish the two.

| Input | Value |
| --- | --- |
| Historical base | [`2e11d01a2e6cdf5e61f2e004a25ac607b2d5afa6`](https://github.com/flyingrobots/echo/commit/2e11d01a2e6cdf5e61f2e004a25ac607b2d5afa6) |
| Historical head | [`d0f9c2839af19130821b345614c00b5b80f582ab`](https://github.com/flyingrobots/echo/commit/d0f9c2839af19130821b345614c00b5b80f582ab) |
| Merge commit | [`2ab3f741a0bf833158ab02f4631d403a96bdd0e8`](https://github.com/flyingrobots/echo/commit/2ab3f741a0bf833158ab02f4631d403a96bdd0e8) |
| Observed `main` | [`1aac89b8f831047137cfc10c0c2dbba7ec8a0b18`](https://github.com/flyingrobots/echo/commit/1aac89b8f831047137cfc10c0c2dbba7ec8a0b18) |
| Run timestamp | 2026-12-02 08:34:14 UTC |
| Footprint implementations | Published `@flyingrobots/footprint@0.7.1` and checkout `336e7b986` |

_Table 1. The first parent of the merge commit is also the merge base for this PR. Its second parent is the evaluated head._

In a scratch Echo clone with those commits fetched and the historical head checked out, run the published CLI and the pinned Footprint checkout. Set `FOOTPRINT_CHECKOUT` to the path of that checkout.

```bash
base=2e11d01a2e6cdf5e61f2e004a25ac607b2d5afa6
head=d0f9c2839af19130821b345614c00b5b80f582ab
merge=2ab3f741a0bf833158ab02f4631d403a96bdd0e8
target=1aac89b8f831047137cfc10c0c2dbba7ec8a0b18
git rev-list --parents -n 1 "$merge"
git merge-base "$merge^1" "$head"
git merge-base --is-ancestor "$merge" "$target"
git diff --numstat "$base" "$head"
bunx @flyingrobots/footprint@0.7.1 "$base...$head" --human --max-chars 57344 > published.md
bun "${FOOTPRINT_CHECKOUT:?set the Footprint checkout}/src/cli.ts" "$base...$head" > baseline.jsonl
```

_Listing 1. The exact historical range and the read-only CLI commands. The live GitHub listing can change between runs._

The Git totals match GitHub's PR metadata: three files, 427 insertions and 49 deletions.

## What the runs established

The published report and the checkout agreed on composition, the export result and the set of open shared-path PRs. The checkout added text-merge evidence.

| Evidence | Result |
| --- | --- |
| Composition | `CHANGELOG.md` +10/−0; `docs/architecture/one-admission-path-decisions.md` +14/−0; `docs/architecture/one-admission-path.md` +403/−49. All classified as docs. |
| Structure and exports | Graft found zero structural symbol changes and zero added, removed or re-signed exports. |
| Landing | Version guard on `CHANGELOG.md`; source guard rule inapplicable; no declared after-merge steps. |
| Shared paths | Six of seven open PRs had a shared path. The file listing for #1029 was unavailable, reported as `gh.diff_failed`. |
| Text merges | The pinned historical base merged cleanly with the evaluated head. Of the six pairs between the evaluated head and open PR heads, #974 conflicted and the other five merged cleanly. |
| Wave proposal | The released CLI proposed six waves for the open overlaps. The checkout proposed three using text-merge evidence for the open PR pairs. The mockup uses the pairwise findings and omits a merge-order chart for the already-merged subject. |

_Table 2. Measured replay results. The overlap counts and proposals describe the open heads seen on 2026-12-02._

The recorded conflict includes `CHANGELOG.md` and seven additional paths reported by Git. A second `git merge-tree` invocation reproduced the same eight paths with the historical head and [#974's sampled head `c2ec84731481f231ff60f303a5c499ca23f9181b`](https://github.com/flyingrobots/echo/commit/c2ec84731481f231ff60f303a5c499ca23f9181b). Merging #974 into the observed current target is a separate comparison.

## What the prototype adds

The [mockup](echo-1071-mockup.md) is an editorial Markdown render over the checkout's result lines and additional read-only observations. It exercises layout, status precedence, badges, the timeline and source citations.

- **Merged status.** GitHub's merged timestamp and Git ancestry establish that the merge is in the target's history. An independent ordered-line check used added lines from `git diff --unified=0` and searched each observed target blob. It found all additions in order in `CHANGELOG.md` and did not find that sequence in either architecture document. The mockup uses the RFC's proposed **Merged into** wording.
- **Heading placement.** The prototype assigned added and removed lines to their enclosing level-two headings in the head and base blobs, respectively, ignoring fenced code. It reconciled the counts per file against `git diff --numstat`.
- **Contacts, linked issue and timeline.** The prototype joined the open PR snapshot by PR number, read the target's `CODEOWNERS`, and resolved the evaluated change's closing issue from `gh pr view`. The timeline uses GitHub's UTC opening and merge times and ends open bars at the recorded replay time. It excludes #1029 because the shared-path relationship was unknown.
- **Unexercised features.** The replay did not execute Echo tests. It did not add a contract watcher or credential or guard detection, recover the open-PR landscape at merge time, or publish any comment. The sample has no changed export to drive ownership or call-site annotation.

This replay illustrates the difference between a change that landed, a change whose original additions remain verbatim, and a comparison between specific heads.
