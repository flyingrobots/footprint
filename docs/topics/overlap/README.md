# Cross-pull-request overlap

A visible callout names open pull requests whose text merges conflict with the evaluated change,
whose symbol overlap remains possible without a text merge result, or whose edges put them in an
earlier proposed wave. The callout shows a bounded set of pull requests and shared paths. When a
team wants to preserve an ordering across branches in the same repository, it can use a GitHub
stack. Auto-merge for a stacked pull request waits for every pull request below it to meet the
merge requirements. [GitHub stack auto-merge](https://docs.github.com/en/pull-requests/reference/stacked-pull-requests#auto-merge)

In **Intersecting work**, comparisons appear in this order.

1. Text conflicts recorded by Git.
2. Changes to the same symbol.
3. Other changes to the same source file.
4. Changes that share only other files.

Ties go by ascending pull request number. Each comparison lists source paths first.
The report uses space left by the other sections. When space runs short, the report
condenses the issue lists, roles, timeline and graphs before dropping comparisons
from the end of the list. The omission notice counts missing comparisons by kind.
The `footprint.overlap` result retains every comparison.

The overlap result follows the composition, landing plan, blast radius and any
applicable additional results. It answers four questions.

1. **Which open pull requests touch a file this change touches?** Named by number and title.
2. **In what order could the open pull requests land?** As waves, with a reason for every edge
   that forces one.
3. **What is stacked above and below this pull request?** From the listed branch links.
4. **Which merged pull requests touched the same paths on the target?** From Git history and GitHub associations.

It reports. It does not change a branch, does not rebase anything, and is not a gate. It never
writes to the clone: the merges it runs, and the pull request heads it fetches for them, live in a
scratch repository footprint owns ([where merges run](#where-merges-run)).

## Where the facts come from

| Fact | Command |
| --- | --- |
| The open pull requests, their head and base branches and commits, and whether their heads come from forks | `gh pr list --state open --json number,title,isDraft,headRefOid,headRefName,isCrossRepository,baseRefName,baseRefOid --limit 100` |
| What each one changes | GitHub pull request files API, paginated through `gh api` |
| That each head is still the one the files were listed for | the same `gh pr list`, run again after the file lists |
| Each side's changed lines in a shared file | `git diff -U0 --no-textconv --no-ext-diff --no-relative <merge-base> <head> -- ':(top,literal)<file>'`, local and read-only |
| The top-level symbols of that file at each end | `graft read outline <file> --json`, its jump table |
| Whether two heads merge, and which paths conflict | `git merge-tree --write-tree --stdin`; see [Merge results](#merge-results) |
| A pull request head **not in the local clone** | `git fetch --quiet --no-tags --no-write-fetch-head <source> +refs/pull/<n>/head:refs/footprint/pull/<n>` in the scratch repository, the source being the repository gh lists ([fetching](#merge-results)), unless `--no-fetch` |
| The same two facts for a pull request whose head or base commit is still **not in the local clone** | `gh api repos/{owner}/{repo}/compare/<baseRefOid>...<headRefOid>` (merge base and per-file patch) and `gh api -H 'Accept: application/vnd.github.raw' repos/{owner}/{repo}/contents/<path>?ref=<sha>` at the merge base and the head; see [Commits the clone lacks](#commits-the-clone-lacks) |

The `gh` calls and the `git fetch` of a missing head are the whole of footprint's contact with
GitHub, and every one is read-only on GitHub's side. Everything after them is
computation over `{number, title, isDraft, files}` records, which is why the test suite needs
neither the network nor an open pull request on this repository.

Two pull requests are joined by an edge when they change a common file. git then merges the two
heads ([merge results](#merge-results)), and the edge is compared at the
[symbol level](#the-symbol-level), file by file. A file-level overlap is a reason to look; a
symbol-level one is a sharper reason; a conflicted merge says git will stop on those paths. A
clean merge is textual evidence only: it does not say the two changes work together.

## Merged pull requests on the target

Footprint pins the target to the left endpoint of the range or to the separate
`--target` ref. It finds the merge base of that commit and the candidate head.
A first-parent Git log after that base supplies paths changed against each commit’s first parent.
Footprint keeps exact path matches. Both names
of a candidate rename can match. The path lookup includes only literal names.

The GitHub commit association supplies the pull request number. Footprint retains
merged associations for the selected repository. For a named branch, it also verifies
the destination branch, resolving an upstream alias to its configured branch name. If
it cannot connect a named target to the repository, coverage is unavailable. For a raw
commit or tag, it reports the recorded destination in each row because a snapshot has
no single destination branch. The integration commit must be on the same
first-parent history after the merge base. A rebase can associate several commits
with the same pull request, so their paths combine in one row. A direct push with
an empty association contributes no row.
[GitHub commit associations](https://docs.github.com/en/rest/commits/commits#list-pull-requests-associated-with-a-commit)

The Git path scan reads at most 1025 records and filters out descendant-only changes
before applying the limit of 64 matches. Footprint uses the same
32-call GitHub budget as the open-PR symbol analysis. That analysis runs first.
A rate limit ends further API requests. Verifying a rebase integration point
checks at most the first 1025 entries in the target's first-parent range.
When a limit or failure leaves evidence incomplete, the report keeps the verified
rows and shows the limitation.

## Stacked pull requests

Footprint reads the base and head names from the second GitHub listing. It
uses a unique branch from the repository that GitHub listed to distinguish
pull requests at a shared commit. It pins the symbolic ref with the range
commit before listing pull requests. It reads the configured fetch mapping
for a named ref, including a fetch destination under local heads, and
checks that the mapped remote belongs to the listed repository. A local branch can be published under its own name or can track
a different branch. An exact commit match can corroborate either name. When
Git cannot confirm the mapping or read the upstream, only the commit can
identify the pull request. The later listing must identify one pull request before the
report attributes its stack. It puts the nearest open prerequisite first among the pull
requests below and retains each parent link for the pull requests above.
A fork can target a branch in the repository. A similarly named branch in the
fork does not supply a parent for other pull requests in the repository.

The human report shows ⏳ Waits on #N when it finds a direct open prerequisite,
and 🧱 Stacked when it observes a branch link above or below. If it detects a
cycle, it reports the repeated pull request. When GitHub supplies a terminal
base branch, the report names it. A listing at the limit, a head without a
name, or a same-name head of unknown repository identity can leave a parent
unconfirmed. Two confirmed candidates leave the parent ambiguous. The report
also shows when pull requests target the evaluated head branch while the
parent link remains unconfirmed.

Stack evidence comes from the pull request listing. The proposed waves report
file and symbol overlap separately. Read the branch links before applying those
waves to a stack.

## The conflict graph

A node is an open pull request. An edge joins two pull requests whose changed-file lists
intersect, and carries the intersection:

```
#15 ──(docs/topics/output/test-plan.md, test/cli.test.ts)── #16
```

Every edge is in the result's `conflicts`, with `sharedFiles`, a `reason` that names them in
prose, and a `symbolLevel`. An edge is a statement about files, not about semantics: it says these
two pull requests write to the same place.

A pull request with no changed files has no edges. A pull request whose file list `gh` would not
report — a fork whose head is gone, a deleted branch, a failed call — is **not** given an empty
file list, because that would make it look disjoint. It goes to `undetermined`, out of the graph
and out of the waves, and the run emits a `gh.diff_failed` warning.

## The symbol level

For every shared file of every edge, and of every pull request that overlaps this change, footprint
asks whether the two sides change the same **top-level symbols**. graft's `struct diff` cannot
answer that, because it lists only signature-level changes. On this repository at
`65d6a405..3fa62c37` it reported `src/cli.ts` as `=5 unchanged` even though the function
`footprint` had edits in its body. Its lists cover only part of what changed, so two disjoint lists
prove nothing. footprint does the attribution itself, from facts that git and graft each report:

1. **Each side's changed lines.** For a pull request this is `git diff -U0` from the merge base of
   its head commit and the base commit `gh` reported (`baseRefOid`). A local branch tip never
   stands in for it: a fork's `origin/main` can already hold the head, which would make the diff
   empty. For this change it is the same diff over the range's own merge base, the one
   `rangeBase()` gives every other section, with both ends pinned to commit ids when the run
   starts. The diff reads raw content (no textconv, no external driver) and takes the path
   root-relative and literally, so it describes what graft is given. A whitespace-only line counts
   for a symbol whose span holds it, since indentation inside a template literal is content. Outside
   every span it counts toward nothing, so an added function and the blank line before it do not
   read as an edit outside every symbol.
2. **The spans of the file's top-level symbols.** These come from the jump table of
   `graft read outline --json` (`graft.cli.read_outline` 3.x), taken at the merge base for removed
   lines and at the head for added ones. The file's content at each end is written to a private
   temporary directory, outlined there, and the directory is removed when the run ends.
3. **Attribution.** A changed line belongs to every symbol whose span holds it. A line that no span
   holds (a comment, an import or top-level code) counts toward that side's `outside`.

A file is then:

| Level | When | Carries |
| --- | --- | --- |
| `symbol-overlapping` | the two sides name a common symbol | each side's `symbols` and `outside`, and the `shared` symbols |
| `symbol-disjoint` | no common symbol, and at most one side has lines outside every symbol | each side's `symbols` and `outside` |
| `undetermined` | anything else | a `code` and a `reason` |

An edge is `symbol-overlapping` if any of its shared files is, and `symbol-disjoint` only if every
one is. Otherwise it is `undetermined`.

**A rename is never read as disjoint.** graft's diff reads `alpha` -> `gamma` as one symbol removed
and another added. Here the removed line sits inside `alpha`'s span at the merge base, and the added
line sits inside `gamma`'s span at the head. The side therefore names both symbols, and it overlaps
anything that touches either name.

**The granularity is top-level.** graft's jump table lists top-level symbols only, so a class is one
symbol. Two pull requests that change different methods of one class are reported as
`symbol-overlapping` on the class. Doc comments above a function lie outside its span.

**When in doubt, undetermined.** Every code:

| Code | Why |
| --- | --- |
| `graft.not_resolved` | graft could not be resolved, so the file is compared by name only |
| `language.unsupported` | graft has no grammar for the file's extension (Markdown, for one); no graft call is spent on it |
| `graft.outline_failed`, `graft.outline_unreadable`, `graft.outline_refused`, `graft.outline_partial` | graft exited non-zero, answered a contract footprint does not read, refused the file, or returned a partial outline |
| `graft.outline_timeout` | a graft call did not answer within the timeout and was stopped |
| `budget.spent` | the run's outline budget was used up before this file was reached |
| `gh.head_unknown` | `gh` did not report the pull request's head commit |
| `gh.head_moved` | the head commit differed, or was missing, when `gh pr list` was asked again after the file lists, so the files and the commit are not one snapshot |
| `gh.base_unknown` | `gh` did not report the base commit (`baseRefOid`); a local branch tip is not a substitute |
| `git.head_missing` | the head commit is not in the local repository and the GitHub API fallback was not available (no base commit reported); `git fetch origin pull/<n>/head` makes it available. A fork's pull request is usually the case |
| `git.base_missing`, `git.merge_base` | the base commit is not in the local repository and the fallback was not available (`git fetch origin` makes it available), or Git found no common commit or could not read the merge base |
| `gh.remote_failed` | a `gh api` call for a commit the clone lacks failed; the reason carries gh's message and the local `git fetch` remedy |
| `gh.rate_limited` | a `gh api` call hit the rate limit; no further call is made that run |
| `gh.timeout` | a `gh api` call did not answer within its timeout and was stopped |
| `gh.budget_spent` | no read remained for this file after reserving reads for other evidence |
| `gh.compare_unpinned` | the compare did not state its merge base as a commit id, or was unreadable, so the comparison is not pinned to exact commits |
| `gh.compare_incomplete` | the compare did not list the shared file (its file list is capped) |
| `gh.patch_unavailable` | the compare lists the file without a patch (binary, very large) or as renamed |
| `gh.content_too_large` | the file's content at a commit is over 1 MiB |
| `symbols.file_unchanged` | the side is listed as changing the file, but its own diff changes no line of it, so the list and the commits disagree |
| `git.diff_failed`, `git.show_failed`, `git.binary` | Git could not give the changed lines, complete the local object check, or read the content, or the file is binary |
| `symbols.outside` | both sides change lines outside every symbol, which no symbol can tell apart |
| `symbols.not_analysed` | no symbol analysis was run, as in a library call to `computeOverlap` that did not pass one |

### Bounded

graft can be slow on large files, so the analysis has three limits:

- **What is analysed.** Only the shared files of pairs that share a file. The overlaps with this
  change come first, then the edges in order of pull-request number.
- **How many outline calls are made.** At most 24 graft outline calls per run (`OUTLINE_BUDGET` in
  `src/symbols.ts`). Outlines are cached by blob and path, so two pull requests cut from the same
  commit share the merge base's outline at no extra cost. The path is part of the key because graft
  picks the grammar, and may refuse a file, by its path. A pair with one side already undetermined
  (a head that is not local, say) spends no outline call at all.
- **How long each call may take.** Each call is stopped after 20 seconds (`OUTLINE_TIMEOUT_MS`).
  The deadline covers reading graft's output as well as waiting for it to exit, so a child process
  that keeps the pipe open cannot hold the run past it.

Past either limit the file is `undetermined` with the reason. `symbolAnalysis` on the result
records the calls made, the budget and the timeout. If the temporary directory cannot be removed at
the end, the run carries a `symbols.cleanup_failed` warning and keeps the levels it computed.

### Commits the clone lacks

A pull request's head that is not in the local repository is fetched first into footprint's
scratch repository ([where merges run](#where-merges-run)). The symbol level reads its objects
from there through `GIT_ALTERNATE_OBJECT_DIRECTORIES`, so it reads that side locally while the
clone stays unwritten.
When that cannot happen (`--no-fetch`, a failed fetch, the fetch budget spent, or a base commit the
clone lacks, which is never fetched), footprint reads that side over the GitHub API with `gh`,
pinned to exact commit ids:

- **`gh api repos/{owner}/{repo}/compare/<baseRefOid>...<headRefOid>`** answers with the merge base
  (`merge_base_commit.sha`) and, for each changed file, the patch from that merge base to the head.
  That is the comparison `git diff <merge-base> <head>` makes locally. `gh pr diff` is not used,
  because it diffs against the pull request's *current* merge base, which can differ from the one
  the two commits pin.
- **`gh api -H 'Accept: application/vnd.github.raw' repos/{owner}/{repo}/contents/<path>?ref=<sha>`**
  gives the file's content at the merge base (for removed lines) and at the head (for added
  lines), which graft outlines exactly as it does a local blob.

The file's record carries `github: ["a"]`, `["b"]` or both, naming the sides this way, and
`--human` says so beside the file. The fallback holds to the same rule as the rest: the file is
`undetermined`, with a code, whenever the comparison is not exact. A compare with no commit-id
merge base, a file with no patch or a rename, a file the compare did not list, a failed call, a
rate limit, a timeout, a call past the budget and a file over 1 MiB each have a code (table above).
A head that moved, or a base `gh` did not report, spends no call at all.

Only full commit ids and the file's own path (each segment percent-encoded) are sent, every call
is a GET, and `{owner}/{repo}` is `gh`'s own placeholder, filled from the clone's remote. The calls
are bounded like the outline calls: at most 32 per run (`REMOTE_BUDGET` in `src/remote.ts`), each
stopped after 20 seconds (`REMOTE_TIMEOUT_MS`), cached by request, and none after a rate limit.
`symbolAnalysis` records `remoteCalls`, `remoteBudget` and `remoteTimeoutMs`.

### Merge results

The symbol level says which top-level symbols two pull requests touch in a shared file. It cannot
say whether git would conflict, and on two real repositories it left 173 of 175 shared-file edges
undetermined (flyingrobots/footprint#79). Footprint asks Git for the three-way merge and
conflicted paths (flyingrobots/footprint#80). `@git-stunts/plumbing` runs
`git merge-tree --write-tree --stdin` in an isolated session using the scratch object store.
Pairs with the same merge base share a process and that base supplies the committed
attributes (flyingrobots/footprint#105). Footprint checks:

- **every edge**, the two pull requests' heads: the edge's `merge`;
- **every overlapping pull request**, against this change's head: the entry's `merge`;
- **this change against its base's tip**: `baseMerge`.

Each `merge` is one of three results:

| `result` | Means | Carries |
| --- | --- | --- |
| `clean` | git merges the two heads with no conflict | nothing more |
| `conflicted` | git stops on these paths | `paths`, sorted, each once |
| `unavailable` | there is no answer, and why | a `code` and a `reason` |

The `unavailable` codes:

| Code | When |
| --- | --- |
| `merge.not_run` | the merge was not attempted: no head commit for this change, or none for its base |
| `merge.budget_spent` | this run's merges are spent (300 pair attempts) |
| `git.merge_tree_unsupported` | isolated merge sessions require Git 2.43 or later |
| `git.merge_tree_failed` | the batch failed, or the two commits have no common commit. The reason carries Git's message when available. A missing object also removes the scratch repository, which the next run rebuilds |
| `merge.scratch_failed` | the scratch repository could not be created or pointed at the clone, or something footprint did not make sits at its path; the reason says why |
| `git.partial_clone` | the clone is a partial clone, so blobs a merge reads are missing, and reading them would fetch them into the clone; a full clone makes them available |
| `git.shallow_clone` | the clone is shallow, so the history a merge base needs is missing; `git fetch --unshallow` (in actions/checkout, `fetch-depth: 0`) makes it available |
| `git.timeout` | a merge batch (10 s) or a fetch (30 s) did not answer and was stopped |
| `git.head_missing` | a head is not in the clone and was not fetched: `--no-fetch`, the fetch budget (100) spent, or gh reported no head; the reason names the `git fetch <source> pull/<n>/head` to run |
| `git.fetch_failed` | `git fetch` failed; the reason carries git's first line |
| `git.head_moved` | the fetched `refs/pull/<n>/head` is not the commit gh listed: the pull request moved during the run, so it is not merged at a head the rest of the run did not see. The fetched ref is deleted |

**Fetching.** A head the clone lacks is fetched by default, the maintainer's decision on
flyingrobots/footprint#80, into the scratch repository:
`git fetch --quiet --no-tags --no-write-fetch-head <source> +refs/pull/<n>/head:refs/footprint/pull/<n>`.

- **The source** is the repository `gh` lists pull requests from (`gh repo view`), reached through
  the clone's own remote for it when one matches, so its transport and credentials apply; else
  that repository's URL. When `gh` cannot say, it is origin, as the clone resolves it. A relative
  path is made absolute against the clone.
- **The environment** is the user's, so credential helpers work, without the variables that point
  git at a repository (`GIT_DIR` and its kin, which git itself sets in hooks, aliases and linked
  worktrees). The clone's own `http.*`, `credential.*` and `url.*` settings are passed along,
  since its configuration does not apply in the scratch repository; nothing else of it is.
- **A head counts as fetched** only when its ref names it. A failed fetch can leave objects
  without their history, and those are never merged. `mergeAnalysis.fetched` counts finished
  fetches; the budget counts attempts.
- **The overlap's reads in the clone never fetch.** Every git call the overlap makes into the
  clone sets `GIT_NO_LAZY_FETCH=1` (honoured by git 2.45 and later), and a partial clone is a
  stated limitation for the merges and the symbol level, which read no blob from it. The
  composition's diff and the call-site scan are another matter: in a partial clone, git fetches
  the blobs they read, as any `git diff` there does, and the effects declaration says so.
- **Credentials stay off the command line.** The clone's `http.*`, `credential.*` and `url.*`
  settings reach the fetch as `GIT_CONFIG_COUNT`/`KEY`/`VALUE` environment variables, never as
  `-c` arguments. The user's hooks do not run in the scratch repository.
- **After a fetch times out or cannot reach the remote**, the rest are not attempted that run, and
  their edges say so.

The clone is not written. `--no-fetch` turns fetching off, and such an edge is `unavailable` with
the command to run.
`mergeAnalysis` on the result records `fetch`, `mergesRun`, `mergeBudget`, `mergeTimeoutMs`,
`fetched`, `fetchBudget` and `fetchTimeoutMs`, so the bound is checkable. Each ordinary pair is attempted at most once per run, however often
it is requested. The budget counts pairs. The timeout applies to each batch and separately
to each checkpoint merge.

**Waves.** A `conflicted` edge separates waves and a `clean` one does not. With no merge result
(`unavailable`), the symbol level decides, as the decision below describes.

### Where merges run

Decided in [ADR 0001](../../adr/0001-merges-run-in-a-footprint-owned-scratch-repository.md). In
the user's clone, `merge-tree` reads the checked-out `.gitattributes`, `.git/info/attributes` and
every configuration file, so its answer would depend on the user. So it runs in a bare **scratch
repository**, one per clone, under `$XDG_CACHE_HOME/footprint/scratch/` (default
`~/.cache/footprint/scratch/`):

- **Ownership.** footprint writes to or deletes only a directory it can show it made for this
  clone: a real directory (not a symlink) directly inside `scratch/`, holding a
  `footprint-scratch` marker that names the clone. Anything else already at that path is left
  untouched, and the edge is `merge.scratch_failed` with the path to move aside. A new scratch
  repository is made beside its final path, marker and all, and renamed into place, so runs racing
  on one clone all find a finished one. A scratch repository whose clone no longer exists is
  removed, under the same ownership test.
- **Object format.** It is made with the clone's object format, so a SHA-256 repository merges.
- **A shallow clone** is a stated limitation (`git.shallow_clone`): the history a merge base needs
  is not there. So is **a partial clone** (`git.partial_clone`): the blobs a merge reads are not
  there, and the scratch repository cannot fetch them on demand.
- **Removed during a run** (after a missing object, or by another run), the scratch repository is
  reported as `merge.scratch_failed` for every later merge in that run, and made again on the
  next. Half-made `.new-*` directories older than an hour are swept.
- **Objects.** Its `objects/info/alternates` names the clone's object store, so nothing is copied.
  Fetched heads and merged trees are its own objects. Plumbing's private session directory
  uses that object store and is removed when the batch ends.
- **No user configuration.** Every merge runs with no `GIT_*` variable from the caller,
  `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `GIT_ATTR_NOSYSTEM=1` and
  private Git configuration that disables personal attribute files. Revert checkpoints
  use footprint's own isolated scratch Git configuration.
- **The repository's attributes.** `--attr-source` reads `.gitattributes` from the two commits'
  merge base: the repository's committed merge rules apply, and nobody's checkout or personal
  attributes do.
- **The fetch keeps the user's configuration**, since a credential helper may be needed, and a
  fetch cannot change a merge result.
- **Pruning.** Each run deletes `refs/footprint/pull/<n>` for every pull request `gh` no longer
  lists as open. Git deletes the stale refs in one transaction, requiring the object IDs it
  just listed so a concurrently changed ref is preserved. It skips pruning with a truncated
  list, so a pull request past the limit is
  never pruned. GitHub keeps `refs/pull/<n>/head` after a pull request closes, so the open list is
  the test, not the remote.

### Decision: a symbol-disjoint edge does not separate waves

Since flyingrobots/footprint#80 this decides only when the edge has no merge result: a merge
result, when there is one, decides instead.


This decision was made under the owner's delegation of 2026-11-22 and is recorded on
flyingrobots/footprint#33. The owner may overrule it.

- A **symbol-disjoint** edge stays in `conflicts`, with each side's symbols named. footprint
  reports; it does not judge. The edge does **not** put the two pull requests in different waves.
- A **symbol-overlapping** or **undetermined** edge separates waves, just as every edge did before
  symbol-level analysis existed.

Symbol-disjoint is **not** a claim that git will merge the two cleanly. Two pull requests that each
append a different function at the end of one file are symbol-disjoint, and git can still report a
textual conflict between them. Predicting textual conflicts is out of scope.

The waves invariant changed from "no two in a wave share a file" to "... unless the edge is
symbol-disjoint", so the result's schema moved to a new major version: `footprint.overlap` 2.0.0. 2.1.0 adds the undetermined codes `gh.head_moved`, `gh.base_unknown` and `symbols.file_unchanged` (flyingrobots/footprint#56). 2.2.0 adds the `github` field, the eight `gh.*` codes of the API fallback and the `remote*` fields of `symbolAnalysis` (flyingrobots/footprint#55); nothing else in the record changed. 2.3.0 adds `merge` on every edge and every overlapping pull request, `baseMerge` and `mergeAnalysis` (flyingrobots/footprint#80); a merge result now decides an edge's waves, and the symbol level decides only without one. 2.4.0 adds the branch-link stack around the evaluated pull request (flyingrobots/footprint#143).

### On a real pair

Captured on 2026-11-22: footprint on flyingrobots/taskalisk#21's range
(`origin/main...ff6eb7a0`), with #19 and #66 open. Abridged to the #19 entry:

```
- **#19** fix: validate edge edits before optimistic publication _(draft)_ — `skills/taskalisk/SKILL.md`, `skills/taskalisk/scripts/taskalisk.py`, `tests/fake_gh.py`, `tests/test_taskalisk.py`
  - `skills/taskalisk/SKILL.md`: symbol level undetermined — graft has no grammar for .md files, so the file has no symbols to compare
  - `skills/taskalisk/scripts/taskalisk.py`: the same symbols — `collect_frontmatter_dag`, `compile_from_github`
  - `tests/fake_gh.py`: the same symbols — `main`
  - `tests/test_taskalisk.py`: different symbols — this change `CrossRepositoryPRs`; #19 `Mutation`, `Parsing`, `Trust`
```

The symbol sets for both Python files match an independent check: Python's own `ast` spans for
top-level definitions, applied to the same `git diff -U0`.

## Merge waves

Wave 1 is a set of pull requests the planner does not separate: no two of them share a file,
except across a symbol-disjoint edge. It is a plan, not a guarantee that they merge in any order.
Two pull requests across a symbol-disjoint edge can still conflict textually when git merges them
(see the decision above), so check for that before landing them together.
Wave 2 is the same for what is left, and is planned after wave 1. The assignment is **greedy
first-fit**: the pull requests are sorted by number, and each goes into the first wave that holds
nothing it conflicts with.

```
#15 ─┐
     ├─ wave 1: #15, #17      (no shared file between them)
#17 ─┘
#16 ──── wave 2: #16          (after wave 1: shares two files with #15)
```

Two properties worth being plain about:

- **It is deterministic.** The input is sorted by pull-request number first, so the plan does not
  depend on the order `gh` happened to list them.
- **It is a proposal, not a minimum.** Greedy colouring of a conflict graph can use more waves
  than the graph strictly needs. footprint says what it computed; it does not claim the plan is
  optimal, and there is no attempt to minimise the wave count.

The algorithm is a **reimplementation** of graft's `findParallelGroups`
(`src/operations/footprint-parallelism.ts`), which groups non-overlapping `{tool, files, symbols}`
footprints for concurrent execution. Swap "tool call" for "pull request" and it is merge-wave
planning. It is reimplemented in `src/overlap.ts` rather than imported because footprint depends
on graft's **CLI contract** and never on its source: graft's package barrel does not export the
function, so importing it would mean reaching into `node_modules/@flyingrobots/graft/dist`, which
is exactly the coupling [`AGENTS.md`](../../../AGENTS.md) forbids. graft's substrate is slated to
be rewritten; twenty lines of greedy first-fit is a cheaper thing to own than that coupling.

## The pull request under review

A report on an open pull request must not list that pull request against itself. `self` carries
the number of the open pull request whose **head commit equals the range's resolved head commit**
(`gh pr list --json headRefOid` against `git rev-parse <head>^{commit}`). It is excluded from
`overlapping`, and from the count in `summary` ("1 of 2 other open pull requests"), and kept in
the waves, because it still has to land somewhere in the order. `--human` runs print a step naming it.

When a commit matches multiple pull requests, a unique branch verified in
the listed repository can break the tie. The branch can also identify a
same-repository pull request when no commit matches. Branch identity can
come from `HEAD` on a branch, a local branch, or a mapped remote-tracking
ref. A raw commit or an unmapped tag supplies only the commit. If several pull requests
remain indistinguishable, `self` uses the lowest number and the stack is
withheld.

`self` is always present on an available result and is null when no pull request matches: the
branch has none yet, or the range is not an open pull request's head.

## When gh cannot answer

The section is **stated, never omitted**. An overlap section that silently disappears reads as
"nothing overlaps", which is a different and possibly false claim. So `overlap.available` is
`false`, with a stable `code`, `gh`'s own message as the `reason`, and a `summary` that says the
limitation in one sentence. The run still exits 0, and the composition result is unaffected.

The codes are listed in [the output reference](../output/README.md#errors).

## What is not here

- **Textual conflict prediction.** A symbol-disjoint edge says the two change different symbols,
  not that git will merge them cleanly.
- **Symbols below the top level.** Methods of one class are one symbol, because graft's jump table
  is top-level only.
- **Performing merges.** footprint proposes an order; a human merges.
- **Pull requests beyond the limit.** 100 open pull requests are listed; if the list comes back at
  the limit, `truncated` is true, a `gh.list_truncated` warning is emitted, and the comment says
  there may be more.

## The contract ledger

The requirements and evidence for this result live with the rest of the output contract, in
[`docs/topics/output/test-plan.md`](../output/test-plan.md) as OUT-8 and its rows: one result type
per message, one ledger for the messages.

## Reading it

### Remote reads

A report shares at most 32 evidence requests across GitHub and dependency registries
(`remoteAllowance` in `src/remote.ts`). This count excludes repository discovery,
open pull request listings, changed-file listings and Git fetches. Cache hits cost nothing.
Each reader has a minimum reservation. It can spend extra reads from the unreserved pool.
When a stage finishes, later stages can use its unused reservation.

| Report label | Evidence | Reserved reads |
| --- | --- | ---: |
| tests | Base and head check runs | 2 |
| symbols | Commit comparisons and file contents | 3 |
| patches | Added lines on other pull requests | 1 |
| merged | Pull requests associated with commits on the target | 1 |
| pulls | Pull request links, dates and reviewers | 4 |
| issues | Linked issue states and dependencies | 4 |
| search | Open issue mentions | 4 |
| registry | Dependency metadata | 2 |

_Table. Minimum reservations within the shared allowance, tested in `test/remote-budget.test.ts`._

If the allowance blocks a read, the human report shows **Remote reads** once with the
number used by each reader. A reader can run out before the total reaches 32. GitHub
rate limits still stop GitHub reads even if reservations remain.

### Issue search and linked issues

The open issue search looks for changed paths and changed exported names in GitHub Search.
Footprint checks each returned candidate's title and body for the literal path or the whole-word
identifier. Common symbols show GitHub's candidate count. The scan uses at most 12 searches
and shares the run's remote budget. Search rate limits and incomplete results remain visible.

The linked issues fold lists issues mentioned by the evaluated pull request or a pull request
that shares a changed path. Footprint combines GitHub's closing references and issue links in
the body HTML rendered by GitHub. It looks up at most 128 distinct references in GraphQL
batches of up to 32 per repository. An unavailable issue leaves the other answers intact.
References that resolve to the same issue share one row. Each row shows its source pull requests,
issue state, and dependencies declared in the issue's `issue-dag/2` frontmatter. GitHub read
failures and budget limits appear as unavailable evidence.

When the branch listing verifies a stack, the report includes a Git graph of its branch
links and highlights the evaluated pull request. Pull request numbers label the branches. The diagram uses a schematic base node.
A separate figure can show proposed conflict-wave groups when a stack graph is present.
The wave groups carry no required order. A listing with no verified order leaves out the graph.

The pull request roles fold lists PR authors, requested reviewers and declared owners of
shared files for overlapping, stacked and recently merged pull requests. Authors and review
requests come from GitHub. Declared owners come from CODEOWNERS at the pinned comparison
base. Team names are labeled and GitHub mentions are suppressed.

The intersecting work timeline charts each measured pull request from its GitHub opening
time to its merge time or the saved evaluation time. Lifetimes retain seconds so a
same-minute merge stays visible. The axis displays minutes in the viewer’s time zone. The chart passes epoch milliseconds to Mermaid. A table gives the displayed merges’ exact UTC endpoints. The Stack order section uses Mermaid's `after` for branch dependencies.
The ordering markers leave the measured lifetime bars in place and use a separate marker for the evaluated pull request. The report accounts for
unavailable dates and measured pull requests omitted for space.

Footprint also scans added lines from open PR patches for names of exports this change removes
or re-signs. Each whole-word match names the PR and head-side path and line. Those are lexical
mentions, which can appear in code, comments or strings. When the final listing confirms the evaluated PR’s head,
a match separates its wave from the peer’s even when their changed paths are disjoint.
The scan requests up to eight patches and accepts up to 256 KiB per patch. The report names
listed PRs for which evidence was unavailable or incomplete. A listing limit can leave other
PRs outside the scan.

The JSON Lines result is `footprint.overlap` 2.10.0. `--human` shows its summary in **Intersecting work**. The folds hold shared paths, the symbol and text-merge comparisons, and any proposed waves. A report with neither shared paths nor added-line export name matches involving the evaluated PR labels waves for other PRs separately. Bounded lists state how many entries they leave out. [Output reference](../output/README.md#footprintoverlap-2100).
