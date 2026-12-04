// The files, clock, environment and randomness adapters (flyingrobots/footprint#108): the only
// code that reads these from the host. test/system-adapters.test.ts holds each to the same
// contract as its fake in test/fakes/system.ts.
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile } from "node:fs/promises";
import type { ClockPort, EnvironmentPort, FileFailure, FilesPort, RandomPort } from "../ports/index.ts";

/** A read error as a FileFailure, keeping the system's message. */
function failure(e: unknown): FileFailure {
  const code = e !== null && typeof e === "object" && "code" in e ? e.code : undefined;
  const reason = e instanceof Error ? e.message : String(e);
  return { code: code === "ENOENT" ? "file.missing" : "file.unreadable", reason };
}

export function systemFiles(): FilesPort {
  return {
    async readText(path) {
      try { return await readFile(path, "utf8"); } catch (e) { return failure(e); }
    },
    async readBytes(path) {
      try { return new Uint8Array(await readFile(path)); } catch (e) { return failure(e); }
    },
    async *streamBytes(path) {
      try {
        const stream = createReadStream(path, { highWaterMark: 8192 });
        for await (const chunk of stream.iterator()) {
          if (!(chunk instanceof Uint8Array)) {
            yield { code: "file.unreadable", reason: "File stream did not yield bytes." };
            return;
          }
          yield chunk;
        }
      } catch (e) {
        yield failure(e);
      }
    },
  };
}

export function systemClock(): ClockPort {
  return { now: () => Date.now() };
}

export function systemEnvironment(): EnvironmentPort {
  return { get: (name) => process.env[name] };
}

export function systemRandom(): RandomPort {
  return { hex: (bytes) => randomBytes(bytes).toString("hex") };
}
