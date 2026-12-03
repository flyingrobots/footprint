# footprint documentation

| Page | Job |
| --- | --- |
| [Composition](topics/composition/README.md) | What the composition report measures and how to read it |
| [Composition test plan](topics/composition/test-plan.md) | Requirements and evidence |
| [Landing](topics/landing/README.md) | What footprint reads to say how a change lands, and the guard rule behind the missing-guard note |
| [Blast radius](topics/blast-radius/README.md) | What the export-surface diff lists, which graft contract the symbols come from, and how the call sites are found |
| [Overlap](topics/overlap/README.md) | Cross-pull-request overlap: the conflict graph, the merge waves, and what `gh` is asked. Its requirements are OUT-8 in the output test plan |
| [Output](topics/output/README.md) | What a caller receives: JSON Lines, the receipt, `--human`, errors, discovery, exit status |
| [Output test plan](topics/output/test-plan.md) | Requirements and evidence for the output contract, including the overlap result and footprint's own landing steps (OUT-17) |
| [Often changed together](topics/cochanges/README.md) | Target history, per-path denominators and bounded sampling |
| [The pull-request comment](topics/comment/README.md) | `footprint comment`: one Footprint comment per pull request, updated in place, with its Changelog; `--max-chars`; the agent's Impact and Data flow columns (`--impact`) |
| [Pull-request comment test plan](topics/comment/test-plan.md) | Requirements and evidence: find-or-update against a stand-in `gh`, the Changelog's shape and bound, the impact columns |
| [The agent skill](topics/agent-skill/README.md) | What `skills/footprint/SKILL.md` does on a pull request, what it needs, and how to install it |
| [Agent skill test plan](topics/agent-skill/test-plan.md) | Requirements and evidence: the skill's commands, run as written under bash and zsh |

| Workflow | Job |
| --- | --- |
| [CI](workflows/ci/README.md) | What runs on push and pull request, where to see it, and the local command that reproduces it |
| [Release](workflows/release/README.md) | How a version reaches a GitHub release and npm: the order, the tag-triggered workflow, and the one-time npm setup |

| Elsewhere | Job |
| --- | --- |
| [`README.md`](../README.md) | Front door |
| [`AGENTS.md`](../AGENTS.md) | Working agreement |
| [`CHANGELOG.md`](../CHANGELOG.md) | Release-visible history |
| [`RELEASE.md`](../RELEASE.md) | The after-merge steps footprint reads and reports |
| [`skills/footprint/SKILL.md`](../skills/footprint/SKILL.md) | The agent skill |
| [Dependency registry metadata study](research/dependency-registry-metadata.md) | Measured public npm, crates.io and PyPI responses for pinned dependency bumps |
| [Persisted-format signal study](research/persisted-format-signals.md) | Trial results for annotation, path and name observations across ten merged changes |
| [Refusal test-name study](research/refusal-test-name-search.md) | Whole-word evidence and assertion counterexamples across ten merged changes |

Living references describe behavior on `main`. Nothing is archived; git history is the archive.

## Accepted designs

- [RFC 0001. A unified Footprint report](rfc/0001-unified-footprint/README.md) defines the official `--human` format. The [Wesley #900 example](rfc/0001-unified-footprint/wesley-900-example.md) shows the adopted layout.
