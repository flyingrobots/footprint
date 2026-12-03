// Build all the commits of a real-Git fixture in one fast-import. Init and worktree checkout are
// separate from history creation. The marks file supplies the exact commit IDs without a Git call
// per branch.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ISOLATED_GIT_ENV } from "../history.ts";

type FileEntries = Readonly<Record<string, string | null | { readonly gitlink: string }>>;

export interface FixtureBranch {
  readonly from?: string;
  readonly files: FileEntries;
  readonly ref?: string;
  readonly message?: string;
  readonly merges?: readonly string[];
}

export async function importHistory(
  dir: string, base: FileEntries, branches: Readonly<Record<string, FixtureBranch>>,
  { checkout = "main", objectFormat = "sha1" }: { checkout?: string; objectFormat?: "sha1" | "sha256" } = {},
): Promise<{ readonly dir: string; readonly main: string; readonly heads: Readonly<Record<string, string>> }> {
  async function git(args: string[], input?: string): Promise<void> {
    const process = Bun.spawn(["git", ...args], { cwd: dir, env: ISOLATED_GIT_ENV,
      stdin: input === undefined ? "ignore" : new Blob([input]), stdout: "ignore", stderr: "pipe" });
    const [status, err] = await Promise.all([process.exited, new Response(process.stderr).text()]);
    if (status !== 0) throw new Error(`git ${args.join(" ")}: ${err}`);
  }

  const marks = new Map<string, number>();
  const script: string[] = [];
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  for (const [name, branch] of [["main", { files: base }], ...Object.entries(branches)] satisfies [string, FixtureBranch][]) {
    const mark = marks.size + 1;
    const parent = name === "main" ? null : marks.get(branch.from ?? "main");
    if (parent === undefined) throw new Error(`The fixture branch ${name} requires an earlier parent`);
    marks.set(name, mark);
    script.push(`commit refs/heads/${branch.ref ?? name}\nmark :${mark}\ncommitter Fixture <fixture@example.invalid> 1767268800 +0000\n`, data(branch.message ?? name));
    if (parent !== null) script.push(`from :${parent}\n`);
    for (const merged of branch.merges ?? []) {
      const mergedMark = marks.get(merged);
      if (mergedMark === undefined || mergedMark === mark) throw new Error(`The fixture merge ${name} requires an earlier parent ${merged}`);
      script.push(`merge :${mergedMark}\n`);
    }
    for (const [path, contents] of Object.entries(branch.files)) {
      const quoted = JSON.stringify(path);
      if (contents === null) script.push(`D ${quoted}\n`);
      else if (typeof contents === "string") script.push(`M 100644 inline ${quoted}\n`, data(contents));
      else script.push(`M 160000 ${contents.gitlink} ${quoted}\n`);
    }
    script.push("\n");
  }
  script.push("done\n");

  await git(["init", "-q", "-b", "fixture-unborn", `--object-format=${objectFormat}`]);
  const marksPath = join(dir, ".git", "fixture-marks");
  await git(["fast-import", "--quiet", `--export-marks=${marksPath}`], script.join(""));
  await git(["checkout", "-q", checkout]);

  const ids = new Map(readFileSync(marksPath, "utf8").trim().split("\n").map((line) => {
    const pair = /^:(\d+) ([0-9a-f]{40}|[0-9a-f]{64})$/.exec(line);
    if (pair === null) throw new Error("Git returned an invalid fixture mark");
    return [Number(pair[1]), pair[2]] as const;
  }));
  const oid = (name: string): string => {
    const id = ids.get(marks.get(name) ?? 0);
    if (id === undefined) throw new Error(`Git did not import fixture branch ${name}`);
    return id;
  };
  return { dir, main: oid("main"), heads: Object.fromEntries(Object.keys(branches).map((name) => [name, oid(name)])) };
}
