---
status: accepted
---

# Where Footprint gets test results

Repository CI defines the test command and runs it for each evaluated revision. Footprint consumes attributable, comparable CI results through a port. The decision is recorded here, and implementation belongs to [#134](https://github.com/flyingrobots/footprint/issues/134). The maintainer selected this option under [#133](https://github.com/flyingrobots/footprint/issues/133).

## Test evidence

**Attribute the tested revision.** Record the repository, actual checked-out commit, CI run and job and attempt, and result source. Establish attribution from trusted provider metadata. A report’s self-declared SHA alone is insufficient. A synthetic merge revision is evidence for that revision.

**Compare compatible identities and contexts.** Pair the test target, suite or project, parameterized case, relevant options, and matrix dimensions. A display name alone cannot identify a test.

**Represent partial evidence.** Distinguish completed test failures from skipped tests, missing or unreadable artifacts, cancellations, setup failures, and absent shards. Preserve valid completed results and state the scope of any missing portion. If either revision lacks compatible completed evidence, report the affected comparison as unavailable.

**Retain attempts and retries.** Document which attempt is compared and retain retry outcomes. A failure followed by a pass must remain distinguishable from a consistent failure.

For 💔, report the observed comparison, for example “CI reports that this test passed at the evaluated base and failed at the evaluated head.” Causal or reproducibility claims need additional evidence.

## Execution and publication

Run pull request code in isolated repository CI with scoped permissions and no secrets or writable resources shared with privileged jobs. The process that publishes Footprint reads the evidence and stays separate from test execution. [GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)

## Alternatives

- **Footprint runs a command from trusted repository configuration.** This can supply paired runs on demand. It makes Footprint responsible for installation, toolchains, isolation, cleanup, limits, and execution failures.
- **Footprint omits test comparisons.** This keeps the report independent of CI result formats. Reviewers would determine from CI whether failures are shared or changed.

The Echo investigation illustrates why test context is part of attribution. The 31 passing tests came from a focused invocation with the trusted_runtime feature. The nine inherited failures came from a wider invocation. [Echo #1193](https://github.com/flyingrobots/echo/pull/1193)
