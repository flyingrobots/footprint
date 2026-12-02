# Refusal names in changed tests

Whole-word name search found assertions worth reading, but it also missed assertions
written against diagnostic codes and messages and conflated names shared by distinct
error types. The ten-PR trial supports deferring the 🕳️ Has gaps observation. It
measured text and inspected assertions in the changed files.

## Results

Across 68 test-path appearances, representing 62 distinct repository/path pairs,
the search found at least one hit for **121 of 334 new production enum variant
declarations**, including **56 of 202** in error-like enums. It found hits for
**10 of 17 named error constructors**. Each subject is identified by its crate,
file and declaration. A declaration copied into a separate crate is a separate
subject. A hit counts as lexical evidence.

| Merged change | Test paths | All variants with a hit | Error-like variants with a hit | Constructors with a hit | What the test files show |
| --- | ---: | ---: | ---: | ---: | --- |
| [Parley #259](https://github.com/flyingrobots/parley/pull/259) | 8 | 23/25 | 14/14 | 1/4 | The test table supplies named integer faults as expected values. The unreadable constructor's only hit is a label for a privacy test case. [Integer tests](https://github.com/flyingrobots/parley/blob/0c14662be3c74913b0d866831927d4a3d3da1422/crates/parley-vous-core/tests/write_lines.rs#L72-L106), [privacy cases](https://github.com/flyingrobots/parley/blob/0c14662be3c74913b0d866831927d4a3d3da1422/crates/parley-vous-core/tests/write_privacy.rs#L213-L231) |
| [Parley #258](https://github.com/flyingrobots/parley/pull/258) | 7 | 25/36 | 5/5 | 0/0 | A path test expects ReadError::Path. The same query also hits std::path::Path in another test. [Path tests](https://github.com/flyingrobots/parley/blob/bf7de459b71b256acb9d888a734dfe2eeae07068/crates/parley-vous-core/tests/read_paths.rs#L134-L151) |
| [Parley #255](https://github.com/flyingrobots/parley/pull/255) | 12 | 5/30 | 4/7 | 0/0 | Tests match LineError variants directly. RunReason describes an unusable run outcome, outside the specific parser refusal those tests assert. [Line tests](https://github.com/flyingrobots/parley/blob/bf7b29fac0c0c9d17b07277f55dfa119092fb254/crates/parley-vous-core/tests/from_line.rs#L129-L164) |
| [Parley #246](https://github.com/flyingrobots/parley/pull/246) | 7 | 35/44 | 12/12 | 4/4 | An environment test asserts EnvErrorKind::NotUnicode. The identical spelling also matches a query for FsErrorKind::NotUnicode. [Environment test](https://github.com/flyingrobots/parley/blob/683e794cded5273a0b33062666c35f27e6fb2dc8/crates/parley-vous-core/tests/memory_environment.rs#L77-L90) |
| [Taskalisk #136](https://github.com/flyingrobots/taskalisk/pull/136) | 4 | 0/15 | 0/12 | 2/2 | The CLI test asserts edge.cycle for EditRefusal::Cycle and checks that the attempted edit makes no write. [Cycle test](https://github.com/flyingrobots/taskalisk/blob/e8401a6d7a20787f397b5cba5c5c88725ed418f1/crates/taskalisk/tests/edit.rs#L237-L248) |
| [Wesley #887](https://github.com/flyingrobots/wesley/pull/887) | 3 | 5/29 | 0/7 | 0/2 | Table-driven tests assert diagnostics for a mismatch, unknown enum value, missing field and undeclared field. None of those four variant names appears in the searched files. [Directive cases](https://github.com/flyingrobots/wesley/blob/a8261710429487cfb1727d2fc5bd595215110936/crates/wesley-core/tests/directive_definitions.rs#L147-L212) |
| [Taskalisk #118](https://github.com/flyingrobots/taskalisk/pull/118) | 2 | 3/5 | 0/2 | 0/0 | The replay tests use is_err() for several inputs. This establishes an expected refusal and leaves variant identity open. [Replay tests](https://github.com/flyingrobots/taskalisk/blob/bbc46d60665579955266e8379c917b3ce2075a16/crates/issue-dag-bundle/tests/evaluation.rs#L267-L306) |
| [Taskalisk #113](https://github.com/flyingrobots/taskalisk/pull/113) | 1 | 9/15 | 5/8 | 0/0 | One test matches GitError::NotARepository in an error branch. The panic message repeats the name, and the query counts both occurrences. [Git test](https://github.com/flyingrobots/taskalisk/blob/55cdbf3e9082156004a002c486db5c006184fcc7/crates/issue-dag-git/tests/git_repository.rs#L296-L304) |
| [Echo #1024](https://github.com/flyingrobots/echo/pull/1024) | 16 | 14/25 | 14/25 | 1/2 | The verifier explicitly names ContractRefusal::GraphSchema. The same query returns those hits for EffectProgramRefusal::GraphSchema. [Verifier case table](https://github.com/flyingrobots/echo/blob/d9f620aa75319298e9418ae5ede0940c55e53ac7/crates/echo-edict-provider-verifier/tests/effect_program_judgment.rs#L542-L565) |
| [Echo #1021](https://github.com/flyingrobots/echo/pull/1021) | 8 | 2/110 | 2/110 | 2/3 | The lowerer and verifier assert the code effect-program.relation.adapter and its path. Both Adapter variants have no hits. [Lowerer test](https://github.com/flyingrobots/echo/blob/dc9dcbbff182b36f0ab91a55ed17453cb4abaf2d/crates/echo-edict-provider-lowerer/tests/effect_program_judgment.rs#L317-L330), [verifier test](https://github.com/flyingrobots/echo/blob/dc9dcbbff182b36f0ab91a55ed17453cb4abaf2d/crates/echo-edict-provider-verifier/tests/effect_program_judgment.rs#L549-L577) |

Expanding the search to changed source files containing inline tests also searches
production declarations and uses in the same files. For example, all 12 EditRefusal
variant names appear in the expanded search for Taskalisk #136. Treat that count
as a change in search scope. The in-source assertion on EditRefusal::Cycle can be
verified separately from the production references. [Core assertions](https://github.com/flyingrobots/taskalisk/blob/e8401a6d7a20787f397b5cba5c5c88725ed418f1/crates/issue-dag-core/src/edit.rs#L681-L718)

## Method

The sampling frame was first-parent merged changes since 2026-11-12 in available
Echo, Wesley, Parley, and Taskalisk histories. A Rust diff adding an error-like
enum name absent at its base made a change eligible. I took the newest eligible
changes in each repository, aiming for three Parley, two Wesley, three Taskalisk
and two Echo. One Wesley candidate only moved an existing enum. I took the
newest remaining eligible change, Parley #246, to fill that slot. Selection
preceded the test-name search.

GitHub confirmed the ten merge commits on 2026-12-02 at 22:10:43 UTC. The final
whole-word searches finished at 22:21:58 UTC. The comparison used what landed,
with the merge commit as head and its first parent as base.

| Change | Base | Head |
| --- | --- | --- |
| parley #259 | `bf7de459b71b256acb9d888a734dfe2eeae07068` | `0c14662be3c74913b0d866831927d4a3d3da1422` |
| parley #258 | `d482a36db51d1e3bd7a3a8b549b86c8d74b08c67` | `bf7de459b71b256acb9d888a734dfe2eeae07068` |
| parley #255 | `e5813c23e1cc8263f7f99fac75576b79b330772a` | `bf7b29fac0c0c9d17b07277f55dfa119092fb254` |
| parley #246 | `3c6995696ac0f2de72515b07aa19c5eaec4bed86` | `683e794cded5273a0b33062666c35f27e6fb2dc8` |
| taskalisk #136 | `7359fd0b4ad9cdea0a7530773a4dc0983aa22888` | `e8401a6d7a20787f397b5cba5c5c88725ed418f1` |
| wesley #887 | `38027e173b91508d9a88ddcf8ac8f852527488a0` | `a8261710429487cfb1727d2fc5bd595215110936` |
| taskalisk #118 | `2118b73e1462d93b6ba61daa48308907a83f154c` | `bbc46d60665579955266e8379c917b3ce2075a16` |
| taskalisk #113 | `bee17bbba009fef042aa924ad4c19edc6f264277` | `55cdbf3e9082156004a002c486db5c006184fcc7` |
| echo #1024 | `fbf3b290de842fe1967505303e8115889aa51fe2` | `d9f620aa75319298e9418ae5ede0940c55e53ac7` |
| echo #1021 | `53c78e8a84ec12bb24fa94d12c9d6e27991f1a41` | `dc9dcbbff182b36f0ab91a55ed17453cb4abaf2d` |

For the reference inventory, I parsed changed production Rust files at each
base and head with syn 2.0.119. Comparing crate, enclosing module, enum and
member kept additions to existing enums and treated a matching member moved
within a crate as continuity. The full count includes newly added members of
production enums. The error-like subset uses names containing Error, Refusal,
Failure, Fault, Reason or Rejection. It includes reporting and test-support
types defined in production files, such as RunReason and Fault. These labels
describe the inventory and confer no assertion status.

Constructor subjects were new named production functions that construct or
wrap an error. The inventory includes inherent methods returning Self and
trait conversions such as From, along with named error return types. I checked
candidate bodies, excluded getters, test helpers and ordinary fallible
operations, and excluded visibility changes to existing constructors. The
search uses the bare function name, so unrelated calls to a method named new
or from can produce a hit.

The trial applied Footprint's classify() to the changed head paths and searched
the paths classified as test, including fixtures. I used the full committed
contents of those paths. To compare results with the tests, I looked for a
concrete expected variant, stable code, or diagnostic and retained uncertainty
for generic failures and helper calls. The results table records cases checked
against the test logic. The trial did not execute the sampled tests, measure
reachability, or estimate a corpus-wide false-finding rate.

Use the pinned commits in the table to reproduce the Git measurements.
Classify the returned paths with Footprint's classifier. Pass all test paths as
literal pathspecs to the whole-word command, using the identifier as name.

~~~sh
gh api "repos/flyingrobots/$repo/pulls/$number" --jq '{merged, merged_at, merge_commit_sha}'
git rev-parse "$head^1"
git diff --name-only --diff-filter=ACMRT "$base" "$head"
git diff --no-color --no-ext-diff -U0 "$base" "$head" -- '*.rs'
git grep -I -n -w -F -e "$name" "$head" -- ":(literal)$test_path"
git show "$head:$test_path" | nl -ba
~~~

## Decision

Use a name hit as a review lead. A defensible gap needs a defined coverage
scope and evidence tying the refusal to the behavior that a test asserts.
The observed differences justify deferring the headline. A parser can resolve
some lexical collisions. Stable codes, messages, and fixture-driven checks
still require a separately defined relation between behavior and assertion.
