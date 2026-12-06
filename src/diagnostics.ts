import { appendFileSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Opt-in local diagnostics for provider and status-bar troubleshooting.
 * Disabled by default: nothing is written to disk unless the user enables it.
 * When enabled, JSON lines are appended to a size-bounded log file.
 */
export const MAX_DIAGNOSTIC_LOG_BYTES = 1_048_576;

let logFile: string | undefined;
let enabled = false;
let outputChannel: { appendLine(value: string): void } | undefined;

export function configureDiagnosticFile(
  directory: string,
  diagnosticsEnabled: boolean,
  channel?: { appendLine(value: string): void },
): void {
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

/** Marker replacing a URL query string or fragment that may carry tokens (#397). */
const REDACTED_QUERY = "?[REDACTED]";

/**
 * Known secret shapes, aligned with the conversation export redaction so a
 * secret never reaches logs, the output channel or the audit sink (#397).
 * Deliberately excludes the pure-alphanumeric 40+ run rule from export:
 * diagnostics legitimately log long identifiers (hex digests, ids) and an
 * overly aggressive rule there would destroy debugging context.
 */
const SECRET_PATTERNS: ReadonlyArray<[RegExp, string]> = [
  [/sk-[a-zA-Z0-9_-]{20,}/g, "[REDACTED_API_KEY]"],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\bglpat-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]"],
  [/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]"],
  [/\bBearer\s+[a-zA-Z0-9._-]+/gi, "Bearer [REDACTED]"],
  [/(password|passwd|pwd)\s*[:=]\s*\S+/gi, "$1=[REDACTED]"],
];

/**
 * Single-pass base64-shaped run redaction (#395 rule, reused here): a run of
 * 40+ base64 characters is only a secret shape when it contains +, / or =;
 * pure-alphanumeric runs pass through untouched.
 */
function redactBase64Runs(text: string): string {
  return text.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, (match) => (/[+/=]/.test(match) ? "[REDACTED_TOKEN]" : match));
}

/**
 * Redacts a diagnostic detail value before emission (#397):
 * - http(s) URLs keep host+path for debugging; userinfo, query string and
 *   fragment are withheld (MCP URLs can embed tokens in the query). URLs are
 *   detected anywhere in the value, not only at the start, so free-text
 *   details (error messages, labels) cannot smuggle a token-bearing URL.
 * - Malformed URL-like values are withheld entirely: they may themselves
 *   contain credentials (mirrors formatEndpointForDisplay).
 * - Known secret shapes in any string are replaced with markers.
 * - Trailing sentence punctuation, wrapping quotes and unbalanced closing
 *   parens after a URL stay outside the redacted span (#412).
 */
export function redactDiagnosticValue(value: string): string {
  let result = value.replace(/https?:\/\/\S+/gi, redactEmbeddedUrl);
  for (const [pattern, replacement] of SECRET_PATTERNS) {
    result = result.replace(pattern, replacement);
  }
  return redactBase64Runs(result);
}

/** Sentence punctuation that cannot belong to the URL host/path (#412). */
const TRAILING_SENTENCE_PUNCTUATION = /[.,;:!?]+$/;

function countChar(text: string, char: string): number {
  let count = 0;
  for (const c of text) {
    if (c === char) count++;
  }
  return count;
}

function redactEmbeddedUrl(raw: string): string {
  let body = raw;
  let trailing = "";

  // Peel trailing sentence punctuation off the match (#412).
  const punctuation = body.match(TRAILING_SENTENCE_PUNCTUATION);
  if (punctuation) {
    trailing = punctuation[0] + trailing;
    body = body.slice(0, body.length - punctuation[0].length);
  }

  // Quotes wrapping the URL and unbalanced closing parens belong to the
  // surrounding text, not the URL (#412).
  while (body.length > 0) {
    const last = body[body.length - 1];
    const unbalancedParen = last === ")" && countChar(body, ")") > countChar(body, "(");
    if (last === '"' || last === "'" || unbalancedParen) {
      trailing = last + trailing;
      body = body.slice(0, -1);
      continue;
    }
    break;
  }

  try {
    const url = new URL(body);
    const suffix = url.search || url.hash ? REDACTED_QUERY : "";
    return `${url.origin}${url.pathname}${suffix}${trailing}`;
  } catch {
    return `[REDACTED_URL]${trailing}`;
  }
}

function redactDiagnosticDetails(
  details: Record<string, string | number | boolean>,
): Record<string, string | number | boolean> {
  const safe: Record<string, string | number | boolean> = {};
  for (const [key, entry] of Object.entries(details)) {
    safe[key] = typeof entry === "string" ? redactDiagnosticValue(entry) : entry;
  }
  return safe;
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
    ...redactDiagnosticDetails(details),
  });
  outputChannel?.appendLine(line);
  if (logFile) {
    try {
      rotateIfFull(logFile);
      appendFileSync(logFile, `${line}\n`, "utf8");
    } catch {
      logFile = undefined;
    }
  }
}

/** Keep the log bounded: rotate the full file to `<log>.1`, truncating if rotation fails. */
function rotateIfFull(file: string): void {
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
    writeFileSync(file, "", "utf8");
  }
}
