# Front-office commands, PR #294 round 1

Working directory: a detached `git worktree` of `0df00b1b89112871fa4c8128483bfccd1f0626df`. bun 1.4.5, macOS. Each command's output is in the named log.

| Command | Log | Exit |
| --- | --- | --- |
| `bun install --frozen-lockfile` | `bun-install.log` | 0 |
| `bun test test/release.test.ts test/manifest.test.ts` | `release-manifest-tests.log` | 0 (12 pass, 0 fail) |
| `bun run typecheck` | `typecheck.log` | 0 |
| release.yml "Verify the tag matches the package version" and "Verify the changelog has a dated heading" steps, and the release job's awk, run with `GITHUB_REF_NAME=v0.8.3` | `sanity-sim.log`, `release-notes.md` | pass |
| `bun scripts/manifest-check.ts --npm "npx -y npm@latest"` | `manifest-check.log` | 0 |
| `npm pack --dry-run` | `npm-pack-dry-run.log` | 0 |
| `npm install --package-lock-only --ignore-scripts`, then `git status --short` (empty) | `lock-regen.log` | 0, no diff |
| `git diff --stat v0.8.2..HEAD -- schemas/` | (empty output) | 0 |
