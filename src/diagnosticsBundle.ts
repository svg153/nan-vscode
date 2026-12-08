import { formatEndpointForDisplay, type ConfigurationReader } from "./providerDiagnostics";
import { sanitizeUpstreamText } from "./text";

/**
 * Sanitized diagnostics bundle for support requests. Kept free of the `vscode`
 * module so it can be unit-tested like the diagnostics report.
 *
 * Every piece of user content in the bundle (diagnostics log lines, endpoint)
 * passes through the redaction rules that exist on main: `formatEndpointForDisplay`
 * strips URL credentials and `sanitizeUpstreamText` replaces `sk-...`/`Bearer ...`
 * token material. Known secret values and user paths passed by the caller are
 * additionally scrubbed, and settings come from a fixed non-secret allowlist, so
 * the file is safe to attach to a bug report.
 */

/** Placeholder used in place of secret values and user paths. */
const REDACTED = "******";

/** Only the most recent log lines are included, bounding bundle size. */
export const MAX_BUNDLE_LOG_LINES = 500;

/** Upper bound for one sanitized log line. */
const MAX_BUNDLE_LOG_LINE_LENGTH = 500;

/** Confirmation shown after the bundle file is saved. */
export const DIAGNOSTICS_BUNDLE_SAVED_MESSAGE = "NaN Builders diagnostics bundle saved.";

/**
 * Settings included in the bundle, keyed by the relative `nanBuilders` key.
 * Deliberately excludes anything secret-bearing: profiles, model assignments,
 * and every key stored in SecretStorage are never read or printed.
 */
const BUNDLE_SETTING_KEYS: ReadonlyArray<{ key: string; defaultValue: string | number | boolean }> = [
  { key: "apiBaseUrl", defaultValue: "" },
  { key: "discoveryMode", defaultValue: "curated" },
  { key: "includeUnknownModels", defaultValue: false },
  { key: "maxParallelRequests", defaultValue: 3 },
  { key: "maxRetries", defaultValue: 2 },
  { key: "defaultReasoningEffort", defaultValue: "auto" },
  { key: "diagnostics.enabled", defaultValue: false },
  { key: "failoverOnThrottle", defaultValue: false },
  { key: "completionModel", defaultValue: "" },
  { key: "inlineCompletionsEnabled", defaultValue: true },
  { key: "completionMaxTokens", defaultValue: 1024 },
  { key: "completionDebounceMs", defaultValue: 150 },
];

/**
 * `key: value` or `key=value` assignments whose value looks like a credential,
 * e.g. inside a diagnostics log line. Broad on purpose: a false positive only
 * hides a setting echo, while a miss would publish a secret.
 */
const SECRET_ASSIGNMENT =
  /((?:api[-_]?key|key|token|access[-_]?token|refresh[-_]?token|id[-_]?token|auth|authorization|bearer|password|passwd|secret|client[-_]?secret|signature|sig)["']?\s*[:=]\s*["']?)([^\s"',}\]]+)/gi;

export interface DiagnosticsBundleInput {
  readonly extensionVersion: string;
  readonly vscodeVersion: string;
  readonly baseUrl: string;
  readonly configuration: ConfigurationReader;
  /**
   * Raw diagnostics log content, when the file exists and can be read. Every
   * line is sanitized before it reaches the bundle.
   */
  readonly diagnosticLog?: string;
  /**
   * Secret values known to the caller that must never appear in the bundle.
   * The export command passes the active key, so a key echoed into a log line
   * is scrubbed even if no redaction pattern matches its shape; this is a
   * defensive layer on top of pattern-based redaction, not a replacement.
   * Keys for inactive profiles are never read.
   */
  readonly secretValues?: readonly string[];
  /**
   * Paths that identify the user (home directory, log directory). Every
   * occurrence is replaced with `~` so the bundle carries no user paths
   * beyond what is necessary.
   */
  readonly redactedPaths?: readonly string[];
  readonly generatedAt?: string;
}

/**
 * The full sanitized bundle text: versions, the redacted Markdown diagnostics
 * report, an allowlisted settings dump, and the sanitized diagnostics log.
 */
