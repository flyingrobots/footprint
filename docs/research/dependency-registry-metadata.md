# Public dependency registry metadata

The probes covered 15 exact package versions from merged flyingrobots dependency bumps. All
35 sample requests returned HTTP 200 without credentials. One additional crates.io request
measured an adjacent sha2 version before the merged lockfile established the exact version
used below. Read times were 2026-12-02 20:52:43–20:56:03 UTC.

The public endpoints support useful evidence in all three registries. A bounded exact-version
npm request supplies the declared install hooks, licence, listed maintainer count and tarball
digest. Publication time requires the full package document, which reached 39,058,875
decoded bytes in this sample. crates.io supplies release metadata and checksums in one
request, with a second request for current owners. PyPI supplied upload times, licence,
ownership roles and per-file digests in one release request. Cargo and PyPI build-time behavior
is outside these metadata responses.

| Registry | Publish time | Install behavior | Licence | Maintainers | Integrity |
| --- | --- | --- | --- | --- | --- |
| npm | Full document `time[version]` | `scripts.preinstall`, `scripts.install` and `scripts.postinstall` declare hooks. Abbreviated `hasInstallScript` corroborated esbuild. | Exact-version `license` | Exact-version or full-document `maintainers` count, with the selected response identified | Exact-version `dist.integrity` compared with the lockfile's resolved SRI |
| crates.io | Exact-version `version.created_at` | Build scripts were unavailable in the sampled version responses | Exact-version `version.license` | `/owners` returns current user and team owners, counted separately | Exact-version `version.checksum` compared with Cargo's registry SHA-256 |
| PyPI | Earliest `urls[].upload_time_iso_8601` among the files returned for the exact release | Install and build behavior was unavailable in release metadata | `info.license_expression`, with legacy `info.license` identified where used | `ownership.roles` reports current Owner and Maintainer accounts separately | `urls[].digests.sha256` compared with each selected lockfile artifact by URL and filename |

_Table 1. Fields observed in unauthenticated registry responses. Ownership counts describe what each registry listed when read._

The probes read JSON only. A declared npm hook indicates declared behavior. Metadata did not
reveal npm's implicit native-build fallback, Cargo build-script content, or PyPI's build backend
behavior. Matching full hashes establishes agreement between registry metadata and the lockfile.

## npm

The exact-version endpoint returned all four lightweight fields in five of five samples.
Publication time was absent there and present in the full package document. The abbreviated
document returned `hasInstallScript: true` for esbuild. The field was absent for the other
four. Vite's exact-version response listed two maintainers and its full document listed
three, so the two endpoint counts should retain their provenance.

