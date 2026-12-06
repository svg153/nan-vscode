/**
 * In-memory audit event sink for MCP lifecycle events and secret-store errors.
 * Events are stored as labels + timestamps only — never sensitive values.
 */

export interface AuditEvent {
  /** Event label, e.g. "mcp.resolve.start" or "secretStoreMissing". */
  label: string;
  /** ISO-8601 timestamp of when the event was recorded. */
  at: string;
  /** Number of times this exact label has been seen in the buffer. */
  count: number;
}

/** Maximum number of events kept in the ring buffer. */
export const MAX_AUDIT_EVENTS = 200;

const buffer: AuditEvent[] = [];

/** Record an audit event. Only the label is stored; no values. */
export function recordAuditEvent(label: string): void {
  const existing = buffer.find((e) => e.label === label);
  if (existing) {
    existing.count += 1;
    existing.at = new Date().toISOString();
    return;
  }
  buffer.push({ label, at: new Date().toISOString(), count: 1 });
  if (buffer.length > MAX_AUDIT_EVENTS) {
    buffer.shift();
  }
}

/** Return a snapshot of the current audit buffer (read-only copy). */
export function getAuditEvents(): ReadonlyArray<AuditEvent> {
  return buffer.map((e) => ({ ...e }));
}

/** Aggregate events by label prefix (e.g. "mcp.resolve") and return counts. */
export function auditSummary(): Array<{ label: string; total: number; lastAt: string }> {
  const groups = new Map<string, { total: number; lastAt: string }>();
  for (const event of buffer) {
    const prefix = event.label.split(".").slice(0, 2).join(".");
    const entry = groups.get(prefix) ?? { total: 0, lastAt: "" };
    entry.total += event.count;
    if (event.at > entry.lastAt) entry.lastAt = event.at;
    groups.set(prefix, entry);
  }
  return Array.from(groups.entries()).map(([label, v]) => ({ label, ...v }));
}

/** Clear all buffered events (useful for testing). */
export function clearAuditEvents(): void {
  buffer.length = 0;
}

/**
 * Format audit events for display as QuickPick-friendly rows.
 * Returns label, count, and last timestamp — never raw event values.
 */
export function formatAuditForDisplay(): Array<{ label: string; detail: string; timestamp: string }> {
  return buffer.map((e) => ({
    label: e.label,
    detail: `count: ${e.count}`,
    timestamp: e.at,
  }));
}