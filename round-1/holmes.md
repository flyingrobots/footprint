# Holmes: PR #294, Prepare Footprint 0.8.3 (round 1)

Reviewed head: `0df00b1b89112871fa4c8128483bfccd1f0626df`. Reviewer basis: fresh subagent context (Claude Opus 5.5), given the Holmes packet, the case header and a detached worktree of the head. Plain voice. Frozen testimony, reproduced verbatim below.

---

The release preparation follows `docs/workflows/release/README.md`, and all five acceptance criteria hold on source inspection. I raise no findings that need a repair, only two informational notes. I ran no tests, as the triage scope asked. CI on the pull request was still running when I looked.

## Reading and execution basis
- **Source inspection only.** Worktree at `0df00b1b89112871fa4c8128483bfccd1f0626df`. I read:
  - the diffs `ad7501e..HEAD` and `v0.8.2..ad7501e`, plus the commit list for `v0.8.2..HEAD`;
  - `CHANGELOG.md`, `README.md`, `package.json`, `package-lock.json`, `RELEASE.md`, `docs/workflows/release/README.md`, `.github/workflows/release.yml` and `test/release.test.ts`;
  - `src/merge-status.ts`, `src/footprint.ts` (numstat parsing), `src/adapters/git/numstat.ts`, and the relevant parts of `src/cli.ts` and `src/render.ts`.
- **GitHub, read only.** `gh pr view 294` and `gh issue view 293`.
- **Not run.** No tests, no typecheck, no manifest check, no `npm install --package-lock-only`. All workflow judgments below are source reasoning.
- **Not read in depth.** The bodies of the tests added in #292 and the full logic of #292; both were outside scope.
- **No notes written** to the evidence directory.

## Claims

**H-C-1: The pull request follows release procedure steps 1 to 3 and leaves `## [Unreleased]` empty.**
- Assessment: SUPPORTED. Basis: SOURCE.
- The one Unreleased entry moved under `## [0.8.3] — 2026-12-07`, and `## [Unreleased]` above it is empty (`CHANGELOG.md:6-12`).
- `package.json:3` and `package-lock.json:3,9` both say 0.8.3.
- The README status line says **v0.8.3** (`README.md:109`).
- Steps 4 and 5 (merge with green CI, then tag) come after merge. CI "test" was IN_PROGRESS when I read it.
- Limit: I did not run `npm install --package-lock-only`. I infer that a lockfile already in sync would change only those two lines, but I did not reproduce it.

**H-C-2: The release workflow's tag/version check passes for v0.8.3.**
- Assessment: SUPPORTED. Basis: SOURCE.
- `release.yml:39-47` compares the tag with `package.json` `version`, which is 0.8.3.

**H-C-3: The dated changelog heading check passes, in the workflow and in the local test.**
- Assessment: SUPPORTED. Basis: SOURCE.
- `grep -nE '^## \[0\.8\.3\] — [0-9]{4}-[0-9]{2}-[0-9]{2}$'` matched `CHANGELOG.md:8` exactly once. That is the workflow regex at `release.yml:52`, and the separator is an em dash.
- `test/release.test.ts:40-46` uses the same rule and requires exactly one heading.

**H-C-4: The release job will take its notes from the right changelog section.**
- Assessment: SUPPORTED. Basis: SOURCE and INFERENCE.
- The awk at `release.yml:109` starts at `## [0.8.3]` and stops at `## [0.8.2]`, so the notes will be the one Fixed entry.

**H-C-5: The "tagged commit is on main" and manifest checks will pass.**
- Assessment: UNRESOLVED. Basis: INFERENCE.
- The PR diff touches no manifest field other than `version`, so the publishing-fields check (`release.yml:59-69`) has no new input.
- `scripts/manifest-check.ts` needs npm and the network. I did not run it, and the case says the front office runs it.
- The ancestry check depends on tagging the merge commit after merge.

**H-C-6: Nothing merged to main since v0.8.2 is missing from the changelog.**
- Assessment: SUPPORTED. Basis: SOURCE.
- `git log --first-parent v0.8.2..ad7501e` shows only `ad7501e03 Merge pull request #292`. The 0.8.3 entry covers #291 and #292.
- Nothing under `skills/` changed, so the reinstall step in `RELEASE.md` does not apply.

**H-C-7: The changelog's rule matches `conflictOfChange`.**
- Assessment: SUPPORTED. Basis: SOURCE.
- The changelog says a peer conflict "counts unless every conflicted path is one this change does not modify and on which the peer also conflicts with the change's base alone".
- In the code, a path is drift when it is not in `ownPaths` and is in the peer-against-base conflict paths (`src/merge-status.ts:38-40`). A peer is skipped only when every path is drift (`src/merge-status.ts:47-48`).
- Edge case: a conflict that reports no paths still counts (`inside` and `outside` are both empty). The changelog's wording does not cover that case either way.

