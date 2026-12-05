import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("coverage gate accepts the baseline and rejects a lower report", () => {
  const projectRoot = resolve(__dirname, "..", "..");
  const gateScript = join(projectRoot, "scripts", "check-coverage.cjs");
  const passingSummary = join(tmpdir(), `coverage-summary-${randomUUID()}.json`);
  const failingSummary = join(tmpdir(), `coverage-summary-${randomUUID()}.json`);

  // Derive the ratchet from the gate script so future bumps do not break this test.
  const gateSource = readFileSync(gateScript, "utf8");
  const minimumMatch = gateSource.match(/const minimumLineCoverage = (\d+(?:\.\d+)?);/);
  assert.ok(minimumMatch, "check-coverage.cjs must declare a numeric minimumLineCoverage");
  const minimum = Number(minimumMatch[1]);

  // 10,000 lines: covered == minimum% passes, one line below fails.
  const passingCovered = Math.round(minimum * 100);
  const failingCovered = passingCovered - 1;
  const failingMeasured = ((failingCovered / 10_000) * 100).toFixed(4);
  writeFileSync(passingSummary, JSON.stringify({ total: { lines: { total: 10_000, covered: passingCovered } } }));
  writeFileSync(failingSummary, JSON.stringify({ total: { lines: { total: 10_000, covered: failingCovered } } }));

  try {
    const passing = spawnSync(process.execPath, [gateScript, passingSummary], { encoding: "utf8" });
    assert.equal(passing.status, 0, passing.stderr);
    assert.match(passing.stdout, new RegExp(`${minimum.toFixed(4)}% \\(minimum ${minimum.toFixed(2)}%\\)`));

    const failing = spawnSync(process.execPath, [gateScript, failingSummary], { encoding: "utf8" });
    assert.equal(failing.status, 1, failing.stderr);
    assert.match(failing.stderr, new RegExp(`measured ${failingMeasured}%, required ${minimum.toFixed(2)}%`));
  } finally {
    unlinkSync(passingSummary);
    unlinkSync(failingSummary);
  }
});
