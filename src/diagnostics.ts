import { appendFileSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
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
/** Output-channel lines kept before the channel is cleared and re-marked. */
export const MAX_OUTPUT_CHANNEL_LINES = 5_000;

let logFile: string | undefined;
let enabled = false;
let outputChannel: { appendLine(value: string): void; clear?(): void } | undefined;
/**
 * Lines appended to the output channel since it was last cleared. The channel
 * is not size-bounded by VS Code and was never rotated, so enabling diagnostics
 * kept one JSON line per event for the life of the window (#615).
 */
let channelLines = 0;
let buffer: string[] = [];
let flushTimer: ReturnType<typeof setTimeout> | undefined;
let flushing: Promise<void> = Promise.resolve();

export function configureDiagnosticFile(
  directory: string,
  diagnosticsEnabled: boolean,
  channel?: { appendLine(value: string): void; clear?(): void },
): void {
  // Switching files with pending lines would drop them silently.
  drainSynchronously();
  enabled = diagnosticsEnabled;
  logFile = undefined;
  outputChannel = diagnosticsEnabled ? channel : undefined;
  channelLines = 0;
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
  if (outputChannel) {
    outputChannel.appendLine(line);
    channelLines += 1;
    // Keep the newest MAX_OUTPUT_CHANNEL_LINES and say so, instead of growing
    // for the whole session (#615).
    if (channelLines >= MAX_OUTPUT_CHANNEL_LINES && outputChannel.clear) {
      outputChannel.clear();
      channelLines = 1;
      outputChannel.appendLine(
        JSON.stringify({
          event: "diagnostic.channel.truncated",
          keptLines: MAX_OUTPUT_CHANNEL_LINES,
        }),
      );
    }
  }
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
      rotateSynchronouslyIfFull(file);
      appendFileSync(file, payload, "utf8");
    } catch {
      logFile = undefined;
    }
  };
  flushing = flushing.then(write, write);
}

/**
 * Synchronous twin of rotateIfFull for the drain path, which cannot await. A
 * drain used to append past the size bound because only flushNow rotated (#615).
 */
function rotateSynchronouslyIfFull(file: string): void {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    return;
  }
  if (size < MAX_DIAGNOSTIC_LOG_BYTES) {
    return;
  }
  try {
    renameSync(file, `${file}.1`);
  } catch {
    // Rotation failed (locked or missing): drop the old content rather than grow.
    writeFileSync(file, "");
  }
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
