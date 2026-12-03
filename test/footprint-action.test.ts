import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { CHANGELOG_HEADER, CHANGELOG_OPEN, MARKER } from "../src/comment.ts";
import { parse } from "yaml";

setDefaultTimeout(0);

const file = join(import.meta.dir, "../.github/workflows/footprint-publish.yml");
const attempt = join(import.meta.dir, "../.github/workflows/footprint-attempt.yml");

test("managed publication has its own workflow identity for retiring legacy reruns", () => {
  expect(existsSync(join(import.meta.dir, "../.github/workflows/footprint.yml"))).toBe(false);
  expect(existsSync(join(import.meta.dir, "../.github/workflows/footprint-managed.yml"))).toBe(false);
  expect(existsSync(file)).toBe(true);
});

test("PR updates use a read-only report job and a serialized publisher", () => {
  expect(existsSync(file)).toBe(true);
  const workflow = parse(readFileSync(file, "utf8"));
  expect(workflow.on.pull_request.types).toEqual(["opened", "synchronize", "reopened"]);
  expect(workflow.on.workflow_call.inputs["tool-ref"].required).toBe(true);
  expect(workflow.concurrency.group).toContain("github.event.pull_request.number");
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  expect(workflow.concurrency.queue).toBe("max");
  const phases = parse(readFileSync(attempt, "utf8"));
  expect(phases.jobs.evaluate.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  expect(phases.jobs.publish.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  expect(phases.jobs.publish.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(phases.jobs.publish.needs).toBe("evaluate");
  expect(phases.jobs.evaluate.outputs["artifact-name"]).toContain("steps.artifact.outputs.name");
  const download = phases.jobs.publish.steps.find(({ uses }: { uses?: string }) =>
    uses?.startsWith("actions/download-artifact"));
  expect(download.with.name).toContain("needs.evaluate.outputs.artifact-name");
});

test("the publisher loads the trusted tool and submits the generated report", () => {
  const workflow = parse(readFileSync(attempt, "utf8"));
  const evaluate = workflow.jobs.evaluate.steps;
  const publish = workflow.jobs.publish.steps;
  expect(evaluate.find(({ id }: { id?: string }) => id === "history").with["fetch-depth"]).toBe(0);
  expect(evaluate.find(({ id }: { id?: string }) => id === "tool").with.repository).toBe("flyingrobots/footprint");
  expect(publish.filter(({ uses }: { uses?: string }) => uses?.startsWith("actions/checkout"))).toHaveLength(1);
  expect(publish.find(({ id }: { id?: string }) => id === "tool").with.repository).toBe("flyingrobots/footprint");
  expect(publish.some(({ uses }: { uses?: string }) => uses?.startsWith("actions/download-artifact"))).toBe(true);
  expect(publish.at(-1).run).toContain('--report "$REPORT_PATH"');
  const identity = publish.find(({ id }: { id?: string }) => id === "identity");
  expect(identity.run).toContain("github-actions[bot]");
  expect(identity.run).toContain('exec "$FOOTPRINT_REAL_GH" "$@"');
  expect(publish.at(-1).run).toContain("comment.other_author");
  expect(publish.at(-1).run).toContain("Superseded evaluation");
  expect(publish.at(-1).run).toContain("github-actions[bot]");
});

test("the publisher blocks a head or base observed to move between checks", () => {
  const workflow = parse(readFileSync(attempt, "utf8"));
  const identity = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "identity");
  const dir = mkdtempSync(join(tmpdir(), "footprint-publisher-"));
  const fake = join(dir, "gh");
  const envFile = join(dir, "env");
  const pathFile = join(dir, "path");
  const observedFile = join(dir, "observed");
  const evaluated = "a".repeat(40);
  const advanced = "b".repeat(40);
  const base = "c".repeat(40);
  const advancedBase = "d".repeat(40);
  writeFileSync(fake, '#!/usr/bin/env bash\nprintf "%s\\t%s\\n" "$FIXTURE_HEAD" "$FIXTURE_BASE"\n');
  chmodSync(fake, 0o755);
  const bootstrap = Bun.spawnSync(["/bin/bash", "-e", "-c", identity.run], {
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, RUNNER_TEMP: dir, GITHUB_ENV: envFile, GITHUB_PATH: pathFile },
  });
  expect(bootstrap.exitCode).toBe(0);
  const shim = join(readFileSync(pathFile, "utf8").trim(), "gh");
  const args = [shim, "pr", "view", "7", "--json", "headRefOid", "--jq", ".headRefOid"];
  const env = {
    ...process.env, FOOTPRINT_REAL_GH: fake, FIXTURE_HEAD: advanced, FIXTURE_BASE: base,
    FOOTPRINT_EXPECTED_HEAD: evaluated, FOOTPRINT_EXPECTED_BASE: base, FOOTPRINT_OBSERVED_SNAPSHOT_PATH: observedFile,
  };
  const moved = Bun.spawnSync(args, { env });
  expect(moved.exitCode).not.toBe(0);
  expect(readFileSync(observedFile, "utf8").trim()).toBe(advanced + "\t" + base);
  const changedBase = Bun.spawnSync(args, { env: { ...env, FIXTURE_HEAD: evaluated, FIXTURE_BASE: advancedBase } });
  expect(changedBase.exitCode).not.toBe(0);
  expect(readFileSync(observedFile, "utf8").trim()).toBe(evaluated + "\t" + advancedBase);
  const stable = Bun.spawnSync(args, { env: { ...env, FIXTURE_HEAD: evaluated } });
  expect(stable.exitCode).toBe(0);
  expect(stable.stdout.toString().trim()).toBe(evaluated);
});

test("a pinned tool without publication ordering only leaves the artifact", () => {
  const workflow = parse(readFileSync(attempt, "utf8"));
  const publish = workflow.jobs.publish.steps.at(-1);
  const workspace = mkdtempSync(join(tmpdir(), "footprint-old-publisher-"));
  const summary = join(workspace, "summary");
  const run = Bun.spawnSync(["/bin/bash", "-e", "-c", publish.run], {
    cwd: workspace,
    env: { PATH: "/usr/bin:/bin", GITHUB_WORKSPACE: workspace, GITHUB_STEP_SUMMARY: summary },
  });
  expect(run.exitCode).toBe(0);
  expect(readFileSync(summary, "utf8")).toContain("The evaluation is available as an artifact.");
});

test("a superseded evaluation appends to the saved comment and keeps its report", () => {
  const workflow = parse(readFileSync(attempt, "utf8"));
  const publish = workflow.jobs.publish.steps.at(-1);
  const root = resolve(import.meta.dir, "..");
  const workspace = mkdtempSync(join(tmpdir(), "footprint-action-superseded-"));
  symlinkSync(root, join(workspace, "footprint-tool"));
  const state = join(workspace, "gh.json");
  const report = join(workspace, "report.md");
  const evaluated = "a".repeat(40);
  const head = "b".repeat(40);
  const base = "c".repeat(40);
  const visible = "# Footprint\n\nThe saved current report.";
  const existing = {
    id: 1001, login: "github-actions[bot]", created_at: "2026-12-02T10:08:06Z",
    body: [MARKER, visible, "", CHANGELOG_OPEN, "", ...CHANGELOG_HEADER,
      "| 2026-12-02T10:08:06Z | bbbbbbb | First report | Current evaluate | |", "", "</details>"].join("\n"),
  };
  writeFileSync(state, JSON.stringify({ login: existing.login, pr: 7, head, base, comments: [existing], calls: [] }));
  writeFileSync(report, "# Footprint\n\nThe superseded report artifact.");
  const run = () => Bun.spawnSync(["/bin/bash", "-eo", "pipefail", "-c", publish.run], {
    cwd: workspace,
    env: {
      ...process.env, PATH: join(root, "test/fixtures/fake-gh") + ":" + process.env.PATH,
      XDG_STATE_HOME: workspace, FAKE_GH_STATE: state, GITHUB_WORKSPACE: workspace,
      GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "2",
      GITHUB_STEP_SUMMARY: join(workspace, "summary"), GITHUB_OUTPUT: join(workspace, "output"), RUNNER_TEMP: workspace,
      REPORT_PATH: report, EVENT_ACTION: "synchronize", PR_NUMBER: "7", HEAD_SHA: evaluated, BASE_SHA: base, PHASE: "0",
    },
  });
  const completed = run();
  expect(completed.exitCode, completed.stderr.toString()).toBe(0);
  const result = JSON.parse(readFileSync(state, "utf8"));
  expect(result.comments).toHaveLength(1);
  expect(result.comments[0].id).toBe(existing.id);
  const body: string = result.comments[0].body;
  expect(body).toContain(visible);
  expect(body).not.toContain("The superseded report artifact.");
  expect(body).toContain("First report | Current evaluate");
  expect(body).toContain("Superseded evaluation | New commits pushed | Evaluated " + evaluated);
  expect(body).toContain("https://github.com/o/r/actions/runs/2");

  writeFileSync(state, JSON.stringify({ login: existing.login, pr: 7, head, base, comments: [], calls: [] }));
  const first = run();
  expect(first.exitCode, first.stderr.toString()).toBe(0);
  const initial = JSON.parse(readFileSync(state, "utf8")).comments;
  expect(initial).toHaveLength(1);
  expect(initial[0].body).toContain("Evaluated head " + evaluated + " against base " + base + ". GitHub reported head " + head);
  expect(initial[0].body).toContain("Superseded evaluation | New commits pushed | Evaluated " + evaluated);

  const legacy = existing.body.slice(MARKER.length + 1);
  const padded = "  " + MARKER + "  " + existing.body.slice(MARKER.length);
  for (const current of [legacy, padded]) {
    writeFileSync(state, JSON.stringify({
      login: existing.login, pr: 7, head, base, comments: [{ ...existing, body: current }], calls: [],
    }));
    const updated = run();
    expect(updated.exitCode, updated.stderr.toString()).toBe(0);
    const saved = JSON.parse(readFileSync(state, "utf8")).comments;
    expect(saved).toHaveLength(1);
    expect(saved[0].id).toBe(existing.id);
    expect(saved[0].body).toContain(visible);
    expect(saved[0].body).toContain("Superseded evaluation");
  }
});
