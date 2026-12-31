# The pull-request comment

A pull request carries **one** Footprint comment. `footprint comment` finds it and updates it in
place, or creates it, and appends a row to the **Changelog** at its foot saying when it was run,
on which head, what changed and why (flyingrobots/footprint#59). The report it posts can carry two
columns on its call-site tables, **Impact** and **Data flow**, which are the posting agent's
reading of the code, never footprint's measurement. This page is the reference for both; the
[test plan](test-plan.md) beside it is the contract ledger. The agent's procedure is in
[`skills/footprint/SKILL.md`](../../../skills/footprint/SKILL.md).

## The flow

```bash
footprint origin/main...origin/my-branch --human --max-chars 57344 --impact impact.jsonl > report.md
footprint comment 42 --report report.md --change "First report" --reason "Pull request opened" --remarks "none"
```

Run both from inside the repository the pull request belongs to: `gh` resolves the repository from
the working directory.

## `footprint comment`

```text
footprint comment <pr> --report <file> --reason <text> [--change <text>] [--remarks <text>]
```

`comment` must be the first argument that is not a flag. Every flag takes a value; an unknown flag
is an error. `--dry-run` does everything but the write, and its result says what it would have
done.

### Which comment it writes

1. The most recent comment whose first line is `<!-- footprint:report -->` and that the current
   `gh` user (`gh api user`) wrote. It is edited in place.
2. Failing that, if a comment carrying the marker was written by **someone else**, nothing is
   written: the command stops with `comment.other_author`. footprint never edits another user's
   comment, and posting a second one would break the one-comment rule.
3. Failing that, the most recent comment by the current user whose first line is `# Footprint` or `## Footprint` is **adopted**. It is edited in place, given the marker,
   and the new row's Remarks end `Adopted an earlier Footprint comment that carried no marker.`
   Existing Changelog rows are kept within the comment size bound. If there are none, the Changelog starts with the new row.
4. Failing that, a new comment.

When the current user has more than one marked (or, in case 3, more than one unmarked) Footprint
comment, the most recent is written and the others are named in a `comment.duplicates` warning.
They are never deleted.

### Comparing reports

The rendered report carries a compact, versioned summary in a hidden `footprint:summary/1`
marker. It stores the evaluated head, comparison base and target, composition counts, and
available export and open-work counts. The saved overlap figure counts pull requests with
shared changed paths. An unavailable figure is saved as `null`. The optional
Parley run ID identifies the receipt without publishing a local path. The marker counts
toward the same report and comment limits as the visible Markdown.

When `--change` is omitted, the publisher compares the saved summary with the one in the
previous comment. It reports measured differences and changes to known comparison commits. A
fresh runner reads the previous baseline from GitHub. An existing comment without a compatible
summary yields “Previous report baseline unavailable.” The first post yields “First report.”
Use `--change` to supply the Change cell directly.

### Evaluation time and posting time

The report opening preserves the evaluated head and the UTC time captured by the
report generator. The Changelog timestamp records the later publication operation.
When GitHub’s live head differs, the posted report shows both commits in a notice
beside the existing evaluation identity.

Before writing, the publisher checks the current comment’s evaluation identity.
If the current comment records a newer evaluation, this invocation leaves it in
place. An incoming report for a different head also leaves an existing evaluation of
the observed head in place. Once the current comment carries provenance, replacements
must carry it too.

The managed Actions publisher holds one queue for each pull request through both
publication and its bounded refresh. Across runs, the newer workflow run takes
precedence. Within a run, an evaluation of a later observed snapshot takes
precedence over a retry of the original event. Within each phase, the newer
attempt takes precedence. A refresh updates the same comment. A superseded
evaluation can leave a Changelog row while preserving newer evidence.
Separate manual clients using the same GitHub account need a shared queue for
publication ordering across hosts.

A replacement reusable workflow can supply the retired workflow’s issuer through
the managed publisher’s environment. That issuer authorizes a handoff only when
it matches the existing managed comment and the GitHub Actions bot owns the comment.
The [workflow runbook](../../workflows/footprint/README.md#upgrade-a-workflow-installed-before-managed-freshness)
describes the retirement and the consumer input.

### Readback

After a successful write, Footprint fetches the saved comment by ID. It compares the length and
SHA-256 of the sent and saved bodies after normalizing line endings. A mismatch emits
`comment.readback_mismatch` with the original character counts. A failed read emits
`comment.readback_unavailable`. Either warning leaves the successful write result available
for inspection at the returned URL.

### The comment's shape

```text
<!-- footprint:report -->
<the report, as footprint --human wrote it>

<details><summary>Changelog</summary>

| Timestamp | SHA | Change | Reason | Remarks |
| --------- | --- | ------ | ------ | ------- |
| 2026-11-23T14:03:12Z | 1a2b3c4 | First report | Pull request opened | none |

</details>
```

<sub>Illustrative: the row is an example of the form, not output captured from a run.</sub>

- The marker is an HTML comment, so it stays out of the rendered report. If it is removed, the current user's report can still be adopted through either recognised title.
- The Changelog is always the last thing in the comment. Its summary line and its two header lines
  are the owner's, byte for byte. The blank line after the summary is not in the owner's shape and
  is needed: without it GitHub renders the table as raw text, as checked with `gh api markdown`.
- Rows are append-only, oldest first. Every earlier row is carried over **verbatim**; the new row
  is the time in UTC (ISO-8601, to the second), the first 7 characters of the pull request's head
  commit as `gh pr view` reports it when the command runs, and the Change, Reason and Remarks given.
  In a cell `|` is escaped as `\|`, every newline becomes `<br>`, and an empty value is `—`.

### The size bound

GitHub rejects a comment body over 65536 characters. The report is the bulk of it, so the report is
run with `--max-chars 57344`, leaving 8192 for the marker and the Changelog. When the rows do not
all fit, the **newest** are kept and the Changelog ends with
`<sub>N older Changelog rows dropped to keep this comment within GitHub's 65536-character limit.</sub>`,
where `N` counts every row dropped by every run. When the report leaves no room for even the new
row, the command stops with `comment.too_long` and writes nothing.

### The result

One `footprint.comment` 1.0.0 line (`schemas/footprint.comment.schema.json`):

| Field | Meaning |
| --- | --- |
| `pull_request` | The pull request number |
| `action` | `created` or `updated`; under `--dry-run`, what would have been done |
| `adopted` | True when an unmarked Footprint comment was adopted |
| `dry_run` | True under `--dry-run`; nothing was written |
| `comment` | `id` and `url` (`html_url`) as GitHub answered the write or the recovery read; `null` where a dry run has none |
| `head_sha` | The 7-character head SHA written in the row |
| `row` | The row appended, before escaping |
| `changelog` | `rows` in the comment now, `carried` from before, `dropped` in all |
| `chars`, `limit` | The body's length and 65536 |

`--human` prints one sentence instead: what was done, the comment's URL and the row count.

### Errors and warnings

| Code | When | Exit |
| --- | --- | --- |
| `args.invalid` | No pull request number, or not a number; a missing `--report`, `--change` or `--reason`; an unknown flag or one without a value | 2 |
| `report.unreadable` | The `--report` file cannot be read, or is empty | 2 |
| `gh.not_found` | `gh` is not on `PATH` | 2 |
| `gh.unauthenticated`, `gh.rate_limited`, `gh.no_remote`, `gh.call_failed` | A `gh` call failed; `problem` carries gh's own message | 2 |
| `gh.timeout`, `gh.content_too_large`, `gh.interrupted` | A GitHub call hit a deadline or output limit, or a signal interrupted it. After an unconfirmed write, check the pull request before rerunning | 2 |
| `gh.response_invalid` | `gh` answered something footprint could not read: a comments line that is not a comment, or a write answer without its `id` or `html_url`. After a write, the remedy says the comment may have been written; a rerun finds and updates it | 2 |
| `comment.other_author` | The Footprint comment was written by another user; nothing was written | 2 |
| `comment.too_long` | The report leaves no room for one Changelog row under 65536 characters; nothing was written | 2 |
| `comment.duplicates` (warning) | The current user has more than one Footprint comment; the most recent is written, the rest are named | 0 |

### What it asks `gh`

```text
gh api user --jq .login
gh pr view <pr> --json headRefOid --jq .headRefOid
gh api repos/{owner}/{repo}/issues/<pr>/comments --paginate --jq <id, author, body, created_at per comment>
gh api --method POST  repos/{owner}/{repo}/issues/<pr>/comments --input -     (create)
gh api --method PATCH repos/{owner}/{repo}/issues/comments/<id> --input -     (update)
```

The body goes on standard input as `{"body": ...}`, never on the command line.

## `--max-chars`

`footprint <range> --human --max-chars <n>` bounds the report to `n` characters, from 40960 to
65536 (default 65536). Composition, landing and overlap keep their own budgets (16384, 8192 and
8192); the blast radius gets what they leave of `n`, so a lower bound trims the call-site and
symbol tables first, and every trim says how many rows it left out. Outside the range it is
`args.invalid`.

## Call-site readings

The posting agent can add its reading of the code with `--impact <file>`. Footprint identifies
call sites through its whole-word scan. The Sources appendix credits the posting agent for
the behavioural readings.

```json
{"symbol":"blastRadius","system":"src","impact":"...","dataFlow":"..."}
{"symbol":"blastRadius","system":"src","file":"src/cli.ts","impact":"...","dataFlow":"...","changesBehaviourWhen":"...","forGood":"...","forBad":"..."}
```

| Key | Column | What to put in it |
| --- | --- | --- |
| `impact` | Impact | The observed or anticipated effect in this part of the code |
| `dataFlow` | Data flow | Where the input comes from and where the result goes |
| `changesBehaviourWhen` | Changes behaviour when | The inputs or conditions under which behaviour changes |
| `forGood` | For good | The benefit the code reading supports |
| `forBad` | For bad | The downside the code reading supports |

Each line is a JSON object. `symbol`, `system`, `impact`, and `dataFlow` are required.
`file` and the three behavioural readings are optional. Each supplied value is a non-empty
string. Blank lines are allowed. Repeating a `(symbol, system, file)` key or supplying
invalid input produces `impact.invalid` with the line number.

A file-specific entry applies to that symbol in the named file and takes precedence over the
system entry. The summarised-symbols table uses the system entry. Missing readings appear as
`not assessed`. When every displayed row lacks a reading or has unavailable contributor data
for a column, one note below the table names the column and counts the affected rows.
The readings appear only in human reports and the Markdown stored in receipts.
They count against the report's size bound.

An entry that matches no call-site row of the range is an
`impact.unmatched` warning, because it is a typo or was written for an earlier head. Entries are
never carried from one run to the next: every run is a new head and is assessed again.
