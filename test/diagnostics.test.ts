import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  DIAGNOSTIC_FLUSH_DELAY_MS,
  MAX_BUFFERED_DIAGNOSTIC_LINES,
  MAX_DIAGNOSTIC_LOG_BYTES,
  configureDiagnosticFile,
  diagnostic,
  flushDiagnostics,
} from "../src/diagnostics";

function sandbox(): { directory: string; file: string; output: string[]; channel: { appendLine(value: string): void } } {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const output: string[] = [];
  return {
    directory,
    file: join(directory, "nan-vscode-diagnostics.log"),
    output,
    channel: { appendLine: (line: string) => output.push(line) },
  };
}

function events(file: string): string[] {
  return readFileSync(file, "utf8")
    .trim()
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line).event as string);
}

test("diagnostics stay silent by default and write metadata when enabled", async () => {
  const { directory, file, output, channel } = sandbox();

  try {
    configureDiagnosticFile(directory, false, channel);
    diagnostic("disabled");
    assert.deepEqual(output, []);
    assert.equal(existsSync(file), false);

    configureDiagnosticFile(directory, true, channel);
    diagnostic("heartbeat", { messageCount: 2 });
    await flushDiagnostics();

    assert.equal(output.length, 2);
    assert.match(output[1]!, /"event":"heartbeat"/);
    assert.match(output[1]!, /"messageCount":2/);
    assert.deepEqual(events(file), ["diagnostic.file.ready", "heartbeat"]);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("diagnostic buffers lines instead of writing per event (#525)", async () => {
  const { directory, file } = sandbox();

  try {
    configureDiagnosticFile(directory, true);
    diagnostic("test.first", { value: 1 });
    diagnostic("test.second", { value: 2 });

    await flushDiagnostics();

    assert.deepEqual(events(file), ["diagnostic.file.ready", "test.first", "test.second"]);
  } finally {
    configureDiagnosticFile(directory, false);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("the flush timer drains the buffer without an explicit flush (#525)", async () => {
  const { directory, file } = sandbox();

  try {
    configureDiagnosticFile(directory, true);
    diagnostic("test.timer");
    await new Promise((resolve) => setTimeout(resolve, DIAGNOSTIC_FLUSH_DELAY_MS + 150));

    assert.ok(events(file).includes("test.timer"));
  } finally {
    configureDiagnosticFile(directory, false);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("a full buffer flushes without waiting for the timer (#525)", async () => {
  const { directory, file } = sandbox();

  try {
    configureDiagnosticFile(directory, true);
    for (let index = 0; index < MAX_BUFFERED_DIAGNOSTIC_LINES; index += 1) {
      diagnostic("test.burst", { index });
    }
    await flushDiagnostics();

    assert.ok(events(file).length >= MAX_BUFFERED_DIAGNOSTIC_LINES);
  } finally {
    configureDiagnosticFile(directory, false);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("disabling diagnostics drains the pending buffer (#525)", async () => {
  const { directory, file, channel } = sandbox();

  try {
    configureDiagnosticFile(directory, true, channel);
    diagnostic("test.last");
    configureDiagnosticFile(directory, false, channel);
    await flushDiagnostics();

    assert.ok(events(file).includes("test.last"));
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("rotates the diagnostic log once it reaches the size limit", async () => {
  const { directory, file, output, channel } = sandbox();

  try {
    writeFileSync(file, "x".repeat(MAX_DIAGNOSTIC_LOG_BYTES), "utf8");
    configureDiagnosticFile(directory, true, channel);
    diagnostic("after-rotation");
    await flushDiagnostics();

    const rotated = `${file}.1`;
    assert.equal(output.length, 2);
    assert.equal(existsSync(rotated), true);
    assert.equal(statSync(rotated).size, MAX_DIAGNOSTIC_LOG_BYTES);
    assert.ok(statSync(file).size < MAX_DIAGNOSTIC_LOG_BYTES);
    assert.ok(events(file).includes("after-rotation"));
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});