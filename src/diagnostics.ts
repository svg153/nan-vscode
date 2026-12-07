import { appendFileSync, mkdirSync } from "node:fs";
import { appendFile, rename, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * Opt-in local diagnostics for provider and status-bar troubleshooting.
 * Disabled by default: nothing is written to disk unless the user enables it.
 * When enabled, JSON lines are appended to a size-bounded log file.
 *
 * Writes are buffered and flushed asynchronously (#525): `diagnostic()` runs on
 * hot paths (per request, per stream chunk) and a synchronous stat + append per
 * event blocked the extension host. Lines are queued in memory and appended by
 * a short timer, or immediately when the queue is full.
 */
export const MAX_DIAGNOSTIC_LOG_BYTES = 1_048_576;
/** Flush window; short enough to survive a crash, long enough to batch bursts. */
export const DIAGNOSTIC_FLUSH_DELAY_MS = 250;
/** Lines buffered before a flush is forced, so memory stays bounded. */
export const MAX_BUFFERED_DIAGNOSTIC_LINES = 500;

let logFile: string | undefined;
let enabled = false;
let outputChannel: { appendLine(value: string): void } | undefined;
let buffer: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> = Promise.resolve();

export function configureDiagnosticFile(
  directory: string,
  diagnosticsEnabled: boolean,
  channel?: { appendLine(value: string): void },
): void {
  // Switching files with pending lines would drop them silently.
  drainSynchronously();
  enabled = diagnosticsEnabled;
  logFile = undefined;
  outputChannel = diagnosticsEnabled ? channel : undefined;
  if (!enabled) {
    return;
  }

  try {
    mkdirSync(directory, { recursive: true });
    logFile = join(directory, "nan-vscode-diagnostics.log");
    diagnostic("diagnostic.file.ready");
  } catch {
    logFile = undefined;
  }
}

export function diagnostic(event: string, details: Record<string, string | number | boolean> = {}): void {
  if (!enabled) {
    return;
  }

  const memory = process.memoryUsage();
  const line = JSON.stringify({
    at: new Date().toISOString(),
    pid: process.pid,
    uptimeSeconds: Math.floor(process.uptime()),
    event,
    rssMb: Math.round(memory.rss / 1_048_576),
    heapUsedMb: Math.round(memory.heapUsed / 1_048_576),
    ...details,
  });
  outputChannel?.appendLine(line);
  if (logFile) {
    buffer.push(`${line}\n`);
    if (buffer.length >= MAX_BUFFERED_DIAGNOSTIC_LINES) {
      void flushDiagnostics();
    } else {
      scheduleFlush();
    }
  }
}

/** Appends every buffered line; also the shutdown path for `deactivate`. */
export function flushDiagnostics(): Promise<void> {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  // Serialize flushes so two appends never interleave or reorder lines.
  flushing = flushing.then(flushNow, flushNow);
  return flushing;
}

async function flushNow(): Promise<void> {
  const file = logFile;
  if (file === undefined || buffer.length === 0) {
    return;
  }
  const payload = buffer.join("");
  buffer = [];
  try {
    await rotateIfFull(file);
    await appendFile(file, payload, "utf8");
  } catch {
    logFile = undefined;
  }
}

function scheduleFlush(): void {
  if (flushTimer !== undefined) {
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = undefined;
    void flushDiagnostics();
  }, DIAGNOSTIC_FLUSH_DELAY_MS);
  (flushTimer as { unref?: () => void }).unref?.();
}

/**
 * Best-effort drain for the rare transition paths (disable, file switch). The
 * payload is claimed synchronously but written behind any in-flight async
 * append, so a drain can never overtake lines that are already being flushed.
 */
function drainSynchronously(): void {
  if (flushTimer !== undefined) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
  }
  const file = logFile;
  const payload = buffer.join("");
  buffer = [];
  if (file === undefined || payload.length === 0) {
    return;
  }
  const write = (): void => {
    try {
      appendFileSync(file, payload, "utf8");
    } catch {
      logFile = undefined;
    }
  };
  flushing = flushing.then(write, write);
}

/** Keep the log bounded: rotate the full file to `<log>.1`, truncating if rotation fails. */
async function rotateIfFull(file: string): Promise<void> {
  let size: number;
  try {
    size = (await stat(file)).size;
  } catch {
    return;
  }
  if (size < MAX_DIAGNOSTIC_LOG_BYTES) {
    return;
  }
  try {
    await rename(file, `${file}.1`);
  } catch {
    await writeFile(file, "", "utf8");
  }
}
