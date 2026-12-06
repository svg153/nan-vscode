import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
  MAX_DIAGNOSTIC_LOG_BYTES,
  configureDiagnosticFile,
  diagnostic,
  redactDiagnosticValue,
} from "../src/diagnostics";

test("diagnostics stay silent by default and write metadata when enabled", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const file = join(directory, "nan-vscode-diagnostics.log");
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    configureDiagnosticFile(directory, false, channel);
    diagnostic("disabled");
    assert.deepEqual(output, []);
    assert.equal(existsSync(file), false);

    configureDiagnosticFile(directory, true, channel);
    diagnostic("heartbeat", { messageCount: 2 });
    assert.equal(output.length, 2);
    assert.match(output[1]!, /"event":"heartbeat"/);
    assert.match(output[1]!, /"messageCount":2/);
    assert.match(readFileSync(file, "utf8"), /"event":"heartbeat"/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("redacts query strings and secret shapes emitted through the sink (#397)", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    configureDiagnosticFile(directory, true, channel);
    diagnostic("mcp.resolve.http", {
      endpoint: "https://mcp.example.com/mcp?token=abc123secret&mode=std",
      header: "Bearer tok_9f8e7d6c5b4a",
      note: "key sk-abcdefghijklmnopqrstuvwxyz012345 loaded",
      raw: "password: hunter2",
      blob: "token=" + "A".repeat(20) + "+B".repeat(20),
    });
    const line = output[1]!;
    assert.doesNotMatch(line, /abc123secret/);
    assert.doesNotMatch(line, /tok_9f8e7d6c5b4a/);
    assert.doesNotMatch(line, /sk-abcdefghij/);
    assert.doesNotMatch(line, /hunter2/);
    assert.doesNotMatch(line, /A{20}\+B{20}/);
    // Debugging context survives: host+path kept, query marked redacted.
    assert.match(line, /https:\/\/mcp\.example\.com\/mcp\?\[REDACTED\]/);
    assert.match(line, /Bearer \[REDACTED\]/);
    assert.match(line, /\[REDACTED_API_KEY\]/);
    assert.match(line, /password=\[REDACTED\]/);
    assert.match(line, /\[REDACTED_TOKEN\]/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("preserves ordinary endpoints for debugging (#397)", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    configureDiagnosticFile(directory, true, channel);
    diagnostic("mcp.consent.prompt", { endpoint: "https://example.com/v1/chat" });
    assert.match(output[1]!, /"endpoint":"https:\/\/example\.com\/v1\/chat"/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("withholds malformed URL-like values that may carry credentials (#397)", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    configureDiagnosticFile(directory, true, channel);
    diagnostic("mcp.resolve.http", { endpoint: "http://[bad?token=leakme" });
    assert.doesNotMatch(output[1]!, /leakme/);
    assert.match(output[1]!, /\[REDACTED_URL\]/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("redacts URLs embedded in free-text details (#397)", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    configureDiagnosticFile(directory, true, channel);
    diagnostic("models.fetch.failed", {
      message: "failed reaching https://mcp.example.com/mcp?token=embeddedsecret now",
    });
    assert.doesNotMatch(output[1]!, /embeddedsecret/);
    assert.match(output[1]!, /https:\/\/mcp\.example\.com\/mcp\?\[REDACTED\]/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});

test("preserves trailing punctuation after redacted URLs (#412)", () => {
  // Trailing period stays outside the redacted span.
  assert.equal(
    redactDiagnosticValue("see https://example.com/mcp?token=secret."),
    "see https://example.com/mcp?[REDACTED].",
  );
  // Trailing comma before more prose.
  assert.equal(
    redactDiagnosticValue("see https://example.com/mcp?token=secret, and done"),
    "see https://example.com/mcp?[REDACTED], and done",
  );
  // Wrapping single quotes survive around the redacted URL.
  assert.equal(
    redactDiagnosticValue("see 'https://mcp.example.com/mcp?token=secret'"),
    "see 'https://mcp.example.com/mcp?[REDACTED]'",
  );
  // Balanced parens inside the URL stay; the unbalanced closing paren is text.
  assert.equal(
    redactDiagnosticValue("wiki (https://example.com/wiki/Rust_(book)) done"),
    "wiki (https://example.com/wiki/Rust_(book)) done",
  );
  // Withheld malformed URLs keep their trailing punctuation.
  assert.equal(redactDiagnosticValue("bad http://[bad?token=leakme."), "bad [REDACTED_URL].");
});

test("rotates the diagnostic log once it reaches the size limit", () => {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-diagnostics-"));
  const file = join(directory, "nan-vscode-diagnostics.log");
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };

  try {
    writeFileSync(file, "x".repeat(MAX_DIAGNOSTIC_LOG_BYTES), "utf8");
    configureDiagnosticFile(directory, true, channel);
    diagnostic("after-rotation");

    const rotated = `${file}.1`;
    assert.equal(output.length, 2);
    assert.equal(existsSync(rotated), true);
    assert.equal(statSync(rotated).size, MAX_DIAGNOSTIC_LOG_BYTES);
    assert.ok(statSync(file).size < MAX_DIAGNOSTIC_LOG_BYTES);
    assert.match(readFileSync(file, "utf8"), /"event":"after-rotation"/);
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
});
