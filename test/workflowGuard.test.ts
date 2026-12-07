import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

interface WorkflowGuard {
  verifyWorkflowText(name: string, text: string): string[];
}

const projectRoot = resolve(__dirname, "..", "..");
const guardScript = join(projectRoot, "scripts", "verify-workflows.cjs");
const guard = createRequire(__filename)(guardScript) as WorkflowGuard;

const PINNED_ACTION = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1";

test("workflow guard accepts pinned actions with a top-level permissions block", () => {
  const problems = guard.verifyWorkflowText(
    "ci.yml",
    [
      "on: push",
      "permissions:",
      "  contents: read",
      "jobs:",
      "  test:",
      "    runs-on: ubuntu-latest",
      "    steps:",
      `      - uses: ${PINNED_ACTION}`,
      "      - uses: ./.github/actions/local",
      "      - uses: docker://alpine:3.20",
      "",
    ].join("\n"),
  );

  assert.deepEqual(problems, []);
});

test("workflow guard rejects tag and branch action references", () => {
  const problems = guard.verifyWorkflowText(
    "ci.yml",
    ["permissions: {}", "jobs:", "  test:", "    steps:", "      - uses: actions/checkout@v4", ""].join("\n"),
  );

  assert.equal(problems.length, 1);
  assert.match(problems[0], /actions\/checkout@v4" is not pinned to a full 40-char commit SHA/);
});

test("workflow guard finds flow-style, spaced and quoted uses (#499)", () => {
  const problems = guard.verifyWorkflowText(
    "ci.yml",
    [
      "permissions: {}",
      "jobs:",
      "  reuse:",
      "    uses: actions/checkout@v4",
      "  flow:",
      "    steps: [{uses: actions/setup-node@v7}]",
      "  spaced:",
      "    steps:",
      "      - uses : actions/cache@v4",
      "      - uses: 'actions/upload-artifact@v7'",
      "",
    ].join("\n"),
  );

  assert.equal(problems.length, 4);
  for (const expected of [
    "actions/checkout@v4",
    "actions/setup-node@v7",
    "actions/cache@v4",
    "actions/upload-artifact@v7",
  ]) {
    assert.ok(
      problems.some((problem) => problem.includes(`uses "${expected}" is not pinned`)),
      `missing problem for ${expected}: ${problems.join("; ")}`,
    );
  }
});

test("workflow guard ignores commented uses and accepts local, docker and pinned refs", () => {
  const problems = guard.verifyWorkflowText(
    "ci.yml",
    [
      "permissions: {}",
      "jobs:",
      "  test:",
      "    steps:",
      "      # - uses: actions/checkout@v4",
      "      - uses: ./.github/actions/local",
      "      - uses: docker://alpine:3.20",
      `      - uses: ${PINNED_ACTION}`,
      "",
    ].join("\n"),
  );

  assert.deepEqual(problems, []);
});

test("workflow guard catches quoted \`uses\` keys (#513)", () => {
  const unpinned = guard.verifyWorkflowText(
    "ci.yml",
    ["permissions: {}", "jobs:", "  flow:", '    steps: [{"uses": actions/checkout@v4}]', ""].join("\n"),
  );
  assert.equal(unpinned.length, 1);
  assert.match(unpinned[0], /actions\/checkout@v4" is not pinned/);

  const pinned = guard.verifyWorkflowText(
    "ci.yml",
    ["permissions: {}", "jobs:", "  flow:", `    steps: [{"uses": ${PINNED_ACTION}}]`, ""].join("\n"),
  );
  assert.deepEqual(pinned, []);
});

test("workflow guard rejects a workflow without a top-level permissions block", () => {
  const problems = guard.verifyWorkflowText(
    "release.yml",
    ["jobs:", "  release:", "    permissions:", "      contents: read", ""].join("\n"),
  );

  assert.equal(problems.length, 1);
  assert.match(problems[0], /no top-level permissions: block/);
});

test("workflow guard rejects write-all", () => {
  const problems = guard.verifyWorkflowText("ci.yml", ["permissions: write-all", "jobs: {}", ""].join("\n"));

  assert.equal(problems.length, 1);
  assert.match(problems[0], /write-all grants every scope/);
});

test("security workflows may only write security-events and id-token", () => {
  const writeContents = guard.verifyWorkflowText(
    "dependency-review.yml",
    ["permissions:", "  contents: write", ""].join("\n"),
  );
  assert.equal(writeContents.length, 1);
  assert.match(writeContents[0], /security workflow grants "contents: write"/);

  const allowed = guard.verifyWorkflowText(
    "scorecard.yml",
    ["permissions:", "  contents: read", "  security-events: write", "  id-token: write", ""].join("\n"),
  );
  assert.deepEqual(allowed, []);
});

test("workflow guard CLI passes the repo workflows and fails a fixture with an unpinned action", () => {
  const repoRun = spawnSync(process.execPath, [guardScript], { encoding: "utf8" });
  assert.equal(repoRun.status, 0, repoRun.stderr);
  assert.match(repoRun.stdout, /Workflow guard passed/);

  const fixtureDir = mkdtempSync(join(tmpdir(), "workflow-guard-"));
  writeFileSync(
    join(fixtureDir, "ci.yml"),
    ["permissions: {}", "jobs:", "  test:", "    steps:", "      - uses: actions/setup-node@v7", ""].join("\n"),
  );
  try {
    const fixtureRun = spawnSync(process.execPath, [guardScript, fixtureDir], { encoding: "utf8" });
    assert.equal(fixtureRun.status, 1, fixtureRun.stdout);
    assert.match(fixtureRun.stderr, /actions\/setup-node@v7" is not pinned/);
  } finally {
    rmSync(fixtureDir, { recursive: true, force: true });
  }
});