| Bump and pinned input | Package | Published UTC | Declared hooks · abbreviated flag | Licence | Listed maintainers, exact/full | SHA-512 prefix | Decoded bytes, exact/full |
| --- | --- | --- | --- | --- | ---: | --- | ---: |
| [jedit #130](https://github.com/flyingrobots/jedit/pull/130) · [lockfile](https://github.com/flyingrobots/jedit/blob/cb2d22e1e59b6a91c657896c04edf3a48c1048a3/package-lock.json) | `esbuild@0.28.1` | 2026-06-11T22:47:05.085Z | postinstall · true | MIT | 1/1 | `HrJrvZv5ayxBzPfw` | 4,854/1,264,676 |
| [wesley #867](https://github.com/flyingrobots/wesley/pull/867) · [lockfile](https://github.com/flyingrobots/wesley/blob/29a36e5650b9a6a89808dfc3de245bd4fa2e9801/pnpm-lock.yaml) | `commander@15.1.0` | 2026-11-07T01:27:22.311Z | none declared · absent | MIT | 2/2 | `cgnQ88TRrWcC7pVq` | 2,510/354,453 |
| [colorful-language #333](https://github.com/flyingrobots/colorful-language/pull/333) · [lockfile](https://github.com/flyingrobots/colorful-language/blob/2e64e578163bbb9cf814a9375e6950fe1f81f586/editors/vscode/package-lock.json) | `undici@7.30.1` | 2026-10-15T14:18:31.283Z | none declared · absent | MIT | 3/3 | `03KrMbjIFDWQR5RN` | 6,817/1,641,195 |
| [geordi #202](https://github.com/flyingrobots/geordi/pull/202) · [lockfile](https://github.com/flyingrobots/geordi/blob/6947ff96c5afdd8010c1f62e4dc409abc7da7c4e/pnpm-lock.yaml) | `vitest@4.1.11` | 2026-08-18T14:27:07.240Z | none declared · absent | MIT | 5/5 | `fhACrNXUidIbGSBr` | 5,805/2,320,989 |
| [geordi #201](https://github.com/flyingrobots/geordi/pull/201) · [lockfile](https://github.com/flyingrobots/geordi/blob/518a9e398bf77e52fceaa639b2bbdf15af653f68/pnpm-lock.yaml) | `vite@8.1.6` | 2026-10-06T04:51:51.393Z | none declared · absent | MIT | 2/3 | `aRAHIxx5SW5zc1sM` | 5,492/39,058,875 |

_Table 2. Five npm releases. All five full SRI values matched their pinned lockfiles. Digest prefixes are displayed for reference._

The two package-document requests tested both media types. A production metadata read can use
one request to the exact-version endpoint. Add one full-document request if publication time
is in scope and the response can be read within the byte limit. The abbreviated request adds
a request if used alongside either endpoint. It exceeded 1 MiB decoded for two samples and
did not supply the publication time.

## crates.io

| Bump and pinned input | Crate | Published UTC | Licence | Current owners, users/teams | SHA-256 prefix |
| --- | --- | --- | --- | ---: | --- |
| [wesley #896](https://github.com/flyingrobots/wesley/pull/896) · [lockfile](https://github.com/flyingrobots/wesley/blob/d048e5ce32de7c89d6c6603251a5b92b2068c016/Cargo.lock) | `jsonschema@0.63.2` | 2026-11-26T09:17:49.872533Z | MIT | 1/0 | `b0802aebc749a4ef` |
| [wesley #873](https://github.com/flyingrobots/wesley/pull/873) · [lockfile](https://github.com/flyingrobots/wesley/blob/9e8cd2b9c45a072e5e503e17e762f57e054b504f/Cargo.lock) | `sha2@0.11.1` | 2026-10-12T18:58:22.836567Z | MIT OR Apache-2.0 | 2/1 | `47d7069beb7d6ac7` |
| [wesley #895](https://github.com/flyingrobots/wesley/pull/895) · [lockfile](https://github.com/flyingrobots/wesley/blob/aa6f5ebc2c1a42a96e7255621a90188add1186d1/Cargo.lock) | `toml@1.2.3+spec-1.1.0` | 2026-11-25T01:44:12.122385Z | MIT OR Apache-2.0 | 1/1 | `26b1f26e9485c1fa` |
| [wesley #863](https://github.com/flyingrobots/wesley/pull/863) · [lockfile](https://github.com/flyingrobots/wesley/blob/f463cd85b170ffdf9e2c1cee83bc543f28b5385f/Cargo.lock) | `syn@3.0.10` | 2026-11-09T05:53:12.392384Z | MIT OR Apache-2.0 | 1/0 | `4ae9ccbea3a7b0b0` |
| [wesley #864](https://github.com/flyingrobots/wesley/pull/864) · [lockfile](https://github.com/flyingrobots/wesley/blob/7efd89b232fd8c9addcc3fc7ed9e1d19a400f2ff/Cargo.lock) | `serde_json@1.0.154` | 2026-10-11T15:31:46.076577Z | MIT OR Apache-2.0 | 1/1 | `e7e9cc8b1b852640` |

_Table 3. Five crates.io releases. All five full SHA-256 values matched the selected Cargo.lock entries._

This study received HTTP 200 from both the version and owners endpoints for each crate without
an Authorization header. The Cargo API reference describes the authenticated owner command.
The observed public response supplies authorization roles at lookup time. A team counts as
one entry. Build-script presence remains unavailable from these two responses.

## PyPI

| Bump and pinned input | Package | Earliest returned upload UTC | Licence | Current owners/maintainers | Matching lockfile artifacts / release files | First matched SHA-256 prefix |
| --- | --- | --- | --- | ---: | ---: | --- |
| [reader #5](https://github.com/flyingrobots/reader/pull/5) · [lockfile](https://github.com/flyingrobots/reader/blob/12fc902fd42762ee5eb36d03867dbbf0e991ee35/uv.lock) | `certifi@2026.10.19` | 2026-10-20T02:24:15.072385Z | MPL-2.0 (legacy field) | 1/0 | 2/2 | `035c1e85572b141b` |
| [reader #206](https://github.com/flyingrobots/reader/pull/206) · [lockfile](https://github.com/flyingrobots/reader/blob/09117b0dc2429e64d4015c609cae089dc5bec916/uv.lock) | `pypdf@6.21.4` | 2026-10-28T17:00:53.146109Z | BSD-3-Clause | 3/0 | 2/2 | `c8817e3f888d47a0` |
| [AI-TTS #158](https://github.com/flyingrobots/AI-TTS/pull/158) · [lockfile](https://github.com/flyingrobots/AI-TTS/blob/cbccb0ea673be1585a6b69e27426c788018d7e42/uv.lock) | `mcp@2.2.0` | 2026-09-07T16:06:19.711091Z | MIT (legacy field) | 3/1 | 2/2 | `2dc37ecb1974becd` |
| [reader #2](https://github.com/flyingrobots/reader/pull/2) · [lockfile](https://github.com/flyingrobots/reader/blob/760726f3b1618c9ac5734e4139081a1d9a35fc5c/uv.lock) | `fastembed@0.8.1` | 2026-09-22T20:01:22.789489Z | Apache-2.0 (legacy field) | 1/1 | 2/2 | `ad815f14873dce91` |
| [reader #2](https://github.com/flyingrobots/reader/pull/2) · [lockfile](https://github.com/flyingrobots/reader/blob/760726f3b1618c9ac5734e4139081a1d9a35fc5c/uv.lock) | `pillow@12.3.0` | 2026-07-01T11:53:27.808291Z | MIT-CMU | 4/0 | 78/87 | `3b8182a766685eaa` |

_Table 4. Five PyPI releases. The selected lockfile artifacts all matched an exact returned artifact URL and full SHA-256._

The exact release response included `ownership.roles` in all five samples. Each matched the
roles on the separately queried project response. The upload time names the earliest file
returned by the release endpoint. The project probe is unnecessary when the release response
already carries roles. Pillow's lockfile selected 78 of 87 files in the registry response.

## Commands and budget

Set `name` and `version` to a sample above. URL-encode a scoped npm name and version segments
that contain special characters. `curl -q` bypasses local curl defaults, and the probes sent
no authorization header. The table lockfile links pin the exact GitHub source used for comparison.

```bash
curl -qfsS --compressed --max-time 25 -H 'Accept: application/json' "https://registry.npmjs.org/$name/$version"
curl -qfsS --compressed --max-time 25 -H 'Accept: application/json' "https://registry.npmjs.org/$name"
curl -qfsS --compressed --max-time 25 -H 'Accept: application/vnd.npm.install-v1+json' "https://registry.npmjs.org/$name"
curl -qfsS --compressed --max-time 25 -A 'Footprint registry research (https://github.com/flyingrobots/footprint/issues/167)' "https://crates.io/api/v1/crates/$name/$version"
curl -qfsS --compressed --max-time 25 -A 'Footprint registry research (https://github.com/flyingrobots/footprint/issues/167)' "https://crates.io/api/v1/crates/$name/owners"
curl -qfsS --compressed --max-time 25 "https://pypi.org/pypi/$name/$version/json"
curl -qfsS --compressed --max-time 25 "https://pypi.org/pypi/$name/json"
```

The study used three HTTP requests per npm package, two per crate and two per PyPI package
to cross-check response variants. A run using one exact npm request, two crates.io requests
and one PyPI release request per package would spend 20 requests on these five packages
per registry. Adding the five npm full-document requests would raise that to 25, leaving
seven in a run with all 32 requests free. Footprint currently uses its [32-call budget for
GitHub reads](../../src/remote.ts). These costs compare with that ceiling and do not assume a
separate registry allowance or an untouched budget. Cache duplicate requests by registry, endpoint and
requested media type. Preserve unavailable results when the remaining count, expected
response size or provider refusal prevents a read.

- [npm package metadata](https://github.com/npm/registry/blob/main/docs/responses/package-metadata.md)
- [Cargo owners API](https://doc.rust-lang.org/cargo/reference/registry-web-api.html#owners-list)
- [crates.io response types](https://github.com/rust-lang/crates.io/blob/main/crates/crates_io_api_types/src/lib.rs)
- [PyPI JSON API](https://docs.pypi.org/api/json/)
