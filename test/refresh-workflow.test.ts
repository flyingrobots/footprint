import { expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { parse } from "yaml";
import { compose } from "../src/footprint.ts";
import { compositionSections } from "../src/render.ts";
import { readEvaluation } from "../src/report-freshness.ts";

setDefaultTimeout(0);

const workflows = join(import.meta.dir, "../.github/workflows");
const read = (name: string) => parse(readFileSync(join(workflows, name), "utf8"));

test("one serialized workflow performs a bounded refresh using the observed head", () => {
  const workflow = read("footprint-publish.yml");
  expect(workflow.concurrency.group).toContain("github.event.pull_request.number");
  expect(workflow.concurrency["cancel-in-progress"]).toBe(false);
  expect(workflow.concurrency.queue).toBe("max");
  expect(Object.keys(workflow.jobs)).toEqual(["initial", "refresh"]);
  expect(workflow.jobs.initial.with.phase).toBe(0);
  expect(workflow.on.workflow_call.inputs["retired-workflow"].required).toBe(false);
  expect(workflow.jobs.initial.with["retired-workflow"]).toContain("inputs.retired-workflow");
  const refresh = workflow.jobs.refresh;
  expect(refresh.needs).toBe("initial");
  expect(refresh.if).toContain("needs.initial.outputs.observed-head");
  expect(refresh.with.phase).toBe(1);
  expect(refresh.with["retired-workflow"]).toContain("inputs.retired-workflow");
  expect(refresh.with.head).toContain("needs.initial.outputs.observed-head");
  expect(refresh.with.base).toContain("needs.initial.outputs.observed-base");

  const attempt = read("footprint-attempt.yml");
  expect(attempt.on.workflow_call.outputs["observed-head"].value).toContain("jobs.publish.outputs.observed-head");
  expect(attempt.jobs.evaluate.permissions).toEqual({ contents: "read", "pull-requests": "read" });
  expect(attempt.jobs.publish.permissions).toEqual({ contents: "read", "pull-requests": "write" });
  expect(attempt.jobs.publish.if).toContain("github.event.pull_request.head.repo.full_name == github.repository");
  expect(attempt.jobs.publish.outputs["observed-head"]).toContain("steps.publish.outputs.observed-head");
});

test("managed evaluation cleans its preamble and retains identity in the stored comment", () => {
  const workflow = read("footprint-attempt.yml");
  const evaluate = workflow.jobs.evaluate.steps.find(({ name }: { name?: string }) => name === "Evaluate the pinned pull request");
  const publish = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "publish");
  const root = resolve(import.meta.dir, "..");
  const workspace = mkdtempSync(join(tmpdir(), "footprint-managed-preamble-"));
  try {
    const head = Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root }).stdout.toString().trim();
    expect(head).toMatch(/^[a-f0-9]{40}$/);
    const evaluatedAt = "2026-12-02T08:07:06.123Z";
    const changes = [{ path: "src/example.ts", added: 1, removed: 0, binary: false }];
    const review = { files: [], breakingChanges: ["removed exported function"] };
    const opening = compositionSections(
      compose(changes), changes, "base..head", review,
      undefined, undefined, undefined, undefined, undefined, undefined, { head, evaluatedAt },
    ).opening;
    const rawReport = join(workspace, "rendered.md");
    const artifact = join(workspace, "footprint-report.md");
    const state = join(workspace, "state.json");
    const tools = join(workspace, "evaluate-bin");
    mkdirSync(tools);
    symlinkSync(root, join(workspace, "footprint-tool"));
    writeFileSync(rawReport, "\n".repeat(8) + opening + "\n");
    writeFileSync(state, JSON.stringify({ login: "github-actions[bot]", pr: 7, head, base: head, comments: [], calls: [] }));

    // The renderer supplies eight blank separators. The actual workflow decides what reaches the artifact.
    const bun = join(tools, "bun");
    writeFileSync(bun, '#!/bin/sh\nexec cat "$EVALUATE_RENDERED_FIXTURE"\n');
    chmodSync(bun, 0o755);
    if (process.platform === "darwin") {
      // The hosted job uses GNU sed; BSD sed requires an explicit empty backup suffix.
      const sed = join(tools, "sed");
      writeFileSync(sed, "#!/bin/sh\ntest \"$1\" = -i || exit 1\nshift\nexec /usr/bin/sed -i '' \"$@\"\n");
      chmodSync(sed, 0o755);
    }

    const env = {
      ...process.env, EVALUATE_RENDERED_FIXTURE: rawReport,
      BASE_SHA: head, HEAD_SHA: head, PHASE: "0", RUNNER_TEMP: workspace, GITHUB_WORKSPACE: workspace,
      GITHUB_WORKFLOW_REF: "o/r/.github/workflows/footprint-publish.yml@refs/heads/main",
      GITHUB_RUN_NUMBER: "10", GITHUB_RUN_ATTEMPT: "1", GITHUB_OUTPUT: join(workspace, "output"),
      GITHUB_STEP_SUMMARY: join(workspace, "summary"), GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "2", REPORT_PATH: artifact, EVENT_ACTION: "synchronize",
      PR_NUMBER: "7", XDG_STATE_HOME: workspace, FAKE_GH_STATE: state,
      FOOTPRINT_REAL_GH: join(root, "test/fixtures/fake-gh/gh"),
    };
    const evaluation = Bun.spawnSync(
      ["/bin/bash", "-e", "-c", evaluate.run],
      { cwd: root, env: { ...env, PATH: [tools, process.env.PATH].join(":") } },
    );
    expect(evaluation.exitCode, evaluation.stderr.toString()).toBe(0);
    const saved = readFileSync(artifact, "utf8");
    expect(saved).toStartWith("# Footprint\n");
    expect(readEvaluation(saved)).toEqual({ head, evaluatedAt });

    const published = Bun.spawnSync(
      ["/bin/bash", "-e", "-c", publish.run],
      { cwd: workspace, env: { ...env, PATH: [join(root, "test/fixtures/fake-gh"), process.env.PATH].join(":") } },
    );
    expect(published.exitCode, published.stderr.toString()).toBe(0);
    const stored = JSON.parse(readFileSync(state, "utf8")).comments as { body: string }[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.body).toStartWith("<!-- footprint:report -->\n# Footprint\n");
    expect(readEvaluation(stored[0]?.body ?? "")).toEqual({ head, evaluatedAt });
  } finally {
    rmSync(workspace, { recursive: true, force: true });
  }
});

