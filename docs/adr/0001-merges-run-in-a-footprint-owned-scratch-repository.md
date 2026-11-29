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
- **Merge.** Every `merge-tree` runs in the scratch repository with `GIT_CONFIG_GLOBAL=/dev/null`
  and `GIT_CONFIG_NOSYSTEM=1`, the scratch repository's own configuration, and no working tree.
  It passes `--attr-source=<merge base of the two commits>`: the repository's committed
  `.gitattributes` describe how it merges, and are honored. The user's personal attributes and
  configuration are not.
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

- footprint writes only under its own cache directory. The effects declaration names that, not
  `.git`. Inside it, footprint writes to or deletes only a scratch repository it can show it made:
  a real directory, not a symlink, holding a marker that names the clone.
- The scratch repository depends on objects in the clone. If the clone prunes an object the
  scratch repository needs, the merge fails with git's message (`git.merge_tree_failed`), and
  footprint removes the scratch repository so the next run rebuilds it.
- `--attr-source` raises the oldest git footprint can merge with. A git without it is a stated
  limitation (`git.merge_tree_unsupported`), not a silent fall back to unscoped attributes.
