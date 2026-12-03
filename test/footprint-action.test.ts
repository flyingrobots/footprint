import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "yaml";

setDefaultTimeout(0);

const file = join(import.meta.dir, "../.github/workflows/footprint.yml");

test("PR updates use a read-only report job and a serialized publisher", () => {
  expect(existsSync(file)).toBe(true);
  const workflow = parse(readFileSync(file, "utf8"));
  expect(workflow.on.pull_request.types).toEqual(["opened", "synchronize", "reopened"]);
  expect(workflow.on.workflow_call.inputs["tool-ref"].required).toBe(true);
  expect(workflow.concurrency.group).toContain("github.event.pull_request.number");
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  expect(workflow.concurrency.queue).toBe("max");
  expect(workflow.jobs.evaluate.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  expect(workflow.jobs.publish.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  expect(workflow.jobs.publish.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(workflow.jobs.publish.needs).toBe("evaluate");
  expect(workflow.jobs.evaluate.outputs["artifact-name"]).toContain("steps.artifact.outputs.name");
  const download = workflow.jobs.publish.steps.find(({ uses }: { uses?: string }) =>
    uses?.startsWith("actions/download-artifact"));
  expect(download.with.name).toContain("needs.evaluate.outputs.artifact-name");
});

test("the publisher loads the trusted tool and submits the generated report", () => {
  const workflow = parse(readFileSync(file, "utf8"));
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

test("the publisher blocks a head observed to move between checks", () => {
  const workflow = parse(readFileSync(file, "utf8"));
  const identity = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "identity");
  const dir = mkdtempSync(join(tmpdir(), "footprint-publisher-"));
  const fake = join(dir, "gh");
  const envFile = join(dir, "env");
  const pathFile = join(dir, "path");
  const observedFile = join(dir, "observed");
  const evaluated = "a".repeat(40);
  const advanced = "b".repeat(40);
  writeFileSync(fake, '#!/usr/bin/env bash\nprintf "%s\\n" "$FIXTURE_HEAD"\n');
  chmodSync(fake, 0o755);
  const bootstrap = Bun.spawnSync(["/bin/bash", "-e", "-c", identity.run], {
    env: { ...process.env, PATH: dir + ":" + process.env.PATH, RUNNER_TEMP: dir, GITHUB_ENV: envFile, GITHUB_PATH: pathFile },
  });
  expect(bootstrap.exitCode).toBe(0);
  const shim = join(readFileSync(pathFile, "utf8").trim(), "gh");
  const args = [shim, "pr", "view", "7", "--json", "headRefOid", "--jq", ".headRefOid"];
  const env = {
    ...process.env, FOOTPRINT_REAL_GH: fake, FIXTURE_HEAD: advanced,
    FOOTPRINT_EXPECTED_HEAD: evaluated, FOOTPRINT_OBSERVED_HEAD_PATH: observedFile,
  };
  const moved = Bun.spawnSync(args, { env });
  expect(moved.exitCode).not.toBe(0);
  expect(readFileSync(observedFile, "utf8").trim()).toBe(advanced);
  const stable = Bun.spawnSync(args, { env: { ...env, FIXTURE_HEAD: evaluated } });
  expect(stable.exitCode).toBe(0);
  expect(stable.stdout.toString().trim()).toBe(evaluated);
});