test("the publish step shows movement, then the refresh replaces its notice in place", () => {
  const workflow = read("footprint-attempt.yml");
  const publish = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "publish");
  const root = resolve(import.meta.dir, "..");
  const workspace = mkdtempSync(join(tmpdir(), "footprint-managed-publish-"));
  symlinkSync(root, join(workspace, "footprint-tool"));
  const state = join(workspace, "gh.json");
  const report = join(workspace, "report.md");
  const output = join(workspace, "output");
  const summary = join(workspace, "summary");
  const prior = "a".repeat(40);
  const head = "b".repeat(40);
  const base = "c".repeat(40);
  const issuer = "d".repeat(64);
  const intermediate = "e".repeat(40);
  writeFileSync(state, JSON.stringify({ login: "github-actions[bot]", pr: 7, head, base, headReads: [intermediate], comments: [], calls: [] }));
  const writeReport = (revision: string, phase: number, runNumber = 10) => writeFileSync(report,
    "# Footprint\n\n## Status and facts\n\nEvaluation evidence.\n\nEvaluated head `" + revision +
    "` · `2026-12-02T08:08:06.12" + phase + "Z`\n\n<!-- footprint:publication/1: " + issuer + " " + runNumber + " 1 " + phase + " -->\n");
  const run = (revision: string, phase: string, pinnedBase = base, shimPath?: string) => Bun.spawnSync(["/bin/bash", "-e", "-c", publish.run], {
    cwd: workspace,
    env: {
      ...process.env,
      PATH: [shimPath, join(root, "test/fixtures/fake-gh"), process.env.PATH].filter(Boolean).join(":"),
      FOOTPRINT_REAL_GH: join(root, "test/fixtures/fake-gh/gh"),
      XDG_STATE_HOME: workspace, FAKE_GH_STATE: state, GITHUB_WORKSPACE: workspace,
      GITHUB_OUTPUT: output, GITHUB_STEP_SUMMARY: summary, RUNNER_TEMP: workspace,
      GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "2",
      REPORT_PATH: report, EVENT_ACTION: "synchronize", PR_NUMBER: "7", HEAD_SHA: revision, BASE_SHA: pinnedBase, PHASE: phase,
    },
  });
  const comments = () => JSON.parse(readFileSync(state, "utf8")).comments as { id: number; body: string }[];

  writeReport(prior, 0);
  const first = run(prior, "0");
  expect(first.exitCode, first.stderr.toString()).toBe(0);
  expect(readFileSync(output, "utf8")).toBe("observed-head=" + head + "\nobserved-base=" + base + "\n");
  expect(comments()).toHaveLength(1);
  const stale = comments()[0];
  expect(stale?.body).toContain("PR head moved since evaluation");
  expect(stale?.body).toContain(prior);
  expect(stale?.body).toContain(head);
  expect(stale?.body).not.toContain(intermediate);

  writeReport(head, 1);
  const retry = run(head, "1");
  expect(retry.exitCode, retry.stderr.toString()).toBe(0);
  expect(comments()).toHaveLength(1);
  expect(comments()[0]?.id).toBe(stale?.id);
  expect(comments()[0]?.body).toContain("Refresh after observed head or base change");
  expect(comments()[0]?.body).not.toContain("PR head moved since evaluation");

  writeReport(prior, 0);
  const delayed = run(prior, "0");
  expect(delayed.exitCode, delayed.stderr.toString()).toBe(0);
  expect(comments()).toHaveLength(1);
  expect(comments()[0]?.id).toBe(stale?.id);
  expect(comments()[0]?.body).toContain("Evaluated head `" + head + "`");
  expect(comments()[0]?.body).toContain("Superseded evaluation");
  expect(comments()[0]?.body).not.toContain("PR head moved since evaluation");

  const originalBase = "f".repeat(40);
  writeFileSync(output, "");
  writeReport(head, 0, 11);
  const queued = run(head, "0", originalBase);
  expect(queued.exitCode, queued.stderr.toString()).toBe(0);
  expect(comments()[0]?.body).toContain("10 1 1 -->");
  expect(comments()[0]?.body).not.toContain("11 1 0 -->");
  expect(readFileSync(output, "utf8")).toBe("observed-head=" + head + "\nobserved-base=" + base + "\n");

  const identity = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "identity");
  const shim = Bun.spawnSync(["/bin/bash", "-e", "-c", identity.run], {
    env: {
      ...process.env, PATH: join(root, "test/fixtures/fake-gh") + ":" + process.env.PATH,
      RUNNER_TEMP: workspace, GITHUB_PATH: join(workspace, "path"), GITHUB_ENV: join(workspace, "env"),
    },
  });
  expect(shim.exitCode, shim.stderr.toString()).toBe(0);
  const shimPath = readFileSync(join(workspace, "path"), "utf8").trim();
  writeFileSync(state, JSON.stringify({
    login: "github-actions[bot]", pr: 7, head, base, baseReads: [originalBase], comments: [], calls: [],
  }));
  writeFileSync(output, "");
  writeReport(prior, 1, 12);
  const changedDuringNotice = run(prior, "1", originalBase, shimPath);
  expect(changedDuringNotice.exitCode, changedDuringNotice.stderr.toString()).toBe(0);
  expect(comments()[0]?.body).toContain("Superseded evaluation");
  expect(comments()[0]?.body).not.toContain("12 1 1 -->");

  const preview = {
    id: 1001, login: "github-actions[bot]", created_at: "2026-12-02T10:08:06Z",
    body: "<!-- footprint:report -->\n# Footprint\n\nPreview without evaluation identity.\n\n" +
      "<!-- footprint:publication/1: 8112b6ccbba657ad5e559f55d913e5451de55401078dcbd5877f64d0a3e0bfb8 3 1 0 -->",
  };
  writeFileSync(state, JSON.stringify({
    login: preview.login, pr: 7, head, base, comments: [preview], calls: [],
  }));
  writeFileSync(output, "");
  writeReport(prior, 0, 13);
  const stalePreview = run(prior, "0", originalBase);
  expect(stalePreview.exitCode, stalePreview.stderr.toString()).toBe(0);
  expect(comments()[0]?.body).toBe(preview.body);
  expect(readFileSync(output, "utf8")).toBe("observed-head=" + head + "\nobserved-base=" + base + "\n");
});

