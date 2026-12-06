import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_AUDIT_EVENTS,
  auditSummary,
  clearAuditEvents,
  formatAuditForDisplay,
  getAuditEvents,
  listAuditLabels,
  recordAuditEvent,
  setAuditPersistence,
} from "../src/auditEvents";
import type { AuditEvent, AuditPersistence } from "../src/auditEvents";

function createFakePersistence(initial: AuditEvent[] = []): AuditPersistence & { saved: AuditEvent[][] } {
  let stored: AuditEvent[] = initial.map((e) => ({ ...e }));
  const saved: AuditEvent[][] = [];
  return {
    saved,
    load: () => stored.map((e) => ({ ...e })),
    save: (events) => {
      stored = events.map((e) => ({ ...e }));
      saved.push(stored.map((e) => ({ ...e })));
    },
  };
}

const DAY_MS = 24 * 60 * 60 * 1000;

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

// --- Persistence across sessions (#435) ---

test("recorded events are saved to persistence", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const store = createFakePersistence();
  setAuditPersistence(store);
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("mcp.resolve.start");
  assert.equal(store.saved.length >= 1, true);
  const last = store.saved[store.saved.length - 1]!;
  assert.equal(last.length, 1);
  assert.equal(last[0]!.label, "mcp.resolve.start");
  assert.equal(last[0]!.count, 2);
});

test("events restored from persistence survive a simulated reload", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const store = createFakePersistence();
  setAuditPersistence(store);
  recordAuditEvent("secretStoreMissing");
  recordAuditEvent("mcp.consent.granted");
  // Simulate window reload: fresh session restores from the same persisted store.
  setAuditPersistence(undefined);
  const reloaded = createFakePersistence(store.load() as AuditEvent[]);
  setAuditPersistence(reloaded);
  const events = getAuditEvents();
  assert.equal(events.length, 2);
  assert.ok(events.some((e) => e.label === "secretStoreMissing"));
  assert.ok(events.some((e) => e.label === "mcp.consent.granted"));
});

test("restoring twice never duplicates events (two setAuditPersistence calls)", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const store = createFakePersistence([
    { label: "restored.once", at: new Date().toISOString(), count: 1 },
    { label: "restored.twice", at: new Date().toISOString(), count: 1 },
  ]);
  setAuditPersistence(store);
  const first = getAuditEvents();
  assert.equal(first.length, 2);
  // Second attach with the same persistence: documented behavior is that
  // every attach restores, and restore is idempotent (buffer reset first).
  setAuditPersistence(store);
  const second = getAuditEvents();
  assert.equal(second.length, 2);
  assert.deepEqual(
    second.map((e) => e.label).sort(),
    ["restored.once", "restored.twice"]
  );
  // Detaching keeps the buffer, and re-attaching restores from the store again.
  setAuditPersistence(undefined);
  assert.equal(getAuditEvents().length, 2);
  setAuditPersistence(store);
  assert.equal(getAuditEvents().length, 2);
});

test("malformed persisted entries are dropped on restore", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const bogus = [
    { label: "good.event", at: new Date().toISOString(), count: 1 },
    { label: 42, at: new Date().toISOString(), count: 1 },
    { label: "bad.date", at: "not-a-date", count: 1 },
    { label: "zero.count", at: new Date().toISOString(), count: 0 },
    "not-an-object",
  ] as unknown as AuditEvent[];
  setAuditPersistence(createFakePersistence(bogus));
  const events = getAuditEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0]!.label, "good.event");
});

test("restored buffer stays capped at MAX_AUDIT_EVENTS", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const many: AuditEvent[] = [];
  for (let i = 0; i < MAX_AUDIT_EVENTS + 50; i++) {
    many.push({ label: `event.${i}`, at: new Date().toISOString(), count: 1 });
  }
  setAuditPersistence(createFakePersistence(many));
  assert.equal(getAuditEvents().length, MAX_AUDIT_EVENTS);
});

// --- Sanitization of persisted content (#435) ---

test("labels containing secrets are never recorded or persisted", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const store = createFakePersistence();
  setAuditPersistence(store);
  recordAuditEvent("mcp.resolve key=sk-live-abc123456789");
  recordAuditEvent("Bearer abcdefghijklmnop");
  recordAuditEvent("safe.label");
  const events = getAuditEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0]!.label, "safe.label");
  const serialized = JSON.stringify(store.load()).toLowerCase();
  assert.ok(!/sk-|bearer/.test(serialized));
});

// --- Label and date filters (#435) ---

test("label filter returns only matching events (case-insensitive substring)", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("mcp.consent.granted");
  recordAuditEvent("secretStoreMissing");
  const mcp = getAuditEvents({ label: "MCP" });
  assert.equal(mcp.length, 2);
  assert.ok(mcp.every((e) => e.label.toLowerCase().includes("mcp")));
  const exact = getAuditEvents({ label: "secretStore" });
  assert.equal(exact.length, 1);
  assert.equal(exact[0]!.label, "secretStoreMissing");
  assert.equal(getAuditEvents({ label: "" }).length, 3);
  assert.equal(getAuditEvents().length, 3);
});

test("date range filters: today, 7d, and all", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  const store = createFakePersistence([
    { label: "fresh.today", at: new Date().toISOString(), count: 1 },
    { label: "fresh.three-days", at: new Date(Date.now() - 3 * DAY_MS).toISOString(), count: 1 },
    { label: "old.ten-days", at: new Date(Date.now() - 10 * DAY_MS).toISOString(), count: 1 },
  ]);
  setAuditPersistence(store);

  const today = getAuditEvents({ dateRange: "today" });
  assert.equal(today.length, 1);
  assert.equal(today[0]!.label, "fresh.today");

  const week = getAuditEvents({ dateRange: "7d" });
  assert.equal(week.length, 2);
  assert.ok(week.every((e) => e.label !== "old.ten-days"));

  const all = getAuditEvents({ dateRange: "all" });
  assert.equal(all.length, 3);

  const combined = getAuditEvents({ label: "old", dateRange: "all" });
  assert.equal(combined.length, 1);
  assert.equal(combined[0]!.label, "old.ten-days");
});

test("formatAuditForDisplay honors filters", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  recordAuditEvent("mcp.resolve.start");
  recordAuditEvent("secretStoreMissing");
  const display = formatAuditForDisplay({ label: "mcp." });
  assert.equal(display.length, 1);
  assert.equal(display[0]!.label, "mcp.resolve.start");
});

test("listAuditLabels returns distinct sorted labels", () => {
  setAuditPersistence(undefined);
  clearAuditEvents();
  recordAuditEvent("b.event");
  recordAuditEvent("a.event");
  recordAuditEvent("b.event");
  assert.deepEqual(listAuditLabels(), ["a.event", "b.event"]);
});