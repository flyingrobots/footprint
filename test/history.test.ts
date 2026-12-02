// The fixed history the CLI tests run against (flyingrobots/footprint#70).
import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { HISTORY_BUNDLE, HISTORY_TAGS, ISOLATED_GIT_ENV, historyClone } from "./history.ts";

// No deadline on any test: test/no-deadline.test.ts says why.
setDefaultTimeout(0);

const ROOT = resolve(import.meta.dir, "..");
const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");
const git = (...args: string[]) => execFileSync("git", ["-C", historyClone(), ...args], { env: ISOLATED_GIT_ENV, encoding: "utf8" }).trim();

describe("the history fixture", () => {
  test("isolates fixture Git from inherited repository paths", () => {
    const fixture = mkdtempSync(join(tmpdir(), "footprint-fixture-location-"));
    const inherited = mkdtempSync(join(tmpdir(), "footprint-inherited-location-"));
    for (const directory of [fixture, inherited]) {
      execFileSync("git", ["-C", directory, "init", "-q"], { env: { PATH: process.env.PATH } });
    }
    const source = [
      "import { ISOLATED_GIT_ENV } from " + JSON.stringify(join(ROOT, "test/history.ts")) + ";",
      "const result = Bun.spawnSync(['git', '-C', Bun.argv[1], 'rev-parse', '--show-toplevel'], { env: ISOLATED_GIT_ENV });",
      "if (!result.success) throw Error(result.stderr.toString());",
      "console.log(result.stdout.toString().trim());",
    ].join("\n");
    const inheritedLocation = execFileSync(process.execPath, ["-e", source, fixture], {
      env: { ...process.env, GIT_DIR: join(inherited, ".git"), GIT_WORK_TREE: inherited }, encoding: "utf8",
    }).trim();
    const expected = execFileSync("git", ["-C", fixture, "rev-parse", "--show-toplevel"], {
      env: { PATH: process.env.PATH }, encoding: "utf8",
    }).trim();
    expect(inheritedLocation).toBe(expected);
  });

  test("the script rebuilds the committed bundle byte for byte", () => {
    const out = join(mkdtempSync(join(tmpdir(), "footprint-history-build-")), "history.bundle");
    execFileSync(process.execPath, [join(ROOT, "scripts/make-history-fixture.ts"), "--out", out], { stdio: "ignore" });
    expect(sha256(out)).toBe(sha256(HISTORY_BUNDLE));
  });

  test("a clone carries every tag, and its HEAD is a commit that touches only the README", () => {
    expect(git("tag", "--sort=creatordate").split("\n")).toEqual([...HISTORY_TAGS]);
    expect(git("rev-parse", "HEAD")).toBe(git("rev-parse", `${HISTORY_TAGS.at(-1)}^{commit}`));
    expect(git("diff", "--name-only", "HEAD~1", "HEAD")).toBe("README.md");
  });

  /**
   * Acceptance of flyingrobots/footprint#70: a CLI test reads this repository's `HEAD~N`, or a
   * commit of it named by id, only in the one smoke test, whose title starts "smoke:". Every other
   * range is a tag of the fixture.
   */
  test("no CLI test reads HEAD~N of this repository, except the smoke test", () => {
    for (const file of ["test/cli.test.ts", "test/impact.test.ts", "test/require-graft.test.ts"]) {
      let title = "";
      const strays: string[] = [];
      readFileSync(join(ROOT, file), "utf8").split("\n").forEach((line, i) => {
        const opened = /\btest\(\s*"([^"]*)"/.exec(line);
        if (opened) title = opened[1]!;
        if (/HEAD~\d|\b[0-9a-f]{7,40}~\d/.test(line) && !title.startsWith("smoke:")) strays.push(`${file}:${i + 1} (in "${title}")`);
      });
      expect(strays).toEqual([]);
    }
  });
});
