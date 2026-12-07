# Decision check: PR #294, round 1

- Reviewer basis: SEQUENTIAL_SELF_CHECK by the front office (Claude Opus 5.5). Triage tier; no fresh checker was commissioned.
- Prior exposure: the front office wrote the case header, ran the mechanical checks and read Holmes's report before this check. It did not author the pull request.
- Checked head: `0df00b1b89112871fa4c8128483bfccd1f0626df`.

| ID | Item | Result | Evidence |
| --- | --- | --- | --- |
| AC-1 | Follows the release procedure steps 1 to 3 | HOLDS | Diff `ad7501e..0df00b1`: Unreleased moved under the dated 0.8.3 heading with Unreleased left empty; `package.json` and `package-lock.json` at 0.8.3; `npm install --package-lock-only` produced no further change (EXECUTED, `evidence/front_office/lock-regen.log`); README status line at v0.8.3. Step 4 (green CI) is the repository's own gate after this review; CI `test` was pending at review time. |
| AC-2 | release.yml sanity checks for v0.8.3 | HOLDS for every check runnable before the tag | EXECUTED in `evidence/front_office`: the tag/version and dated-heading steps, simulated with `GITHUB_REF_NAME=v0.8.3`, pass (`sanity-sim.log`); the release-notes awk yields the single Fixed entry (`release-notes.md`); `bun scripts/manifest-check.ts --npm "npx -y npm@latest"` reports ok, 0 rewrites, 0 corrections (`manifest-check.log`); `npm pack --dry-run` names 0.8.3 (`npm-pack-dry-run.log`). Not runnable before merge: on-main ancestry (needs the merge commit tagged) and the full `bun test` gate (CI runs it). |
| AC-3 | Changelog describes what #292 shipped, including rename previousPath | HOLDS | Holmes H-C-7 to H-C-10, rechecked by the front office at `src/merge-status.ts:33-50` and `src/cli.ts:459`: drift is a path not in ownPaths (path plus each rename's previousPath) on which the peer also conflicts with the base; a peer is skipped only when every path is drift. That is the rule the entry states. F-1 and F-2 record two consequences the entry does not mention; both INFORMATIONAL. |
| AC-4 | Nothing merged since v0.8.2 is missing | HOLDS | `git log v0.8.2..origin/main` (origin/main = `ad7501e`) contains only #292 and its commits. |
| AC-5 | No schema version change | HOLDS | `git diff v0.8.2..0df00b1 -- schemas/` is empty (EXECUTED). |
| Local gate | `bun test test/release.test.ts test/manifest.test.ts`; `bun run typecheck` | HOLDS | 12 pass, 0 fail; typecheck exit 0 (EXECUTED, bun 1.4.5). |
| F-1 | ACCEPTED, INFORMATIONAL | HOLDS | Confirmed at `src/render.ts:259`. No audience takes a wrong action: the report sentence names where the remaining paths went. Not a required repair under the adverse-consequence rule. |
| F-2 | ACCEPTED, INFORMATIONAL | HOLDS | Confirmed at `src/cli.ts:677-683`: drift merges run through the same runner before `runner.analysis()` is read. A value change inside the existing `footprint.overlap` shape; AGENTS.md requires a version bump only for a new field. |
| Decision | READY | HOLDS | No CRITICAL, HIGH, REQUIRED_REPAIR or INVESTIGATE obligation. Coverage limits stay visible: full suite not run here; CI test pending; post-merge ancestry check unrun. |

Recommendation: issue as drafted.
