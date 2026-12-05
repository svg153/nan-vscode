import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("coverage gate accepts the baseline and rejects a lower report", () => {
  const projectRoot = resolve(__dirname, "..", "..");
  const gateScript = join(projectRoot, "scripts", "check-coverage.cjs");
  const passingSummary = join(tmpdir(), `coverage-summary-${randomUUID()}.json`);
  const failingSummary = join(tmpdir(), `coverage-summary-${randomUUID()}.json`);

  writeFileSync(passingSummary, JSON.stringify({ total: { lines: { total: 10_000, covered: 8_000 } } }));
  writeFileSync(failingSummary, JSON.stringify({ total: { lines: { total: 10_000, covered: 7_999 } } }));

  try {
    const passing = spawnSync(process.execPath, [gateScript, passingSummary], { encoding: "utf8" });
    assert.equal(passing.status, 0, passing.stderr);
    assert.match(passing.stdout, /80\.0000% \(minimum 80\.00%\)/);

    const failing = spawnSync(process.execPath, [gateScript, failingSummary], { encoding: "utf8" });
    assert.equal(failing.status, 1, failing.stderr);
    assert.match(failing.stderr, /measured 79\.9900%, required 80\.00%/);
  } finally {
    unlinkSync(passingSummary);
    unlinkSync(failingSummary);
  }
});
