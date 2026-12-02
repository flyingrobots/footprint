---
status: proposed
---

# Where Footprint gets test results

Repository CI should choose and run the test command for each revision. Footprint would read
machine-readable results for the exact base and head commits. CI would run pull request code on an
isolated runner with scoped permissions and no secrets or writable resources shared with
privileged jobs. Footprint would report missing or incomparable evidence when it cannot pair
completed results for the same target and options. The proposal awaits the maintainer's decision
in [#133](https://github.com/flyingrobots/footprint/issues/133).

## Evidence

The Echo PR reports 31 passing tests for the focused grant-decoding invocation under the
`trusted_runtime` feature. It lists nine inherited failures in the wider bounded-read invocation
suite. These scopes differ, so a comparison needs the test target and feature flags as well as
the commit ID. [Echo #1193](https://github.com/flyingrobots/echo/pull/1193)

GitHub's Actions guidance explains how running pull request code in privileged workflows can
expose credentials and repository write access. It recommends least privilege and isolation.
[GitHub Actions secure use](https://docs.github.com/en/actions/reference/security/secure-use)

## Options

- **Repository CI runs the tests and Footprint reads the results.** CI owns the command, runner
  and isolation. Each result must identify its commit, target, options and completed test
  outcomes. A missing base result or failed build leaves evidence unavailable for comparison.
- **Footprint runs a command defined by trusted repository configuration.** Both revisions can
  use the same command. Footprint must provision isolated runners, load the command from a
  trusted revision and bound runtime. Repository build scripts, test helpers and dependencies
  execute inside the runner.
- **Footprint omits test comparisons.** Reviewers use their CI to distinguish a regression
  from a failure already present at the base.

The selected option determines the input to [#134](https://github.com/flyingrobots/footprint/issues/134).
