<!-- case-input-sha256: 0159cc205243704876f3a937bdb82c17e4c2c9a732ec23101ef4b83d30e18f5a -->

# Case footprint-pr294-release-0.8.3-r1

Decision: READY.

## Case header

```json
{
  "acceptance_criteria": [
    "Follows docs/workflows/release/README.md",
    "Passes .github/workflows/release.yml sanity checks for tag v0.8.3 (tag/version match, dated changelog heading, manifest check)",
    "Changelog 0.8.3 entry accurately describes what merged since v0.8.2 (PR #292), including the rename previousPath own-path change",
    "Nothing merged to main since v0.8.2 is missing from the changelog",
    "No schema version changes (AGENTS.md schema rules)"
  ],
  "audience": [
    "maintainer who merges, tags v0.8.3 and approves the npm stage",
    "readers of CHANGELOG.md and the npm package"
  ],
  "authorized_actions": [
    "inspect",
    "run bounded local checks in a detached worktree",
    "post one Baker Street case comment on PR #294 and push evidence branch baker-street/pr-294 via file_report.py"
  ],
  "authorized_tools": [
    "git",
    "gh (read)",
    "bun",
    "python3"
  ],
  "budget": "About one hour; source inspection plus targeted runs of test/release.test.ts, test/manifest.test.ts and typecheck. No full test suite.",
  "capabilities": {
    "fresh_contexts": "available (subagents)",
    "remote": "gh authenticated (not inspected further)",
    "worktrees": "available"
  },
  "case_id": "footprint-pr294-release-0.8.3-r1",
  "evidence_locations": [
    "detached worktree of 0df00b1b89112871fa4c8128483bfccd1f0626df under the session scratchpad",
    "git objects of the footprint repository (v0.8.2, origin/main)",
    "gh pr view 294"
  ],
  "execution": "Detached git worktree at the head commit under the session scratchpad; no network sandbox; credentials not inspected.",
  "phase": "initial inquiry",
  "plain": true,
  "requested_decision": "Is this release-preparation PR ready to merge and tag as v0.8.3?",
  "scope": "The PR diff (CHANGELOG.md, README.md, package.json, package-lock.json) at head; the release procedure and release workflow; the code merged in v0.8.2..ad7501e (src/merge-status.ts, src/cli.ts, src/render.ts and their tests) only as needed to check the changelog's account. Excludes a full re-review of #292's code correctness.",
  "sealed_basis": {
    "base": "ad7501e031f2adae025a0b4a187056b28e174852",
    "head": "0df00b1b89112871fa4c8128483bfccd1f0626df",
    "merge_base": "ad7501e031f2adae025a0b4a187056b28e174852",
    "origin_main": "ad7501e031f2adae025a0b4a187056b28e174852",
    "previous_release_tag": "v0.8.2 -> 15d4a8003c283dd73fd23de2089cf8911f7467d4",
    "repository": "github.com/flyingrobots/footprint"
  },
  "separation": "Holmes runs in a fresh subagent context; the front office runs mechanical checks separately.",
  "target": "flyingrobots/footprint PR #294 'Prepare Footprint 0.8.3' (branch release/0.8.3), closes #293",
  "tier": "triage",
  "write_directory": "session scratchpad case directory (outside the subject checkout)"
}
```

## Findings reckoning

- CRITICAL: 0
- HIGH: 0
- MODERATE: 0
- LOW: 0
- INFORMATIONAL: 2
- UNKNOWN: 0

## Why READY is withheld

```json
[]
```

## Findings

```json
[
  {
    "basis": [
      "SOURCE"
    ],
    "disposition": "ACCEPTED",
    "id": "F-1",
    "mechanism": "The 0.8.3 changelog entry does not say that, when a peer conflict has both own and drift paths, the Conflicts explanation now lists only the own paths and adds a separate 'Git also reported X, on which #N conflicts with the base without this change' sentence (src/render.ts:259, commit a6b83db29). The entry says only that the explanation names the peer pull request.",
    "notes": "Impact: a reader comparing reports across the upgrade may see fewer paths in the Conflicts sentence; the report text itself says where the others went, so no wrong action follows. Accepted basis: no adverse consequence; optional one-clause addition.",
    "raised_by": "holmes (H-F-1)",
    "severity": "INFORMATIONAL",
    "sources": [
      "repo:CHANGELOG.md#L12@0df00b1b89112871fa4c8128483bfccd1f0626df",
      "repo:src/render.ts#L259@0df00b1b89112871fa4c8128483bfccd1f0626df"
    ],
    "status": "CONFIRMED"
  },
  {
    "basis": [
      "SOURCE"
    ],
    "disposition": "ACCEPTED",
    "id": "F-2",
    "mechanism": "The drift checks run one extra base merge per conflicted peer with a non-own path, through the same runner, before runner.analysis() is read (src/cli.ts:671-683), so the footprint.overlap result's mergeAnalysis.mergesRun can rise by that count and the extra merges draw on the shared merge budget. The changelog does not mention it.",
    "notes": "A value change within the existing schema, not a shape change; no schema bump is required by AGENTS.md. No contract broken. Accepted basis: no adverse consequence identified.",
    "raised_by": "holmes (H-F-2)",
    "severity": "INFORMATIONAL",
    "sources": [
      "repo:src/cli.ts#L671-L684@0df00b1b89112871fa4c8128483bfccd1f0626df",
      "repo:schemas/footprint.overlap.schema.json#L330-L342@0df00b1b89112871fa4c8128483bfccd1f0626df"
    ],
    "status": "CONFIRMED"
  }
]
```

## Rulings

```json
[
  {
    "id": "RU-1",
    "ruling": "Holmes H-C-5 (manifest check and lockfile regeneration UNRESOLVED by source) is resolved by front-office execution: manifest-check ok with npm@latest, rewrites 0, corrections 0; npm install --package-lock-only produced no diff; npm pack --dry-run names 0.8.3 with 149 files. The on-main ancestry check can only run after the tag is pushed on the merge commit."
  }
]
```

## Path to READY

```json
[]
```

## Batched follow-ups

```json
[]
```

## Probe triage

```json
[]
```

## Coverage matrix

```json
[]
```

## Notes

```json
"Front-office executions (evidence/front_office): bun test test/release.test.ts test/manifest.test.ts 12 pass 0 fail; bun run typecheck exit 0; simulated release.yml tag/version and dated-heading checks pass for v0.8.3 and the awk release-notes extraction yields the single Fixed entry; scripts/manifest-check.ts --npm 'npx -y npm@latest' ok; npm pack --dry-run version 0.8.3; npm install --package-lock-only changes nothing; git diff v0.8.2..HEAD -- schemas/ is empty. Not run: full bun test suite (CI runs it; the PR's CI test job was pending at review time). Decision check: SEQUENTIAL_SELF_CHECK by the front office, which also ran the mechanical checks and read Holmes's report; no fresh checker (triage). Watson and Moriarty were not commissioned (triage)."
```

Valid only for the recorded artifacts, environment, and examined scope. Reassess affected claims when these change.