test("a consumer can hand off a managed comment to a replacement workflow", () => {
  const workflow = read("footprint-attempt.yml");
  const publish = workflow.jobs.publish.steps.find(({ id }: { id?: string }) => id === "publish");
  expect(publish.env.RETIRED_WORKFLOW).toBe("${{ inputs.retired-workflow }}");
  const root = resolve(import.meta.dir, "..");
  const workspace = mkdtempSync(join(tmpdir(), "footprint-consumer-handoff-"));
  symlinkSync(root, join(workspace, "footprint-tool"));
  const state = join(workspace, "gh.json");
  const report = join(workspace, "report.md");
  const repository = "consumer/application";
  const original = ".github/workflows/review-old.yml";
  const replacement = ".github/workflows/review-new.yml";
  const unrelated = ".github/workflows/unrelated.yml";
  const head = "a".repeat(40);
  const base = "b".repeat(40);
  const issuer = (path: string) => Bun.CryptoHasher.hash("sha256", repository + "/" + path, "hex");
  writeFileSync(state, JSON.stringify({ login: "github-actions[bot]", pr: 7, head, base, comments: [], calls: [] }));

  function run(path: string, retired: string, number: number) {
    writeFileSync(report, [
      "# Footprint",
      "",
      "Evaluated head `" + head + "` · `2026-12-03T05:06:07.123Z`",
      "",
      "Evidence from " + path,
      "",
      "<!-- footprint:publication/1: " + issuer(path) + " " + number + " 1 0 -->",
    ].join("\n"));
    return Bun.spawnSync(["/bin/bash", "-e", "-c", publish.run], {
      cwd: workspace,
      env: {
        ...process.env, PATH: join(root, "test/fixtures/fake-gh") + ":" + process.env.PATH,
        XDG_STATE_HOME: workspace, FAKE_GH_STATE: state, GITHUB_WORKSPACE: workspace,
        GITHUB_OUTPUT: join(workspace, "output"), GITHUB_STEP_SUMMARY: join(workspace, "summary"),
        RUNNER_TEMP: workspace, GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: repository,
        GITHUB_WORKFLOW_REF: repository + "/" + path + "@refs/pull/7/merge", GITHUB_RUN_ID: String(number),
        REPORT_PATH: report, EVENT_ACTION: "synchronize", PR_NUMBER: "7",
        HEAD_SHA: head, BASE_SHA: base, PHASE: "0", RETIRED_WORKFLOW: retired,
      },
    });
  }
  const comments = () => JSON.parse(readFileSync(state, "utf8")).comments as { id: number; body: string }[];

  const first = run(original, "", 20);
  expect(first.exitCode, first.stderr.toString()).toBe(0);
  const initial = comments();
  expect(initial).toHaveLength(1);
  expect(initial[0]?.body).toContain(issuer(original));

  const wrongPredecessor = run(replacement, unrelated, 1);
  expect(wrongPredecessor.exitCode).not.toBe(0);
  expect(wrongPredecessor.stderr.toString()).toContain("comment.publication_unconfirmed");
  expect(comments()).toEqual(initial);

  const adopt = run(replacement, original, 1);
  expect(adopt.exitCode, adopt.stderr.toString()).toBe(0);
  const adopted = comments();
  expect(adopted).toHaveLength(1);
  expect(adopted[0]?.id).toBe(initial[0]?.id);
  expect(adopted[0]?.body).toContain(issuer(replacement));

  const old = run(original, "", 21);
  expect(old.exitCode).not.toBe(0);
  expect(old.stderr.toString()).toContain("comment.publication_unconfirmed");
  expect(comments()).toEqual(adopted);
});
