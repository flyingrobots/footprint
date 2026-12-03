import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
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
  expect(workflow.jobs.evaluate.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  expect(workflow.jobs.publish.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  expect(workflow.jobs.publish.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(workflow.jobs.publish.needs).toBe("evaluate");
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
});
