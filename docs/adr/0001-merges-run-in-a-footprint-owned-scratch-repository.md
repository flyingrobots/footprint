---
status: accepted
---

# Merges run in a footprint-owned scratch repository

footprint asks `git merge-tree` whether two pull request heads merge (flyingrobots/footprint#80).
Run in the user's own clone, that answer depends on the user rather than the repository. The clone
also collects footprint's fetched refs and objects. So footprint fetches and merges in a bare
**scratch repository** of its own. It borrows the clone's objects through `objects/info/alternates`
and runs merges with no user configuration. The maintainer decided this on 2026-11-28.

## Context

Measured with git 2.56.1 on a fixture (flyingrobots/footprint#80):

- In the user's clone, `merge-tree` reads `.gitattributes` from whatever is checked out and from
  `.git/info/attributes`. One line in `info/attributes`, `f.txt -merge`, turned a clean merge into
  a conflict. The working tree does the same.
- `git -c key=value` writes nothing, but it overrides only the keys it names. A global `merge.*`
  setting, a merge driver, or an attributes file footprint did not think to pin still reaches the
  merge.
- Fetching a missing head into the clone (`refs/footprint/pull/<n>`) writes to the user's `.git`
  and never cleans up.

## Decision

- **Where.** One bare repository per clone, under footprint's cache directory, keyed by the
  clone's path. Its `objects/info/alternates` names the clone's object store, so nothing is copied.
- **Fetch.** A missing pull request head is fetched into the scratch repository, from the
  repository `gh` lists pull requests from. The user's `.git` is never written. The fetch keeps the
  user's configuration and the clone's `http.*`, `credential.*` and `url.*` settings, because a
  credential may be needed and a fetch cannot change a merge result. It drops the variables that
  point git at a repository, such as `GIT_DIR`, which git sets in hooks, aliases and worktrees.
- **Merge.** The pinned `@git-stunts/plumbing` 4.0.0-rc.1 batches ordinary pairs with
  `merge-tree --stdin`, one process per merge base. Each session creates a private Git
  directory against the scratch object store, without a working tree or caller configuration.
  It reads committed `.gitattributes` from that merge base. Revert checkpoint calculations
  still run individual scratch merges with their explicit base and isolated configuration.
  The batch API cannot specify the explicit base of an inverse merge.
- **Pruning.** On every run, the scratch repository deletes each `refs/footprint/pull/<n>` whose
  pull request is not in `gh`'s open list. The open list is the test, not the remote: GitHub keeps
  `refs/pull/<n>/head` after a pull request closes, so a prune against the remote deletes nothing.
- **`--no-fetch`** fetches nothing. An edge whose head is in neither repository is `unavailable`,
  with the command to run.

## Considered options

- **Keep merging in the clone with `-c` pins.** Rejected: the leak above is not closable by
  naming keys, and the clone gains refs.
- **A `.gitattributes` scoped to footprint's refs.** Not possible: attributes match paths, not
  refs.
- **A full clone per run.** Rejected: it copies every object on every run. Alternates read the
  objects the clone already has.

## Consequences

- footprint stores refs and objects under its own cache directory. Inside it, footprint writes
  to or deletes only a scratch repository it can show it made: a real directory, not a symlink,
  holding a marker that names the clone. Plumbing removes its private temporary Git directory
  when the session closes. The effects declaration identifies the cache and temporary state.
- The scratch repository depends on objects in the clone. If the clone prunes an object the
  scratch repository needs, the merge fails with git's message (`git.merge_tree_failed`), and
  footprint removes the scratch repository so the next run rebuilds it.
- Isolated merge sessions require Git 2.43 or later. Older Git reports
  `git.merge_tree_unsupported`. The checkpoint route still requires `--attr-source` and,
  for its inverse, `--merge-base`.
