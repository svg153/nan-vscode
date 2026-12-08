/**
 * Audit event sink for MCP lifecycle events and secret-store errors.
 * Events are stored as labels + timestamps only — never sensitive values.
 * Labels are sanitized through the shared redaction lineage (#435), and the
 * buffer can optionally persist across window reloads via globalState.
 */
import { sanitizeUpstreamText } from "./text";

export interface AuditEvent {
  /** Event label, e.g. "mcp.resolve.start" or "secretStoreMissing". */
  label: string;
  /** ISO-8601 timestamp of when the event was recorded. */
  at: string;
  /** Number of times this exact label has been seen in the buffer. */
  count: number;
}

/** Maximum number of events kept in the ring buffer (and persisted). */
export const MAX_AUDIT_EVENTS = 200;

/** Date ranges the quick pick can filter by. */
export type AuditDateRange = "today" | "7d" | "all";

export interface AuditFilter {
  /** Case-insensitive substring match against the event label. */
  label?: string;
  /** Date range bound; "all" (or omitted) keeps every event. */
  dateRange?: AuditDateRange;
}

/**
 * Minimal persistence contract so the module stays free of vscode imports.
 * The extension wires this to `context.globalState` (#435).
 */
export interface AuditPersistence {
  load(): ReadonlyArray<AuditEvent>;
  save(events: ReadonlyArray<AuditEvent>): void;
}

const buffer: AuditEvent[] = [];
let persistence: AuditPersistence | undefined;

/** Sanitize a label through the redaction lineage; returns undefined if nothing safe remains. */
function sanitizeAuditLabel(label: string): string | undefined {
  const sanitized = sanitizeUpstreamText(label, 120);
  if (!sanitized || /^(\*|\s)*$/.test(sanitized) || sanitized.includes("******")) {
    return undefined;
  }
  return sanitized;
}

/** Validate a persisted record; malformed entries are dropped on restore. */
function isValidPersistedEvent(event: unknown): event is AuditEvent {
  if (typeof event !== "object" || event === null) return false;
  const candidate = event as Partial<AuditEvent>;
  return (
    typeof candidate.label === "string" &&
    typeof candidate.at === "string" &&
    !Number.isNaN(Date.parse(candidate.at)) &&
    typeof candidate.count === "number" &&
    Number.isInteger(candidate.count) &&
    candidate.count > 0
  );
}

function persist(): void {
  persistence?.save(buffer.map((e) => ({ ...e })));
}

/**
 * Attach (or detach) persistence. Every attach restores previously saved
 * events; the buffer is reset first, so repeated attaches (e.g. after a
 * detach/re-attach cycle) never duplicate the restored events.
 */
export function setAuditPersistence(p: AuditPersistence | undefined): void {
  persistence = p;
  if (!p) return;
  buffer.length = 0;
  for (const event of p.load()) {
    if (!isValidPersistedEvent(event)) continue;
    const label = sanitizeAuditLabel(event.label);
    if (!label) continue;
    buffer.push({ label, at: event.at, count: Math.min(event.count, MAX_AUDIT_EVENTS) });
    if (buffer.length > MAX_AUDIT_EVENTS) buffer.shift();
  }
}

/** Record an audit event. Only the (sanitized) label is stored; no values. */
export function recordAuditEvent(label: string): void {
  const safeLabel = sanitizeAuditLabel(label);
  if (!safeLabel) return;
  const existing = buffer.find((e) => e.label === safeLabel);
  if (existing) {
    // Clamp on increment too: the restore path clamps, so a count that grew
    // past the cap was silently rewritten downward on the next load (#615).
    existing.count = Math.min(existing.count + 1, MAX_AUDIT_EVENTS);
    existing.at = new Date().toISOString();
  } else {
    buffer.push({ label: safeLabel, at: new Date().toISOString(), count: 1 });
    if (buffer.length > MAX_AUDIT_EVENTS) {
      buffer.shift();
    }
  }
  persist();
}

function matchesFilter(event: AuditEvent, filter?: AuditFilter): boolean {
  if (!filter) return true;
  if (filter.label !== undefined && filter.label !== "") {
    if (!event.label.toLowerCase().includes(filter.label.toLowerCase())) {
      return false;
    }
  }
  if (filter.dateRange && filter.dateRange !== "all") {
    const at = Date.parse(event.at);
    if (Number.isNaN(at)) return false;
    if (filter.dateRange === "today") {
      const now = new Date();
      const startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      return at >= startOfDay;
    }
    return at >= Date.now() - 7 * 24 * 60 * 60 * 1000;
  }
  return true;
}

/** Return a snapshot of audit events (read-only copy), optionally filtered by label/date (#435). */
export function getAuditEvents(filter?: AuditFilter): ReadonlyArray<AuditEvent> {
  return buffer.filter((e) => matchesFilter(e, filter)).map((e) => ({ ...e }));
}

/** Distinct labels present in the buffer, sorted — powers the label filter UI. */
export function listAuditLabels(): string[] {
  return Array.from(new Set(buffer.map((e) => e.label))).sort();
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

/** Clear all buffered events (useful for testing); persists the cleared state. */
export function clearAuditEvents(): void {
  buffer.length = 0;
  persist();
}

/**
 * Format audit events for display as QuickPick-friendly rows.
 * Returns label, count, and last timestamp — never raw event values.
 */
export function formatAuditForDisplay(filter?: AuditFilter): Array<{ label: string; detail: string; timestamp: string }> {
  return getAuditEvents(filter).map((e) => ({
    label: e.label,
    detail: `count: ${e.count}`,
    timestamp: e.at,
  }));
}