// The modules that still break the architecture rules (test/architecture.test.ts), and which rules
// each breaks. This list may only shrink: an entry that no longer offends fails the test, so each
// adapter task removes its entries as it lands. A new module never joins it; it goes behind a port.
//
// Removed by: #104 git reads, #105 merges and fetch, #106 graft, #107 gh, #108 files, clock,
// environment and randomness, #109 output (all flyingrobots/footprint).
import type { Rule } from "./architecture-scan.ts";

export const ALLOWED: Readonly<Record<string, readonly Rule[]>> = {
  "src/bound.ts": ["cast"], // #109
  "src/bounded.ts": ["process", "host", "cast"], // #104, #106: the process runner becomes an adapter
  "src/callsites.ts": ["process", "fs"], // #104 (tracked files), #108 (reads)
  "src/cli.ts": ["process", "fs", "emit", "env", "cast"], // #104, #108, #109
  "src/comment.ts": ["process", "fs", "emit", "clock", "unknown", "record", "cast"], // #107, #108, #109
  "src/exports.ts": ["process", "fs", "emit", "unknown", "record", "cast"], // #104 (merge base), #106 (graft JSON), #109 (record, digest)
  "src/graft.ts": ["fs"], // #106
  "src/impact.ts": ["unknown", "record", "cast"], // #108 (the impact file is decoded in its adapter)
  "src/landing.ts": ["fs"], // #108
  "src/mergetree.ts": ["process", "fs", "clock", "env", "random", "host", "unknown"], // #105, #108
  "src/pulls.ts": ["process", "unknown", "cast"], // #107
  "src/remote.ts": ["process", "unknown", "cast"], // #107
  "src/report.ts": ["fs", "emit", "unknown", "record", "cast"], // #109
  "src/symbols.ts": ["process", "fs", "env", "unknown", "record", "cast"], // #104, #106, #108
};
