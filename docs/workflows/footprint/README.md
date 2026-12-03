# Publish Footprint from GitHub Actions

The Footprint workflow runs when a pull request opens, reopens, or receives new commits,
including while it is a draft. It evaluates the base and head commits from the event in
a full-history checkout. A separate job checks the live head during publication and keeps
one publication workflow active per pull request. The GitHub queue holds up to 100
pending runs in that group. When a live check observes movement, the same queue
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
    uses: flyingrobots/footprint/.github/workflows/footprint.yml@FOOTPRINT_COMMIT
    with:
      tool-ref: FOOTPRINT_COMMIT
```

The evaluation job uses only read permissions. The publishing job receives
pull-request write permission and loads the trusted tool plus the saved report.
Credentials for either checkout are removed before running the tool. The publishing
job uses GitHub’s Actions installation token. The job supplies the bot login for
Footprint’s current-user discovery call and sends all repository reads and writes
through GitHub CLI with the original job token. If the command’s live read observes
a head different from the artifact, the publisher writes a superseded-evaluation
Changelog row with the evaluated SHA. A notice shows both commits when the saved
evaluation carries its identity. The publisher retains an existing evaluation of
the live head and links the superseded artifact in its Changelog. A publisher-only
retry retrieves the artifact named by the evaluation job.
