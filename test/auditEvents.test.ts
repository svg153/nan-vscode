import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_AUDIT_EVENTS,
  auditSummary,
  clearAuditEvents,
  formatAuditForDisplay,
  getAuditEvents,
  recordAuditEvent,
} from "../src/auditEvents";

test("records events with label, timestamp, and count", () => {
  clearAuditEvents();
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("mcp.consent.granted");

  const events = getAuditEvents();
  assert.equal(events.length, 2);
  assert.equal(events[0]!.label, "mcp.resolve.start");
  assert.equal(events[0]!.count, 2);
  assert.ok(events[0]!.at.length > 0);
  assert.equal(events[1]!.label, "mcp.consent.granted");
  assert.equal(events[1]!.count, 1);
});

test("buffer is capped at MAX_AUDIT_EVENTS", () => {
  clearAuditEvents();
  for (let i = 0; i < MAX_AUDIT_EVENTS + 50; i++) {
    recordAuditEvent(`event.${i}`);
  }
  assert.equal(getAuditEvents().length, MAX_AUDIT_EVENTS);
});

test("auditSummary aggregates by prefix", () => {
  clearAuditEvents();
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("mcp.resolve.done");
  recordAuditEvent("secretStoreMissing");

  const summary = auditSummary();
  assert.ok(summary.length >= 2);
  const mcpGroup = summary.find((s) => s.label === "mcp.resolve");
  assert.ok(mcpGroup);
  assert.equal(mcpGroup.total, 2);
  const secretGroup = summary.find((s) => s.label === "secretStoreMissing");
  assert.ok(secretGroup);
  assert.equal(secretGroup.total, 1);
});

test("formatAuditForDisplay never exposes raw values", () => {
  clearAuditEvents();
  // Simulate recording only labels — no values are ever passed
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("secretStoreMissing");

  const display = formatAuditForDisplay();
  assert.equal(display.length, 2);
  for (const row of display) {
    // Only label, count, and timestamp are present
    assert.ok(row.label.startsWith("mcp.") || row.label === "secretStoreMissing");
    assert.match(row.detail, /^count: \d+$/);
    assert.ok(row.timestamp.length > 0);
    // No extra properties beyond the three allowed
    assert.deepEqual(Object.keys(row).sort(), ["detail", "label", "timestamp"]);
  }
});

test("no secret-like strings appear in formatted output", () => {
  clearAuditEvents();
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("secretStoreMissing");

  const display = formatAuditForDisplay();
  const secretPatterns = [/api[_-]?key/i, /Bearer\s+/i, /sk-[a-zA-Z0-9]/, /password/i, /token/i];
  const serialized = JSON.stringify(display).toLowerCase();
  for (const pattern of secretPatterns) {
    assert.ok(!pattern.test(serialized), `Found secret pattern: ${pattern}`);
  }
});

test("getAuditEvents returns a copy, not the internal buffer", () => {
  clearAuditEvents();
  recordAuditEvent("test.event");
  const snapshot = getAuditEvents();
  snapshot[0]!.label = "mutated";
  assert.equal(getAuditEvents()[0]!.label, "test.event");
});