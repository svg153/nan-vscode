import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join, resolve } from "node:path";
import test from "node:test";

const script = join(resolve(__dirname, "..", ".."), "scripts", "factory-metrics.cjs");

/* eslint-disable @typescript-eslint/no-var-requires */
const metricsModule = require(script) as {
  buildMetrics: (state: unknown, pullRequests: Map<number, unknown>, failedPrs?: Set<number>) => {
    repo: string;
    round: number;
    rows: unknown[];
    unknownPrs: number[];
    ghDegraded: boolean;
    failedPrs: number[];
  };
  renderTable: (metrics: unknown) => string;
  formatLatency: (minutes: number | null) => string;
  mergeLatencyMinutes: (pr: unknown) => number | null;
  prNumberFromTask: (task: unknown) => number | null;
  usage: () => string;
};

const STATE = {
  repo: "svg153/nan-vscode",
  round: 2,
  tasks: [
    {
      id: "r1-implement-01",
      round: 1,
      issue: { number: 101 },
      meta: { pr: { number: 201 } },
    },
    {
      id: "r1-implement-02",
      round: 1,
      issue: { number: 102 },
      meta: { pr: { number: 202 } },
    },
    {
      id: "r2-plan-03",
      round: 2,
      meta: { pr: { url: "https://github.com/svg153/nan-vscode/pull/203" } },
    },
    { id: "r2-grill-04", round: 2 },
  ],
};

const PRS = new Map([
  [
    201,
    {
      state: "MERGED",
      createdAt: "2026-12-05T10:00:00Z",
      mergedAt: "2026-12-05T11:00:00Z",
      files: [{ path: "src/a.ts" }, { path: "test/a.test.ts" }],
    },
  ],
  [202, { state: "OPEN", createdAt: "2026-12-05T10:00:00Z", mergedAt: null, files: [] }],
  [
    203,
    {
      state: "MERGED",
      createdAt: "2026-12-05T10:00:00Z",
      mergedAt: "2026-12-05T10:30:00Z",
      files: [{ path: "test/b.spec.mjs" }],
    },
  ],
]);

test("help output exits 0 and mentions the main options", () => {
  const result = spawnSync(process.execPath, [script, "--help"], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--state/);
  assert.match(result.stdout, /--offline/);
});

test("buildMetrics aggregates issues, PR states, latency and test files per round", () => {
  const metrics = metricsModule.buildMetrics(STATE, PRS);
  assert.equal(metrics.repo, "svg153/nan-vscode");
  assert.equal(metrics.round, 2);
  assert.equal(metrics.rows.length, 2);
  const [round1, round2] = metrics.rows as Array<Record<string, unknown>>;
  assert.deepEqual(
    { issues: round1.issues, prs: round1.prs, open: round1.open, merged: round1.merged, testFiles: round1.testFiles },
    { issues: 2, prs: 2, open: 1, merged: 1, testFiles: 1 },
  );
  assert.equal(round1.avgLatency, 60);
  assert.deepEqual(
    { issues: round2.issues, prs: round2.prs, open: round2.open, merged: round2.merged, testFiles: round2.testFiles },
    { issues: 0, prs: 1, open: 0, merged: 1, testFiles: 1 },
  );
});

test("unknown PRs are counted and listed without breaking the table", () => {
  const metrics = metricsModule.buildMetrics(STATE, new Map());
  const rows = metrics.rows as Array<Record<string, unknown>>;
  assert.equal(rows[0].prs, 2);
  assert.equal(rows[0].open, 0);
  assert.equal(rows[0].avgLatency, null);
  assert.equal(rows[0].unknownPrs, 2);
  assert.deepEqual(rows[0].unknownPrList, [201, 202]);
  assert.deepEqual(metrics.unknownPrs, [201, 202, 203]);
  assert.equal(metrics.ghDegraded, false);
});

test("failed gh calls mark the source as degraded without breaking metrics", () => {
  const metrics = metricsModule.buildMetrics(STATE, PRS, new Set([203]));
  assert.equal(metrics.ghDegraded, true);
  assert.deepEqual(metrics.failedPrs, [203]);
  const table = metricsModule.renderTable(metrics);
  assert.match(table, /gh source degraded/);
  assert.match(table, /#203/);
  // Known PRs still contribute their metrics.
  const rows = metrics.rows as Array<Record<string, unknown>>;
  assert.equal(rows[0].merged, 1);
});

test("renderTable emits a markdown table with header, rows and totals", () => {
  const metrics = metricsModule.buildMetrics(STATE, PRS);
  const table = metricsModule.renderTable(metrics);
  assert.match(table, /# Factory metrics — round 2 \(svg153\/nan-vscode\)/);
  assert.match(table, /\| Round \| Issues \| PRs \| Open \| Merged \| Avg merge latency \| Test files changed \| Unknown PRs \|/);
  assert.match(table, /\| 1 \| 2 \| 2 \| 1 \| 1 \| 60 min \| 1 \| 0 \|/);
  assert.match(table, /\| \*\*Total\*\* \| \*\*2\*\* \| \*\*3\*\* \| \*\*1\*\* \| \*\*2\*\* \| — \| \*\*2\*\* \| \*\*0\*\* \|/);
  assert.doesNotMatch(table, /Unknown PRs: #/);
  assert.doesNotMatch(table, /gh source degraded/);
});

test("formatLatency and mergeLatencyMinutes handle edge cases", () => {
  assert.equal(metricsModule.formatLatency(null), "n/a");
  assert.equal(metricsModule.formatLatency(45), "45 min");
  assert.equal(metricsModule.formatLatency(150), "2.5 h");
  assert.equal(metricsModule.mergeLatencyMinutes({ createdAt: "bad", mergedAt: "2026-12-05T10:00:00Z" }), null);
  assert.equal(metricsModule.mergeLatencyMinutes({}), null);
  assert.equal(metricsModule.prNumberFromTask({ meta: { pr: { url: "https://github.com/o/r/pull/7" } } }), 7);
  assert.equal(metricsModule.prNumberFromTask({}), null);
});