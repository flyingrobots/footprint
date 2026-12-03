# Publish Footprint from GitHub Actions

The Footprint workflow runs when a pull request opens, reopens, or receives new commits,
including while it is a draft. It evaluates the base and head commits from the event in
a full-history checkout. A separate job checks the live head during publication and keeps
one publication workflow active per pull request. The GitHub queue holds up to 100
pending runs in that group. The publisher checks the head and base together. When either changes, the same queue
continues through one refresh of the latest observed head and base.

Pull requests from forks get a report artifact and a job summary. The publishing job
runs for same-repository pull requests with the repository's Actions token.

## Comment ownership

The Actions bot owns the comment it creates. Existing Footprint comments keep their
original author. If that author enabled the workflow later, publication stays with
them until they retire the marked comment. Footprint edits an existing marked comment
only when its author matches the publisher.

Automated reports leave agent interpretation unassessed. An agent can add its own
reading to the pull request conversation with a regular review comment and link to
the Footprint it assessed.

## Call the workflow

Create a workflow in the consuming repository and use the same trusted Footprint
commit in both positions below. Replace `FOOTPRINT_COMMIT` with a full commit ID that
contains the reusable workflow.

```yaml
name: Pull request Footprint

on:
  pull_request:
    types: [opened, synchronize, reopened]

jobs:
  footprint:
    permissions:
      contents: read
      pull-requests: write
    uses: flyingrobots/footprint/.github/workflows/footprint-publish.yml@FOOTPRINT_COMMIT
    with:
      tool-ref: FOOTPRINT_COMMIT
```

The evaluation job uses only read permissions. The publishing job receives
pull-request write permission and loads the trusted tool plus the saved report.
Credentials for either checkout are removed before running the tool. The publishing
job uses GitHub’s Actions installation token. The job supplies the bot login for
Footprint’s current-user discovery call and sends all repository reads and writes
through GitHub CLI with the original job token. If the pinned tool predates managed
publication, the saved evaluation remains available as an artifact. If the command’s
live read observes a different head, a notice shows the evaluated and observed heads.
If the base changed, the publisher keeps any existing report and records the
superseded evaluation in its Changelog with a link to the artifact. A publisher-only
retry retrieves the artifact named by the evaluation job.

## Upgrade a workflow installed before managed freshness

GitHub reruns use the original event ref and commit. A reusable workflow
pinned to a commit also keeps that version when rerun. A legacy publisher may
therefore write an older evaluation of the same head after a managed publisher
has already posted. Give the managed publisher a new workflow file and
disable the legacy workflow by ID in the repository where it ran. For Footprint
itself, retire `.github/workflows/footprint.yml` and the preview workflow
`.github/workflows/footprint-managed.yml`. Drain queued or running jobs from both
workflows before starting managed publication. For an installation that
uses a reusable workflow, apply this procedure to the consumer’s top-level workflow.

Keep the same per-pull-request concurrency group and Actions bot identity. A comment
from the previously published workflow carries no managed issuer, so the replacement
can update it in place. Footprint also recognizes its two retired repository-specific
preview issuers.

If your existing comment already carries a managed issuer, first disable the old
top-level workflow and verify that its queued and running jobs have drained. In the
replacement caller, pass the retired workflow path as `retired-workflow` beside
`tool-ref`. For example, set `retired-workflow: .github/workflows/footprint-old.yml`.
Pin the reusable workflow and tool to a commit that supports this input.

The new publisher derives the former issuer from that path in the same repository.
It can update the existing bot-owned comment when the supplied path matches its
issuer. Subsequent reports carry the replacement’s issuer. Keep the input while
other open pull requests still carry the old issuer, then remove it.

GitHub keeps disabled runs in history and prevents their reruns. Leave the legacy workflow disabled while its
runs are eligible for rerun. See
[Disabling a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/disable-and-enable-workflows)
and [Re-running workflows and jobs](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs).
