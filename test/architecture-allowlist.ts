// The modules that still break the architecture rules (test/architecture.test.ts), and how many
// times each breaks each rule. The counts must match the source exactly. A new offence fails, so
// the list cannot grow; a fixed one fails until its count here is lowered, so the list only
// shrinks, and an entry goes when its module is clean. A new module never joins this list: its IO
// goes behind a port.
//
// Cut by: #104 git reads, #105 merges and fetch, #106 graft, #107 gh, #108 files, clock,
// environment and randomness, #109 output (all flyingrobots/footprint).
import type { Rule } from "./architecture-scan.ts";

export const ALLOWED: Readonly<Record<string, Readonly<Partial<Record<Rule, number>>>>> = {
  "src/bound.ts": { cast: 1 }, // #109
  "src/bounded.ts": { cast: 2, clock: 1, host: 1, process: 1 }, // #104, #106: the bounded runner becomes adapter code
  "src/callsites.ts": { fs: 1, process: 2 }, // #104 (tracked files), #108 (reads)
  "src/cli.ts": { cast: 2, decode: 3, emit: 3, env: 4, fs: 2, host: 1, process: 7, record: 1, unknown: 3 }, // #104, #107, #108, #109
  "src/comment.ts": { cast: 5, clock: 1, decode: 6, fs: 3, process: 1, record: 2, unknown: 2 }, // #107, #108, #109
  "src/exports.ts": { cast: 8, decode: 2, emit: 3, fs: 2, process: 2, record: 12, unknown: 17 }, // #104, #106, #109
  "src/graft.ts": { cast: 1, decode: 2, fs: 2, process: 2, unknown: 1 }, // #106
  "src/impact.ts": { cast: 4, decode: 2, record: 1, unknown: 3 }, // #108: the impact file is decoded in its adapter
  "src/landing.ts": { fs: 2 }, // #108
  "src/mergetree.ts": { clock: 1, env: 4, fs: 25, host: 2, process: 3, random: 2 }, // #105, #108
  "src/pulls.ts": { cast: 4, decode: 1, process: 4, unknown: 10 }, // #107
  "src/remote.ts": { cast: 6, clock: 1, decode: 1, process: 1, unknown: 8 }, // #107
  "src/report.ts": { cast: 3, decode: 3, emit: 7, fs: 4, record: 3, unknown: 3 }, // #109
  "src/symbols.ts": { cast: 7, clock: 1, decode: 1, env: 3, fs: 5, process: 3, record: 1, unknown: 14 }, // #104, #106, #108
};
