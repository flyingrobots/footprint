// The files, clock, environment and randomness adapters, and the fakes that stand in for them
// (flyingrobots/footprint#108). One contract, run against both, so a fake cannot drift from what
// the real adapter does.
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemClock, systemEnvironment, systemFiles, systemRandom } from "../src/adapters/system.ts";
import type { ClockPort, EnvironmentPort, FilesPort, RandomPort } from "../src/ports/index.ts";
import { fixedClock, mapEnvironment, memoryFiles, seededRandom } from "./fakes/system.ts";
import { timestamp } from "../src/comment.ts";
import { readLandingDocs } from "../src/landing.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const dir = mkdtempSync(join(tmpdir(), "footprint-files-"));
writeFileSync(join(dir, "a.md"), "héllo\n");
writeFileSync(join(dir, "bin"), new Uint8Array([0x61, 0, 0x62]));
mkdirSync(join(dir, "folder"));
const locked = join(dir, "locked");
writeFileSync(locked, "secret");
chmodSync(locked, 0o000);
const asRoot = process.getuid?.() === 0;

const files: Array<[string, FilesPort, (name: string) => string]> = [
  ["the real adapter", systemFiles(), (n) => join(dir, n)],
  ["the in-memory fake", memoryFiles({ "/x/a.md": "héllo\n", "/x/bin": new Uint8Array([0x61, 0, 0x62]), "/x/folder": null, "/x/locked": null }), (n) => `/x/${n}`],
];

describe.each(files)("FilesPort: %s", (_, port, at) => {
  test("reads text and bytes", async () => {
    expect(await port.readText(at("a.md"))).toBe("héllo\n");
    expect(await port.readBytes(at("bin"))).toEqual(new Uint8Array([0x61, 0, 0x62]));
  });
  test("a file that is not there is file.missing, with the system's message", async () => {
    const r = await port.readText(at("nope.md"));
    expect(r).toMatchObject({ code: "file.missing" });
    expect(typeof r === "string" ? "" : r.reason).toContain("ENOENT");
    expect(await port.readBytes(at("nope.md"))).toMatchObject({ code: "file.missing" });
  });
  test("a file that cannot be read is file.unreadable", async () => {
    expect(await port.readText(at("folder"))).toMatchObject({ code: "file.unreadable" });
    if (!asRoot) expect(await port.readText(at("locked"))).toMatchObject({ code: "file.unreadable" });
  });
});

const clocks: Array<[string, ClockPort]> = [["the real adapter", systemClock()], ["the fake", fixedClock(Date.UTC(2026, 0, 2, 3, 4, 5))]];
describe.each(clocks)("ClockPort: %s", (_, clock) => {
  test("reads whole milliseconds since the epoch, never going back", () => {
    const a = clock.now(), b = clock.now();
    expect(Number.isInteger(a) && a > 0).toBe(true);
    expect(b).toBeGreaterThanOrEqual(a);
  });
});

const randoms: Array<[string, RandomPort]> = [["the real adapter", systemRandom()], ["the fake", seededRandom(7)]];
describe.each(randoms)("RandomPort: %s", (_, random) => {
  test("draws the bytes asked for, as lowercase hex, and two draws differ", () => {
    const a = random.hex(8), b = random.hex(8);
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(random.hex(3)).toMatch(/^[0-9a-f]{6}$/);
    expect(a).not.toBe(b);
  });
});

process.env.FOOTPRINT_TEST_SYSTEM_ADAPTER = "set";
const environments: Array<[string, EnvironmentPort, string]> = [
  ["the real adapter", systemEnvironment(), "FOOTPRINT_TEST_SYSTEM_ADAPTER"],
  ["the fake", mapEnvironment({ FOOTPRINT_TEST_SYSTEM_ADAPTER: "set" }), "FOOTPRINT_TEST_SYSTEM_ADAPTER"],
];
describe.each(environments)("EnvironmentPort: %s", (_, environment, name) => {
  test("reads a set variable, and undefined for one that is not set", () => {
    expect(environment.get(name)).toBe("set");
    expect(environment.get("FOOTPRINT_TEST_NEVER_SET_9f8e")).toBeUndefined();
  });
});

describe("the fakes are deterministic", () => {
  test("the same seed draws the same, and a fixed clock moves only when told", () => {
    expect(seededRandom(3).hex(8)).toBe(seededRandom(3).hex(8));
    const c = fixedClock(1000);
    expect(c.now()).toBe(1000);
    c.advance(5);
    expect(c.now()).toBe(1005);
  });
});

describe("the logic reads the host only through the ports", () => {
  test("the Changelog timestamp is the clock's reading, to the second in UTC", () => {
    expect(timestamp(fixedClock(Date.UTC(2026, 0, 2, 3, 4, 5, 678)))).toBe("2026-01-02T03:04:05Z");
  });
  test("landing documents come from the files port; an unreadable file is identified", async () => {
    const docs = await readLandingDocs(memoryFiles({ "/r/RELEASE.md": "# Releasing\n\n## After merge\n\n- Tag it.\n", "/r/AGENTS.md": null }), "/r");
    expect(docs).toEqual([{ file: "RELEASE.md", text: "# Releasing\n\n## After merge\n\n- Tag it.\n" }, { file: "AGENTS.md", text: null, unreadable: true }]);
  });
});
