import { describe, expect, test, setDefaultTimeout } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gitReadQueries } from "../src/adapters/git/reads.ts";
import { gitNumstat } from "../src/adapters/git/numstat.ts";
import { gitIdentity } from "../src/adapters/git/identity.ts";
import { stripGitRepositoryLocation } from "../src/git-environment.ts";
import type { Failure } from "../src/symbols.ts";
import { fakeGitReads } from "./fakes/git-reads.ts";
import { importHistory } from "./fixtures/git-history.ts";

setDefaultTimeout(0);

const env = { ...stripGitRepositoryLocation(process.env), GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

function git(cwd: string, args: string[], input?: string): string {
  const result = Bun.spawnSync(["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid",
    "-c", "commit.gpgsign=false", ...args],
  { cwd, env, stdin: input === undefined ? "ignore" : Buffer.from(input), stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}

async function history(batchSize = 0) {
  const repo = mkdtempSync(join(tmpdir(), "footprint-git-reads-"));
  const unusual = "source path\nwith newline.ts";
  const original = "const first = 'café';\n";
  const revised = "const first = '雪';\n";
  const batch = Array.from({ length: batchSize }, (_, n) => ({ name: `batch-${n}`, contents: `object ${n}: café\0雪\n` }));
  const { main: base, heads } = await importHistory(repo, {
    [unusual]: original, "binary.dat": "before\0after", "rename\nold.txt": "pure rename\n",
    "spacing.txt": "a b\n\n", "attributes.txt": "before\n", ".gitattributes": "attributes.txt diff=fixture\n",
  }, {
    candidate: { ref: "main", files: {
      [unusual]: revised, "binary.dat": "other\0after", "rename\nold.txt": null,
      "rename\nnew.txt": "pure rename\n", "spacing.txt": "a  b\n\n\n", "attributes.txt": "after\n",
      ...Object.fromEntries(batch.map(({ name, contents }) => [name, contents])),
    } },
    ...Object.fromEntries(batch.map(({ name }) => [name, { from: "candidate", files: {} }])),
  });
  const head = heads.candidate!;
  git(repo, ["config", "diff.fixture.binary", "true"]);
  git(repo, ["config", "diff.renames", "false"]);
  git(repo, ["config", "diff.algorithm", "histogram"]);
  const before = git(repo, ["rev-parse", `${base}:${unusual}`]);
  const after = git(repo, ["rev-parse", `${head}:${unusual}`]);
  const commits = batch.map(({ name }) => heads[name]!);
  const blobsByName = new Map<string, string>();
  if (batchSize > 0) {
    for (const row of git(repo, ["ls-tree", "-z", head]).split("\0")) {
      const match = /^100644 blob ([a-f0-9]{40})\t(batch-\d+)$/.exec(row);
      if (match !== null) blobsByName.set(match[2]!, match[1]!);
    }
  }
  const blobs = batch.map(({ name }) => {
    const blob = blobsByName.get(name);
    if (blob === undefined) throw new Error(`Missing batch fixture blob ${name}`);
    return blob;
  });
  return { repo, base, head, unusual, original, revised, before, after, commits, blobs };
}

describe("Git read operations (flyingrobots/footprint#104)", () => {
  test("the same unusual path, mixed object answers and changed lines pass through the fake and real Git", async () => {
    const { repo, base, head, unusual, original, revised, before, after } = await history();
    const missing = "f".repeat(40);
    const lines = { binary: false, hunks: 1, old: [1], new: [1], blank: { old: [], new: [] } };
    const tracked = [".gitattributes", "attributes.txt", "binary.dat", "rename\nnew.txt", unusual, "spacing.txt"];
    const real = gitReadQueries(repo);
    const fake = fakeGitReads({
      tracked, commits: new Set([base, head]), mergeBases: new Map([[`${base} ${head}`, base]]),
      paths: new Map([[`${base}:${unusual}`, before], [`${head}:${unusual}`, after]]),
      blobs: new Map([[before, original], [after, revised]]), changes: new Map([[`${base} ${head} ${unusual}`, lines]]),
    });

    for (const read of [real, fake]) {
      expect(await read.trackedFiles()).toEqual(tracked);
      expect(await read.mergeBase(base, head)).toBe(base);
      expect(await read.commits([head, missing, base, head])).toEqual(new Map([[head, true], [missing, false], [base, true]]));
      expect(await read.blobId(base, unusual)).toBe(before);
      expect(await read.blobId(head, unusual)).toBe(after);
      expect(await read.blobId(head, "missing")).toBeNull();
      expect(await read.blobs([before, missing, after])).toEqual(new Map<string, string | Failure<"git.show_failed">>([
        [before, original], [missing, { code: "git.show_failed", reason: `git cat-file blob ${missing} failed: the object is missing` }], [after, revised],
      ]));
      expect(await read.changedLines(base, head, unusual)).toEqual(lines);
    }
  });

  test("normal and whitespace-filtered composition preserve rename, binary and attributes semantics", async () => {
    const { repo, base, head } = await history();
    const native = gitNumstat(repo);
    const result = await native.numstat(`${base}..${head}`, false);
    if (!("changes" in result)) throw new Error(result.detail);
    expect(result.changes).toEqual(expect.arrayContaining([
      { path: "rename\nnew.txt", previousPath: "rename\nold.txt", binary: false, added: 0, removed: 0 },
      { path: "binary.dat", binary: true, added: 0, removed: 0 },
      { path: "attributes.txt", binary: true, added: 0, removed: 0 },
      { path: "spacing.txt", binary: false, added: 2, removed: 1 },
    ]));
    const whitespace = await native.numstat(`${base}..${head}`, true);
    if (!("changes" in whitespace)) throw new Error(whitespace.detail);
    expect(whitespace.changes).toEqual(result.changes.filter(({ path }) => path !== "spacing.txt"));
  });

  test("larger commit and blob batches each use one process, including when a member is missing", async () => {
    const { repo, commits, blobs } = await history(40);
    const real = Bun.which("git")!;
    const tooling = join(repo, ".git", "process-spy");
    mkdirSync(tooling);
    const calls = join(tooling, "calls");
    const executable = join(tooling, "git");
    writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' "$*" >> "${calls}"\nexec "${real}" "$@"\n`);
    chmodSync(executable, 0o755);
    const checked = gitReadQueries(repo, { executable });
    const absent = "f".repeat(40);
    for (const count of [1, 40]) {
      writeFileSync(calls, "");
      expect(await checked.commits([absent, ...commits.slice(0, count)])).toEqual(new Map([[absent, false], ...commits.slice(0, count).map((oid) => [oid, true] as const)]));
      const content = await checked.blobs([absent, ...blobs.slice(0, count)]);
      if ("code" in content) throw new Error(content.reason);
      expect(content.size).toBe(count + 1);
      expect(content.get(absent)).toMatchObject({ code: "git.show_failed" });
      expect(content.get(blobs[count - 1]!)).toBe(`object ${count - 1}: café\0雪\n`);
      expect(readFileSync(calls, "utf8").trim().split("\n")).toEqual([
        "cat-file --batch-check=%(objectname) %(objecttype)", "cat-file --batch",
      ]);
    }
  });

  test("Git distinguishes absent evidence from a failed merge base or blob read", async () => {
    const { repo, base, head, unusual } = await history();
    const rootTree = git(repo, ["rev-parse", "HEAD^{tree}"]);
    const unrelated = git(repo, ["commit-tree", rootTree, "-m", "independent root"]);
    const normal = gitReadQueries(repo);
    expect(await normal.mergeBase(base, unrelated)).toBeNull();
    expect(await normal.blobId(head, "absent.ts")).toBeNull();

    const executable = join(repo, ".git", "failed-git");
    writeFileSync(executable, "#!/bin/sh\nprintf '%s\\n' 'fixture object database failure' >&2\nexit 128\n");
    chmodSync(executable, 0o755);
    const failed = gitReadQueries(repo, { executable });
    expect(await failed.mergeBase(base, head)).toMatchObject({ code: "git.merge_base", reason: expect.stringContaining("fixture object database failure") });
    expect(await failed.blobId(head, unusual)).toMatchObject({ code: "git.show_failed", reason: expect.stringContaining("fixture object database failure") });
  });

  test("read deadlines report a failure before Git answers", async () => {
    const { repo, base, head, unusual } = await history();
    const executable = join(repo, ".git", "waiting-git");
    writeFileSync(executable, "#!/bin/sh\nwhile :; do /bin/sleep 60; done\n");
    chmodSync(executable, 0o755);
    const git = gitReadQueries(repo, { executable, timeoutMs: 150 });
    expect(await git.mergeBase(base, head)).toMatchObject({ code: "git.merge_base", reason: expect.stringContaining("150 ms") });
    expect(await git.blobId(head, unusual)).toMatchObject({ code: "git.show_failed", reason: expect.stringContaining("150 ms") });
  });

  test("tracked paths preserve an initial UTF-8 BOM as part of the filename", async () => {
    const repo = mkdtempSync(join(tmpdir(), "footprint-tracked-bom-"));
    const filename = "\uFEFFtracked.ts";
    git(repo, ["init", "-qb", "main"]);
    writeFileSync(join(repo, filename), "const tracked = true;\n");
    git(repo, ["add", "--", filename]);
    expect(await gitReadQueries(repo).trackedFiles()).toEqual([filename]);
  });

  test("an unframed ls-files response cannot supply tracked paths", async () => {
    const { repo } = await history();
    const executable = join(repo, ".git", "malformed-index");
    writeFileSync(executable, "#!/bin/sh\nprintf '%s' 'unterminated.ts'\n");
    chmodSync(executable, 0o755);
    expect(await gitReadQueries(repo, { executable }).trackedFiles()).toBeNull();
  });

  test("a diff with unsafe coordinates cannot supply changed lines", async () => {
    const { repo, base, head, unusual } = await history();
    const executable = join(repo, ".git", "malformed-diff");
    writeFileSync(executable, "#!/bin/sh\nprintf '%s\\n' '@@ -9007199254740992 +1 @@' '-old' '+new'\n");
    chmodSync(executable, 0o755);
    expect(await gitReadQueries(repo, { executable }).changedLines(base, head, unusual))
      .toMatchObject({ code: "git.diff_failed", reason: expect.stringContaining("invalid changed-line coordinates") });
  });

  test("truncated and malformed hunks cannot supply changed lines", async () => {
    const { repo, base, head, unusual } = await history();
    const executable = join(repo, ".git", "malformed-hunks");
    const reads = gitReadQueries(repo, { executable });
    for (const header of ["@@ -1,2 +1,2 @@", "@@ unexpected header @@"]) {
      writeFileSync(executable, `#!/bin/sh\nprintf '%s\\n' '${header}' '-old' '+new'\n`);
      chmodSync(executable, 0o755);
      expect(await reads.changedLines(base, head, unusual)).toMatchObject({ code: "git.diff_failed" });
    }
  });

  test.each([
    ["arbitrary marker", "@@ -1 +1 @@\n-old\n\\ bogus\n+new\n"],
    ["premature marker", "@@ -1,2 +1,2 @@\n-old\n\\ No newline at end of file\n+new\n unchanged\n"],
    ["context-only hunk", "@@ -1 +1 @@\n unchanged\n"],
    ["cross-hunk EOF marker", "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n@@ -3 +3 @@\n-old later\n+new later\n"],
    ["out-of-order coordinates", "@@ -3 +3 @@\n-old later\n+new later\n@@ -1 +1 @@\n-old\n+new\n"],
    ["anchor beyond old-side EOF", "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n@@ -3,0 +4 @@\n+later addition\n"],
    ["anchor beyond new-side EOF", "@@ -1 +1 @@\n-old\n+new\n\\ No newline at end of file\n@@ -4 +3,0 @@\n-later removal\n"],
  ])("rejects %s while reading changed lines", async (_name, patch) => {
    const { repo, base, head, unusual } = await history();
    const executable = join(repo, ".git", "invalid-hunk-body");
    writeFileSync(executable, `#!/bin/sh\n/bin/cat <<'PATCH'\n${patch}PATCH\n`);
    chmodSync(executable, 0o755);
    expect(await gitReadQueries(repo, { executable }).changedLines(base, head, unusual))
      .toMatchObject({ code: "git.diff_failed" });
  });

  test("adjacent hunks accept an empty range anchored exactly at EOF", async () => {
    const { repo, base, head, unusual } = await history();
    const executable = join(repo, ".git", "adjacent-hunks");
    const patch = "@@ -1 +1 @@\n-old\n\\ No newline at end of file\n+new\n@@ -1,0 +2 @@\n+adjacent addition\n";
    writeFileSync(executable, `#!/bin/sh\n/bin/cat <<'PATCH'\n${patch}PATCH\n`);
    chmodSync(executable, 0o755);
    expect(await gitReadQueries(repo, { executable }).changedLines(base, head, unusual)).toEqual({
      binary: false, hunks: 2, old: [1], new: [1, 2], blank: { old: [], new: [] },
    });
  });

  test("legitimate blank context and no-newline markers retain their line coordinates", async () => {
    const { repo } = await history();
    const path = "context.txt";
    writeFileSync(join(repo, path), "original first\ncontext\n\ncontext\noriginal last");
    git(repo, ["add", "--", path]);
    git(repo, ["commit", "-qm", "add context fixture"]);
    const base = git(repo, ["rev-parse", "HEAD"]);
    writeFileSync(join(repo, path), "changed first\ncontext\n\ncontext\nchanged last");
    git(repo, ["commit", "-qam", "change both ends"]);
    const head = git(repo, ["rev-parse", "HEAD"]);
    git(repo, ["config", "diff.interHunkContext", "4"]);
    git(repo, ["config", "diff.suppressBlankEmpty", "true"]);
    expect(await gitReadQueries(repo).changedLines(base, head, path)).toEqual({
      binary: false, hunks: 1, old: [1, 5], new: [1, 5], blank: { old: [], new: [] },
    });
    git(repo, ["config", "diff.interHunkContext", "0"]);
    expect(await gitReadQueries(repo).changedLines(base, head, path)).toEqual({
      binary: false, hunks: 2, old: [1, 5], new: [1, 5], blank: { old: [], new: [] },
    });
  });

  test("effective remote URLs retain Git's insteadOf rewrites", async () => {
    const { repo } = await history();
    git(repo, ["config", "remote.origin.url", "fixture:team/project.git"]);
    git(repo, ["config", "url.https://example.invalid/.insteadOf", "fixture:"]);
    expect(await gitIdentity(repo).remotes()).toContainEqual({ name: "origin", url: "https://example.invalid/team/project.git" });
  });
});
