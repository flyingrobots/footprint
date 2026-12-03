# Date-time validation compatibility

The overlap timeline declares JSON Schema `date-time` for `pull_timeline.evaluated_at` and each
entry's `opened_at` and `merged_at`. In the comparison tree at `f7b400db` those fields belong to
`footprint.overlap` 2.10.0. The nullable `merged_at` also accepts null. The five schemas in the
published `@flyingrobots/footprint@0.7.1` npm archive contain no `date-time` format.
[Overlap schema at f7b400db](https://github.com/flyingrobots/footprint/blob/f7b400db7c3d15d745555fbde552ac3b4e2154e2/schemas/footprint.overlap.schema.json) · [Published package metadata](https://registry.npmjs.org/@flyingrobots%2ffootprint/0.7.1)

The comparison used AJV 2020-12 with the default, full validator from `ajv-formats` 3.0.1.
Validating a string with the declared format produced these results.

| Input | Pinned validator | RFC 3339 local hour |
| --- | --- | --- |
| `2026-12-03T16:20:00+05:45` | Accepted | In range |
| `2026-12-03T24:59:60+01:00` | Accepted | Out of range |
| `2026-12-03T24:00:00+01:00` | Rejected | Out of range |

The pinned validator checks the local hour on its ordinary-seconds path. The leap-second branch
uses the offset-adjusted hour and can accept an input with local hour 24. The upstream default
branch at `4ca86d21` retains that logic, version 3.0.1 was the latest npm release checked, and the
related offset issue remains open. [Pinned upstream implementation](https://github.com/ajv-validator/ajv-formats/blob/4ca86d21bd07571a30178cbb3714133db6eada9a/src/formats.ts) · [Upstream issue #86](https://github.com/ajv-validator/ajv-formats/issues/86) · [RFC 3339 §5.6](https://www.rfc-editor.org/rfc/rfc3339.html#section-5.6)

## Compatibility test plan

- During the generated-validator migration, compare the existing and generated validators on
  complete overlap records. Place the offset controls and local-hour counterexamples in each
  timeline field separately. Also check that a null `merged_at` is still accepted.
- Before tightening a contract, record which versions and consumers used the permissive
  validator. Include an ordinary offset timestamp and an in-range leap-second case as positive
  controls. Require both local-hour-24 cases to fail under the proposed strict validator.
- If a published contract needs stricter behavior, give that behavior a new result version.
  Keep reading existing receipts with their declared version and record the accepted-input
  difference in the changelog.
