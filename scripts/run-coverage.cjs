"use strict";

const { spawnSync } = require("node:child_process");
const { resolve } = require("node:path");

const root = resolve(__dirname, "..");

// Run tests with c8, capturing coverage data but not failing on test exit
// c8 --retry-avx2 handles some CPU issues; we use --reporter=none to skip auto-report
const c8Cmd = process.platform === "win32" ? "npx.cmd" : "npx";
const c8Result = spawnSync(
  c8Cmd,
  ["c8", "--reporter=lcov", "--reporter=none", "--report-dir", "coverage",
   "node", "--test", "out/test/*.test.js"],
  {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, NODE_OPTIONS: "--no-warnings" },
    // .cmd shims cannot be spawned directly on Windows/Node >= 22 (EINVAL).
    shell: process.platform === "win32",
  },
);

// Always generate coverage summary and run gate, regardless of test result
const summaryResult = spawnSync(
  process.execPath,
  [resolve(__dirname, "generate-coverage-summary.cjs")],
  { cwd: root, stdio: "inherit" },
);

if (summaryResult.status !== 0) {
  process.exit(summaryResult.status || 1);
}

const gateResult = spawnSync(
  process.execPath,
  [resolve(__dirname, "check-coverage.cjs")],
  { cwd: root, stdio: "inherit" },
);

// A failed spawn reports status null, and `process.exit(null)` exits 0, so a
// broken npx/c8 launch used to pass the coverage gate without running a single
// test (#625).
const testStatus = Number.isInteger(c8Result.status) ? c8Result.status : 1;
if (c8Result.error) {
  console.error(`Coverage run could not start: ${c8Result.error.code ?? "unknown"}.`);
}
if (testStatus !== 0) {
  process.exit(testStatus);
}
process.exit(Number.isInteger(gateResult.status) ? gateResult.status : 1);