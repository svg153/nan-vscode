import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

const projectRoot = resolve(__dirname, "..", "..");
const auditScript = join(projectRoot, "scripts", "dependency-audit.cjs");

function auditFixture(counts: Record<string, number>) {
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return {
    metadata: { vulnerabilities: { total, info: 0, ...counts } },
    vulnerabilities: {},
  };
}

function runWithFixture(fixture: object): { status: number | null; stdout: string; stderr: string } {
  const fixturePath = join(tmpdir(), `dependency-audit-${randomUUID()}.json`);
  writeFileSync(fixturePath, JSON.stringify(fixture));
  try {
    const run = spawnSync(process.execPath, [auditScript, fixturePath], { encoding: "utf8" });
    return { status: run.status, stdout: run.stdout ?? "", stderr: run.stderr ?? "" };
  } finally {
    unlinkSync(fixturePath);
  }
}

test("audit gate blocks CI when a critical advisory is present", () => {
  const run = runWithFixture(auditFixture({ critical: 2, high: 1, moderate: 3, low: 1 }));
  assert.equal(run.status, 1, run.stderr);
  assert.match(run.stderr, /critical advisories; blocking CI/);
  assert.match(run.stdout, /critical 2/);
});

test("audit gate passes with only high, moderate, and low advisories", () => {
  const run = runWithFixture(auditFixture({ critical: 0, high: 4, moderate: 24, low: 2 }));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /high 4, moderate 24, low 2/);
});

test("audit gate passes a clean report", () => {
  const run = runWithFixture(auditFixture({ critical: 0, high: 0, moderate: 0, low: 0 }));
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /0 advisories/);
});

test("fixture runs do not overwrite the canonical audit artifact", () => {
  const reportPath = join(projectRoot, "dependency-audit", "audit.json");
  const before = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null;
  const run = runWithFixture(auditFixture({ critical: 1, high: 0, moderate: 0, low: 0 }));
  assert.equal(run.status, 1, run.stderr);
  const after = existsSync(reportPath) ? readFileSync(reportPath, "utf8") : null;
  assert.equal(after, before);
});