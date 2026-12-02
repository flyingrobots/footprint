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
  "src/bound.ts": { cast: 1 }, // Object.keys(start) as K[]: TypeScript types Object.keys as string[], so a generic record's keys need the cast
  "src/bounded.ts": { cast: 2, clock: 1, host: 1, process: 1 }, // #104: the bounded process runner, which the git and graft adapters both use, moves into src/adapters/
  "src/callsites.ts": { fs: 1, process: 2 }, // #104 (tracked files), #108 (reads)
  "src/cli.ts": { decode: 2, env: 2, host: 1, process: 3, record: 1, unknown: 1 }, // #104 and #105 (git, and the environment it starts from); decode: JSON.stringify quoting arguments in an error message; host, record, unknown: process.exit and the receipt-head hook at the composition root
  "src/comment.ts": { decode: 1 }, // JSON.stringify quoting the positional arguments in an error message
  "src/exports.ts": { process: 2 }, // #104 (the merge base)
  "src/impact.ts": { cast: 4, decode: 2, record: 1, unknown: 3 }, // #108: the impact file is decoded in its adapter
  "src/mergetree.ts": { clock: 1, env: 4, fs: 25, host: 2, process: 3, random: 2 }, // #105, #108
  "src/symbols.ts": { cast: 1, env: 1, process: 2, unknown: 1 }, // #104 (git), and isFailure(x: unknown), which can be typed over the domain union
};