export function collectDiagnosticsBundle(input: DiagnosticsBundleInput): string {
  const lines: string[] = [
    "# NaN Builders diagnostics bundle",
    "",
    "<!-- Sanitized for support requests: no API key, token, or Authorization header; the",
    "active key and user paths are scrubbed by value; settings come from a non-secret",
    "allowlist. -->",
    "",
    `- Generated: ${input.generatedAt ?? new Date().toISOString()}`,
    `- VS Code: ${input.vscodeVersion}`,
    `- Extension: ${input.extensionVersion}`,
    `- Base URL: ${formatEndpointForDisplay(input.baseUrl)}`,
    "",
    "## Settings (allowlisted, non-secret)",
    "",
    ...describeSettings(input.configuration),
    "",
    "## Diagnostics log (sanitized)",
    "",
    ...describeDiagnosticLog(input),
    "",
  ];
  return scrubUserContent(lines.join("\n"), input);
}

function describeSettings(configuration: ConfigurationReader): string[] {
  return BUNDLE_SETTING_KEYS.map(({ key, defaultValue }) => {
    const value = configuration.get(key, defaultValue);
    if (key === "apiBaseUrl") {
      // Reuse the display-only endpoint formatter: userinfo dropped, credential
      // query/fragment values replaced.
      return `- ${key}: ${typeof value === "string" && value ? formatEndpointForDisplay(value) : "(default)"}`;
    }
    return `- ${key}: ${formatSettingValue(value)}`;
  });
}

function describeDiagnosticLog(input: DiagnosticsBundleInput): string[] {
  const raw = input.diagnosticLog;
  if (!raw || raw.trim() === "") {
    return [
      "- No diagnostics log available: logging is disabled by default or no log file exists.",
    ];
  }
  const allLines = raw.split("\n").filter((line) => line.trim() !== "");
  const recent = allLines.slice(-MAX_BUNDLE_LOG_LINES);
  const sanitized = recent.map(
    (line) => `- ${sanitizeUpstreamText(scrubSecretAssignments(line), MAX_BUNDLE_LOG_LINE_LENGTH) || "(redacted)"}`,
  );
  if (allLines.length > recent.length) {
    return [`(${allLines.length - recent.length} older line(s) omitted.)`, ...sanitized];
  }
  return sanitized;
}

function scrubSecretAssignments(text: string): string {
  return text.replace(SECRET_ASSIGNMENT, (_match, prefix: string) => `${prefix}${REDACTED}`);
}

/**
 * Separator match for the path-variant pattern: two literal backslashes
 * (JSON-escaped `\`), an escaped forward slash (`\/`), one backslash, or one
 * forward slash. Longest forms first so they win over the shorter ones.
 */
const PATH_SEPARATOR_VARIANT = String.raw`(?:\\\\|\\\/|\\|\/)`;

function escapeForRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Regex source matching a user path across the shapes it can take in bundle
 * content: plain text, JSON-escaped backslashes (`C:\\Users\\...`), escaped
 * forward slashes (`C:\/Users`), and mixed casing or separators (Windows
 * paths are case-insensitive and separator-tolerant).
 */
function pathVariantPattern(path: string): string {
  let pattern = "";
  for (const char of path) {
    pattern += char === "\\" || char === "/" ? PATH_SEPARATOR_VARIANT : escapeForRegExp(char);
  }
  return pattern;
}

/** Final defensive layer: caller-known secret values and user paths. */
function scrubUserContent(text: string, input: DiagnosticsBundleInput): string {
  let result = text;
  for (const value of input.secretValues ?? []) {
    if (value) {
      result = result.split(value).join(REDACTED);
    }
  }
  for (const path of input.redactedPaths ?? []) {
    if (path) {
      result = result.replace(new RegExp(pathVariantPattern(path), "gi"), "~");
    }
  }
  return result;
}

function formatSettingValue(value: unknown): string {
  if (typeof value === "string") {
    return value === "" ? "(empty)" : value;
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  return "(withheld)";
}