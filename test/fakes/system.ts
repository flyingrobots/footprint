// In-memory fakes of the files, clock, environment and randomness ports (flyingrobots/footprint#108).
// test/system-adapters.test.ts holds each to the same contract as its real adapter.
import type { ClockPort, EnvironmentPort, FileFailure, FilesPort, RandomPort } from "../../src/ports/index.ts";

/** Files from a map of path to content; a path not in it is missing, one mapped to null unreadable. */
export function memoryFiles(files: Readonly<Record<string, string | Uint8Array | null>>): FilesPort {
  const look = (path: string): Uint8Array | FileFailure => {
    if (!(path in files)) return { code: "file.missing", reason: `ENOENT: no such file or directory, open '${path}'` };
    const f = files[path];
    if (f === null || f === undefined) return { code: "file.unreadable", reason: `EACCES: permission denied, open '${path}'` };
    return typeof f === "string" ? new TextEncoder().encode(f) : f;
  };
  return {
    readBytes: async (path) => look(path),
    async *streamBytes(path) { yield look(path); },
    readText: async (path) => { const b = look(path); return b instanceof Uint8Array ? new TextDecoder().decode(b) : b; },
  };
}

/** A clock that reads `at` (milliseconds since the epoch) until moved. */
export function fixedClock(at: number): ClockPort & { advance(ms: number): void } {
  let now = at;
  return { now: () => now, advance: (ms) => { now += ms; } };
}

export function mapEnvironment(vars: Readonly<Record<string, string>>): EnvironmentPort {
  return { get: (name) => vars[name] };
}

/** Deterministic randomness: a counter, so two draws differ and every run draws the same. */
export function seededRandom(seed = 1): RandomPort {
  let n = seed;
  return { hex: (bytes) => { n = (n * 1103515245 + 12345) >>> 0; return n.toString(16).padStart(8, "0").repeat(Math.ceil(bytes / 4)).slice(0, bytes * 2); } };
}
