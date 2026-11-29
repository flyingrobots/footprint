// Every test process, and every CLI it spawns with `...process.env`, keeps footprint's scratch
// repositories (docs/adr/0001) in a temporary cache, never the real ~/.cache.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.XDG_CACHE_HOME = mkdtempSync(join(tmpdir(), "footprint-test-cache-"));