**H-C-8: "Paths this change does not modify" correctly covers the old name of a renamed file.**
- Assessment: SUPPORTED. Basis: SOURCE.
- Commit feb3b223d builds `ownPaths` from `path` plus `previousPath` (`src/cli.ts:459`).
- `previousPath` comes from `git diff --numstat -z -M` (`src/adapters/git/numstat.ts:11`, parsed at `src/footprint.ts:78-84`). No `-C` is passed, so the field holds rename sources only, never copy sources.
- A rename removes the old path, so "modify" covers it. The changelog does not mention renames by name.

**H-C-9: "The explanation names the peer pull request."**
- Assessment: SUPPORTED. Basis: SOURCE.
- The explanation renders "the head of #N" (`src/render.ts`, `reportStatuses`, the Conflicts branch).

**H-C-10: "The intersecting-work callout names a peer's drift-only conflict paths."**
- Assessment: SUPPORTED. Basis: SOURCE.
- `textConflictReason` renders "Text merge conflicts only outside this change: …". It shows at most two paths of 100 characters or fewer, then "N more paths". The input is `driftOnly`, passed from `src/cli.ts:539`.

**H-C-11: No schema file or schema version changed between v0.8.2 and HEAD.**
- Assessment: SUPPORTED. Basis: SOURCE.
- `git diff --stat v0.8.2 HEAD -- schemas/ src/adapters/wire-contracts` is empty.
- The new `driftOnly` and `peer` and `drift` fields sit on `MergeStatusEvidence` and `ChangeConflict`, which only the human report uses (`src/cli.ts:526,539`). They are not in result records, which is consistent with the AGENTS.md rules.
- Issue #293 also says "No schema version changes in 0.8.3."

**H-C-12: The README status line, `package.json` and `package-lock.json` agree.**
- Assessment: SUPPORTED. Basis: SOURCE.
- All three say 0.8.3. No other tracked `.md`, `.ts`, `.json` or `.yml` file in the repository mentions 0.8.2 or 0.8.3, apart from the changelog headings.

**H-C-13: The PR body's statements match the diff.**
- Assessment: SUPPORTED for its description of the diff. Basis: SOURCE.
- The body says it moves the Unreleased entry, bumps both manifests and updates the README per the procedure. It closes #293.
- Its statement that `bun test test/release.test.ts test/manifest.test.ts` passed locally is REPORTED. I did not reproduce it.

## Findings

**H-F-1: The changelog leaves out how a partly-drift conflict is now explained.**
- Related claims: H-C-7, H-C-9.
- Status: CONFIRMED. Basis: SOURCE.
- What the code does (commit a6b83db29, `src/render.ts`): when a peer conflict has both own paths and drift paths, the explanation's "Git reported …" lists only the own paths, then adds "Git also reported X, Y, on which #N conflicts with the base without this change." Before 0.8.3 it listed every path.
- The changelog says only that the explanation names the peer pull request.
- Impact: a reader comparing reports from before and after the upgrade may see a lower path count in the Conflicts sentence without a changelog line explaining why. No wrong action follows, because the text itself says where the other paths went.
- Severity: INFORMATIONAL.
- Origin: INTRODUCED by #292, carried into this entry.
- Intentionality: UNKNOWN.
- Disclosure: UNDISCLOSED in the changelog; disclosed in the commit message.
- Disposition: ACCEPTED, or optionally FOLLOW_UP for one extra clause. It does not block the requested decision.

**H-F-2: The extra base-merge checks raise the merge count in the overlap result, and the changelog does not say so.**
- Related claims: H-C-11.
- Status: CONFIRMED. Basis: SOURCE.
- How it happens: the drift check runs one extra merge for each conflicted peer that has a non-own path, through the same runner (`src/cli.ts`, around lines 671-683). Its own comment says these run "before the merge count is read, so it includes them".
- `mergeAnalysis.mergesRun` is a field of the `footprint.overlap` result (`schemas/footprint.overlap.schema.json:330,342`). The extra merges also draw on the shared `mergeBudget`.
- This changes a value, not the shape, so no schema bump is needed.
- Impact: a JSON Lines consumer may see `mergesRun` rise by the number of drift checks. No contract is broken.
- Severity: INFORMATIONAL.
- Origin: INTRODUCED by #292.
- Disclosure: UNDISCLOSED in the changelog.
- Disposition: ACCEPTED, as an observation only. It does not block the decision.

## Coverage limits
- **Not executed:** the release workflow checks, `test/release.test.ts`, `test/manifest.test.ts`, typecheck, `scripts/manifest-check.ts`, and regenerating the lockfile.
- **CI:** "test" was IN_PROGRESS on the PR when I read it, so steps 4 and 5 of the procedure remain open.
- **Not re-reviewed:** whether #292's logic is correct beyond what the changelog says about it, for example `mergeMany` returning fewer answers than asked, or the base-merge checks being cut off by the merge budget. I note, from source and unverified, that a check cut off that way leaves `peerAgainstBase` absent, so the conflict counts, which is the cautious outcome.
- **Not inspected:** the npm trusted-publisher and `npm` environment settings.

## Next checks (front office)
Run `bun test test/release.test.ts test/manifest.test.ts` and `bun run typecheck`. Confirm that `npm install --package-lock-only` produces no further diff. Wait for green CI before merging.
