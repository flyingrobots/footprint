# Working agreement

General rules live in `~/.agents/AGENTS.md`. This records what is specific to `footprint`.

## The local gate

```bash
bun test
bun run typecheck
```

No build step; `bun run typecheck` runs `tsc` over `src/`, `test/` and `scripts/` with `strict` and
`noUncheckedIndexedAccess` (flyingrobots/footprint#114), since Bun runs TypeScript without checking it. Bun runs the TypeScript directly. The runtime dependencies are listed in `package.json` and explained in the README.

## The rule that matters

**Never report a figure that was not computed.** Composition counts derive from
`git diff --numstat`. Identify the computation or source for each other measured figure. There is a test asserting the category rows sum to the reported total; do not delete it.

**Evidence, not authority.** footprint is informational. It is not a gate, and it never says
whether a change may merge: it lays out what the change touches and what else is moving, and the
reader decides. Flags are observations. The moment the output is built to be a merge gate, people
will shape diffs to satisfy it, and it stops meaning anything.

So footprint adds nothing whose purpose is to gate: no severity levels, no scores, no pass/fail
fields, no thresholds a consumer could switch on. Someone may still read its JSON Lines inside their
own policy; that is their decision, made outside footprint, and footprint does not court it.

Where the stance is written for people (the README), it is written in the voice and style of the
Sherlock Holmes stories, as the maintainer decided in flyingrobots/footprint#75: the detective lays
out the facts and the inference, and leaves the arrest to Lestrade.

## Output

**Human report.** Follow [RFC 0001](docs/rfc/0001-unified-footprint/README.md) when changing the `--human` renderer or pull-request report format. The [Wesley #900 example](docs/rfc/0001-unified-footprint/wesley-900-example.md) shows the accepted layout.

footprint emits through `@flyingrobots/parley-emit`. The results' contracts are
`schemas/footprint.composition.schema.json`, `schemas/footprint.overlap.schema.json` and the
others under `schemas/` (one per result type, `footprint.comment` included), one
result type per message and each versioned on its own; `test/cli.test.ts` runs the CLI against
the fixed history of `test/history.ts` (plus one smoke test against this repository) and validates
every stream line by line. Do not write to stdout or stderr directly;
go through the output port (`src/ports/output.ts`): `result`, `step`, `warning`, `error`. Only the
output adapter (`src/adapters/output.ts`) imports `@flyingrobots/parley-emit`. It encodes each
result's domain values into its `footprint.*` wire shape and digest, defines the tool, and serves
`--human` from the Markdown each result carries (flyingrobots/footprint#109). Prose is `--human`
only. A new field on the result is a schema version bump.

`scripts/` is repository tooling, not the CLI and not shipped: `scripts/manifest-check.ts`, the
release workflow's manifest check, writes its own JSON Lines with a `kind` on each line and makes
no claim to the footprint result schemas.

A schema version is a **draft** only while the changelog lists it under `Unreleased` and no
release has shipped it; a draft may still take a change recorded in its own entry (parley spec
§4.5). Once a release ships it, it is fixed, and any change is a new version. Since 0.3.0 no
footprint schema is a draft: `footprint.composition` 1.0.0, `footprint.landing` 1.0.0,
`footprint.blast_radius` 1.1.0 and `footprint.overlap` 1.0.0 have all shipped. 0.4.0 moves
`footprint.overlap` to 2.0.0 (flyingrobots/footprint#33). 0.6.0 adds `footprint.comment` 1.0.0, the
result of the `comment` command (flyingrobots/footprint#59).

The Impact and Data flow columns (`--impact`) are the one place text footprint did not compute
reaches its output. They are the posting agent's reading, rendered in `--human` only and labelled
as such; they never enter a result line, and a row nobody assessed says `not assessed`.

One result type per message: a second answer in the same run is its own type with its own schema
and its own version, declared in the command's `emits`, not a field bolted onto an existing one.
`footprint.landing` is the first of those; `schemas/` holds one file per type.

The package is versioned on its own and the schemas shipped inside it are the parley drafts at a
pinned commit; `bun install` needs the package on npm, or a `bun link` to a local checkout of
`flyingrobots/parley` while it is not.

### Human report vocabulary

Render these statuses and badges in `--human` only. The first observed condition opens the report. **Also found** lists the remaining observed conditions in the same order. Evaluate badges independently. A missing measurement leaves its observation absent. Use the fallback with visible limitations. Keep presentation fields out of Parley result records and use the report as evidence for the reader's decision.

| Order | Status | Evidence required |
| --- | --- | --- |
| 1 | 🔁 Merged into `<target>` or Added lines found on target | Use **Merged into** when GitHub confirms this PR’s merge and its commit is an ancestor of the pinned target. Otherwise use **Added lines found on target** when the nonempty added-line comparison is fully measured and every added line occurs in order per path. State the scope beside the heading. Name an introducing PR only with evidence linking that introduction to the PR. |
| 2 | ㊙️ Possible secret | A redacted detector finding for material added in the diff, with path and detector only |
| 3 | 🥊 Conflicts | A recorded `git merge-tree` conflict involving this change, with tested heads and paths |
| 4 | 💔 Breaks tests | Comparable base and head runs record a test passing at base and failing at head |
| 5 | 💥 Breaking changes | The structural analysis reports a specific breaking change, with the affected symbol and reason |
| 6 | 🛑 Unguarded | The adopted source-hunk analysis finds an unguarded change in its supported scope |
| 7 | 🐘 Extra large | The diff changes at least 40 files, the existing composition display rule. |
| 8 | ⏳ Waits on #N | A verified open prerequisite PR sits below this one in its stack |
| 9 | 😱 No test files changed | The composition has source changes and no changed test-classified files. State the classification scope. |
| 10 | 🕳️ Has gaps | A validated evidence source identifies a specific unexercised branch or refusal; research first |
| 11 | 🦶 Treads lightly | Fallback when no earlier observed condition matches. State material limits beside the heading, including unavailable test results or target mergeability when relevant. |

_Table 1. Tier 1 statuses in display order. Each occurrence needs its own evidence._

| Badge | Evidence required |
| --- | --- |
| 🚢 Version file matched | Landing's version-file rule matches a changed path. Name the path in Landing. |
| 📚 Docs only | The diff has changed paths, and all of them classify as docs |
| 🗄️ Migration | Landing identifies a migration path |
| ⚖️ Licence | A measured change to a recognised licence path |
| 🧳 Large file | A supported per-file measurement matches an approved size rule. The badge is held until that measurement and rule exist. |
| 🤖 Mostly generated | The computed generated or vendored share is at least 50%. |
| ✨ Export additions | The export diff reports an addition. State verified visibility, as in **Export additions (crate-private)**. If visibility is unverified, say so. |
| ⬆️ Dependency bump | Structured diff identifies an applicable dependency key in a package manifest |
| 🧱 Stacked | Verified PR base/head links establish a stack |
| 🐣 Draft | GitHub identifies the PR as a draft |
| ⏱️ Checks pending | A named evaluation is pending according to its actual provider |

_Table 2. Tier 2 badges. Evaluate each independently and omit the row when none applies._

Keep the path-pattern guard observation in Landing as a note. Use **Unguarded** in the heading only when the separate source-hunk analysis provides that evidence. Presentation cutoffs apply only to their named observations.

## Architecture

All IO and every external tool sit behind a port, as `~/.agents/TYPESCRIPT.md` requires
(flyingrobots/footprint#112). The ports in `src/ports/` cover git, merges, fetch, graft, `gh`,
files, the clock, the environment, randomness and output. They are written in footprint's own
types, and they hold no code.

Adapters in `src/adapters/` implement the ports, and they are the only code that:

- starts a process, opens a network connection, or controls the host process;
- touches the filesystem;
- reads the clock, the environment, the command line or randomness, or sets a timer;
- writes to stdout or stderr, or imports `@flyingrobots/parley-emit`;
- parses or encodes JSON.

Encoding and decoding happen there too. An adapter turns argv, JSON or `-z` text into footprint's
domain values, validated with `zod`, and back. Application logic never holds a JSON shape, an
`unknown` outside a `catch`, an `any`, a `Record<string, unknown>`, or a cast other than
`as const`.

`test/architecture.test.ts` enforces this. It walks each module's TypeScript syntax tree, so
comments, strings and regular expressions are never read as code. That is why `typescript` is a
dev dependency. The modules that still break a rule are listed in `test/architecture-allowlist.ts`
with how many times they break it, and the task that removes each entry. The counts must match the
source exactly: a new offence fails, and a fixed one fails until its count is lowered. So the list
only shrinks, and a new module never joins it. Tests of the logic move onto the in-memory fakes at
the ports as flyingrobots/footprint#111 lands; until then some still drive stand-in tools.
Real git, graft and `gh` run only in the adapters' own tests and in the contract suites that hold
each fake to the real tool.

`gh` runs only in `src/adapters/gh.ts` and `src/adapters/gh-remote.ts`, the GhPort's adapter
(flyingrobots/footprint#107). It decodes each answer with `zod` into footprint's own types (a
listed pull request, a repository, a comment, a compare) and encodes the comment body on the way
out; an answer it cannot decode is `gh.response_invalid`, unless a code already named that case.
`src/pulls.ts`, `src/remote.ts` and `src/comment.ts` take a `GhPort` and keep the rules: the
second listing that binds file lists to heads, the remote budget and its stop after a rate limit,
and which comment to write. `test/gh-adapter.test.ts` holds the adapter, over the stand-in `gh`
in `test/fixtures/fake-gh`, and the fake in `test/fakes/gh.ts` to one contract. No test calls
GitHub.

## Classification

`src/classify.ts` is an ordered rule list, first match wins. Order is load-bearing — a test fixture
must classify as `test` before the extension rules see it, and a lockfile as `generated` before the
JSON rule claims it. Add a test when you add a rule.

Anything unrecognised falls through to `source`, deliberately: an unknown file should look like
code that needs review, not vanish.

## graft

Structural enrichment is optional and comes from [`@flyingrobots/graft`](https://github.com/flyingrobots/graft),
a dev dependency. No global install is needed: `resolveGraft()` finds the binary through
`import.meta.resolve("@flyingrobots/graft/package.json")`, falls back to `PATH`, and returns
`null` rather than throwing.

graft runs only in `src/adapters/graft.ts`, the GraftPort's adapter, which decodes each answer
with `zod` against its `_schema` contract. The logic modules (`src/graft.ts`, `src/exports.ts`,
`src/symbols.ts`) take a `GraftPort`, and `test/graft-adapter.test.ts` holds the adapter and
the fake in `test/fakes/graft.ts` to one contract.

**Depend on the CLI's JSON contract, never on graft's internals.** Every `--json` subcommand
carries a `_schema` with an id and version; treat that as the interface. Do not import graft
modules, and do not reach into `node_modules/@flyingrobots/graft/dist`. This is enforceable, not
just a convention: graft 0.14.0's published `exports` map resolves only `"."` and
`"./package.json"`, so a deep import fails to resolve at all.

This is not fastidiousness. graft's substrate is slated to be rewritten from git-warp onto Echo,
which changes how structural history is stored at a fundamental level. A consumer bound to the CLI
contract does not notice that; a consumer bound to internals gets rewritten with it.

### Decision: CLI contract, not a library (flyingrobots/footprint#8)

footprint#2 asked whether call-site/structural analysis should go through graft's CLI
subcommands or wait for graft to export a library surface (`diffStructure`, `exportSurfaceDiff`)
through its barrel. Decided: **the CLI contract that exists today**, named here by subcommand and
`_schema` version, verified by running each against this repository:

| Subcommand | `_schema.id` | version | Used for |
| --- | --- | --- | --- |
| `graft struct review --base <ref> --head <ref> --json` | `graft.cli.struct_review` | `2.0.0` | PR-level structural/formatting classification (wired in `src/adapters/graft.ts`) |
| `graft struct exports <base-ref> <head-ref> --json` | `graft.cli.struct_exports` | `1.0.0` | Export-surface diff — added/removed/signature-changed public symbols |
| `graft struct diff --base <ref> --head <ref> --json` | `graft.cli.struct_diff` | `2.0.0` | Per-file structural diff |
| `graft symbol blame <name> --json` | `graft.cli.symbol_blame` | `1.0.0` | Symbol-level reference *count* across history — see the correction below |

**Correction, flyingrobots/footprint#10.** The last row of that table was optimistic. No graft
0.14.0 contract answers with a call site's **line**: `symbol_blame` carries a `referenceCount` and
no per-reference list at all, and `struct_review`, `symbol difficulty` and `struct test-coverage`
carry referencing *file paths* only. All four read the WARP index rather than the tree, and
`symbol blame` answered `referenceCount: 0` for a symbol with live references in an unindexed
checkout. So footprint's call sites are its own scan (`src/callsites.ts`), deliberately the most
conservative rule an independent oracle can check — every whole-word occurrence of the name in the
tracked, non-binary files of the working tree, `grep -w`'s boundary — and the test suite holds it
to real `grep -I -n -w` over `git ls-files`. If graft later ships a contract carrying a line, that
scan is the thing to replace, and the replacement must keep the grep oracle passing.

Options rejected:

- **MCP tools (`code_refs`, `struct_diff`).** Ruled out by footprint#2 §2a: the agent must not be
  in the computation path, and MCP mediation (a model choosing which tool to call, with what
  arguments) makes the same inputs capable of producing different runs. MCP stays useful for
  interactive exploration, never for the default pipeline.
- **Depend on `@flyingrobots/graft` as a library**, sending graft a PR to widen its barrel
  (`exportSurfaceDiff`, `extractOutline`, `detectLang`, `findParallelGroups`) and waiting on it.
  Rejected because: the export map above is already enforced today, not merely discouraged, so
  nothing short of an upstream release changes it; the capability the barrel was thought to be
  gatekeeping — export-surface diffing — is already reachable today as `struct exports --json`;
  and graft's internal module graph is exactly the surface slated for the git-warp-to-Echo
  rewrite, while the CLI's `_schema`-carrying JSON is what graft commits to keeping stable across
  it. Waiting on a library barrel trades a contract that already exists for one that does not,
  with no committed date.

**`overrides` forces a patched `zod`.** graft pins `zod` at exactly `4.3.6`, which is below the
`4.6.6` that fixes a high-severity memory-exhaustion advisory (oversized constrained collections).
footprint overrides it to `^4.6.6`; verified graft still produces identical `struct review --json`
output under `4.6.7`. Remove the override once graft bumps its own pin.

**Only one-shot subcommands.** Never `graft serve` and never `graft daemon`. footprint must not
hold a long-lived process, and the daemon has known memory growth.

When graft is missing or fails, the report says so as a stated limitation. It must never
silently omit the structural section — an absent signal that looks like a clean signal is worse
than no tool at all.

### Why it is optional *and* why `.npmrc` exists

Both pieces are load-bearing, for different failure modes.

The chain is `@flyingrobots/graft` -> `@git-stunts/git-warp@16.0.1` -> `roaring@^2.7.0`, a hard
dependency. roaring publishes no prebuild for `darwin-arm64` at Node 26's module version (147), so
`node-pre-gyp` falls back to compiling and `make` exits 2. The upstream fix exists — current
git-warp drops roaring — but its API moved far enough that adopting it is close to a rewrite of
graft, so graft stays pinned to 16.0.1. Expect no fix from that direction.

**`.npmrc` sets `ignore-scripts=true`** so the native build never runs. Nothing on the structural
path uses roaring's native module, so skipping it costs nothing and graft installs cleanly. This
does not affect `npm run`, only dependency install scripts. Bun already blocks untrusted
postinstalls by default, which is why it always worked.

**`optionalDependencies` is the backstop** for the case `.npmrc` cannot reach: a global install,
or a consumer whose own config re-enables scripts. There the build fails, npm skips graft, and the
install still exits 0.

Verified:

| Install | graft | Exit |
| --- | --- | --- |
| `bun install` | present | 0 |
| `npm install` (with this `.npmrc`) | **present** | 0 |
| `npm install` (scripts enabled, no `.npmrc`) | skipped | 0 |

Never move graft to `dependencies`. The optional declaration is what keeps the third row from
being a failed install.

## Hard don'ts

- Do not weaken a test to go green.
- Do not invoke `graft serve` or `graft daemon`.
- Do not add a dependency without a reason the README can state.
- Do not make the output a gate, and do not add a field, flag or score whose purpose is gating.
