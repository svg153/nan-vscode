/**
 * Conversation export to Markdown (issue #347).
 *
 * Records the latest chat conversation and exports it to a Markdown file
 * via a save dialog. Sensitive data (API keys, tokens) is redacted.
 */

/** Boolean setting that controls whether chats are recorded for export (#384). */
export const RECORD_CONVERSATIONS_SETTING = "recordConversations";
/** On by default so the export feature keeps working; `false` disables recording. */
export const DEFAULT_RECORD_CONVERSATIONS = true;

/**
 * `nanBuilders.recordConversations` is on unless the user set it to `false`
 * (#384). Non-boolean values fall back to the default.
 */
export function resolveRecordingEnabled(value: unknown): boolean {
  if (value === false) {
    return false;
  }
  return typeof value === "boolean" ? value : DEFAULT_RECORD_CONVERSATIONS;
}

export interface ConversationTurn {
  role: "user" | "assistant";
  text: string;
}

export interface ConversationSnapshot {
  modelId: string;
  timestamp: string;
  turns: ConversationTurn[];
}

/** Redacts sensitive patterns from text (API keys, tokens, secrets). */
export function redactSensitive(text: string): string {
  // Common API key patterns: sk-..., key-..., token patterns
  let redacted = text;
  // OpenAI/Anthropic-style keys: sk-... covers sk-, sk-proj- and sk-ant- prefixes (#396)
  redacted = redacted.replace(/sk-[a-zA-Z0-9_-]{20,}/g, "[REDACTED_API_KEY]");
  // GitHub tokens: classic (ghp_, gho_, ghu_, ghs_, ghr_) and fine-grained (github_pat_)
  redacted = redacted.replace(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, "[REDACTED_TOKEN]");
  redacted = redacted.replace(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, "[REDACTED_TOKEN]");
  // GitLab personal access tokens
  redacted = redacted.replace(/\bglpat-[A-Za-z0-9_-]{20,}\b/g, "[REDACTED_TOKEN]");
  // JWTs: eyJ<header>.<payload>.<signature> (three dot-separated segments)
  redacted = redacted.replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]");
  // Azure storage connection strings (#396): redact the whole string, including
  // AccountName and AccountKey, before the base64 rule can partially match it.
  redacted = redacted.replace(/DefaultEndpointsProtocol=[^\s"'`,)]+/gi, "[REDACTED_TOKEN]");
  // Base64-shaped secrets: long runs containing +, / or = padding. Pure
  // alphanumeric 40+ runs are covered by the generic rule below.
  // Single-pass form (#395): match the whole run first, then test the match
  // for a base64 special character in O(match length). The previous
  // `(?=[A-Za-z0-9+/]*[+/=])` lookahead rescanned the run at every start
  // position, making long runs quadratic. Match boundaries are identical
  // because the greedy {40,} consumes the whole contiguous run either way.
  redacted = redacted.replace(/[A-Za-z0-9+/]{40,}={0,2}/g, (match) =>
    /[+/=]/.test(match) ? "[REDACTED_TOKEN]" : match
  );
  // Generic long alphanumeric strings that look like keys (40+ chars)
  redacted = redacted.replace(/\b[a-zA-Z0-9]{40,}\b/g, "[REDACTED_TOKEN]");
  // Bearer tokens
  redacted = redacted.replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, "Bearer [REDACTED]");
  // Secret-adjacent key=value pairs (#396). Three rules (each skips values
  // that are already redaction markers, so earlier rules never double-mark):
  // 1. JSON-style quoted keys ("client_secret": "...") — the keyword must be
  //    followed by a quote, so prose colons never match here.
  // 2. Unquoted strict keywords with `:` or `=`.
  // 3. Generic keywords (secret, token) with `:` or `=`, but only when the
  //    value starts with a literal redaction marker (marker-trail guard
  //    below), so prose like "Latency token: 500ms" or "The secret: ..."
  //    is not mangled.
  const strictSecretKeys = "password|passwd|pwd|client_secret|api_?key|access_key|secret_key|private_key|access_token|auth_token";
  const markerSkip = "(?!['\"]?\\[REDACTED)";
  // Marker-trail guard (#449): markerSkip keeps bare `[REDACTED]` values
  // stable, but it also let a secret that follows a literal marker survive
  // (e.g. `password=[REDACTED] hunter2`). Collapse a secret-key value that
  // starts with a redaction marker and continues with extra content on the
  // SAME line — glued or space-separated, single- or multi-token — into a
  // single marker. Review fixes (#449): the separator is `[ \t]+` (never
  // crosses newlines), the trailing run consumes tokens up to a structural
  // delimiter (`,` `}` `"` `'` or end of line) so brackets like
  // `pass[word]` are covered too, and complete `[...]` groups are consumed
  // whole so chains of already-applied markers collapse cleanly.
  const markerTail =
    "(?:[^\\s\"',}\\]]+|(?:[ \\t]+(?:\\[[^\\]\\n]*\\]|[^\\n,}\\\"']+))+)";
  const markerValue = `\\[REDACTED(?:_[A-Z_]+)?\\]${markerTail}`;
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys}|secret|token)\\s*['"]\\s*[:=]\\s*['"]?${markerValue}`, "gi"),
    "$1=[REDACTED]"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys})\\s*[:=]\\s*['"]?${markerValue}`, "gi"),
    "$1=[REDACTED]"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(secret|token)\\s*[:=]\\s*['"]?${markerValue}`, "gi"),
    "$1=[REDACTED]"
  );
  // Full quoted-value rules (#430), applied before the partial rules below:
  // match the ENTIRE quoted string (spaces, commas, punctuation included) so
  // `"password": "hunter2 with space"` is not redacted only up to the first
  // space. The closing quote is preserved via $2 to keep output shape stable.
  const quotedValue = "(['\"])(?:\\\\.|(?!\\2)[^\\\\])*\\2";
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys}|secret|token)\\s*['"]\\s*[:=]\\s*${markerSkip}${quotedValue}`, "gi"),
    "$1=[REDACTED]$2"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys})\\s*[:=]\\s*${markerSkip}${quotedValue}`, "gi"),
    "$1=[REDACTED]$2"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(secret|token)\\s*=\\s*${markerSkip}${quotedValue}`, "gi"),
    "$1=[REDACTED]$2"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys}|secret|token)\\s*['"]\\s*[:=]\\s*${markerSkip}['"]?[^\\s"',}\\]]+`, "gi"),
    "$1=[REDACTED]"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(${strictSecretKeys})\\s*[:=]\\s*${markerSkip}['"]?[^\\s"',}\\]]+`, "gi"),
    "$1=[REDACTED]"
  );
  redacted = redacted.replace(
    new RegExp(`\\b(secret|token)\\s*=\\s*${markerSkip}['"]?[^\\s"',}\\]]+`, "gi"),
    "$1=[REDACTED]"
  );
  return redacted;
}

/** Formats a conversation snapshot as Markdown. */
export function formatConversationMarkdown(snapshot: ConversationSnapshot): string {
  const lines: string[] = [];
  lines.push(`# Chat Export`);
  lines.push("");
  lines.push(`**Model:** ${snapshot.modelId}`);
  lines.push(`**Exported:** ${snapshot.timestamp}`);
  lines.push("");
  lines.push("---");
  lines.push("");

  for (const turn of snapshot.turns) {
    const roleLabel = turn.role === "user" ? "User" : "Assistant";
    lines.push(`## ${roleLabel}`);
    lines.push("");
    lines.push(redactSensitive(turn.text));
    lines.push("");
  }

  lines.push("---");
  lines.push("");
  lines.push("*Exported by NaN Builders VS Code Extension*");
  return lines.join("\n");
}

/** Records the latest conversation for export. */
/** Escapes HTML special characters so conversation content can never inject markup (#471). */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Formats a conversation snapshot as a self-contained HTML document with
 * embedded styles (issue #471). All content is redacted via `redactSensitive`
 * and HTML-escaped before being written; the output references no external
 * resources (no CDN, no linked assets, no scripts).
 */
export function formatConversationHtml(snapshot: ConversationSnapshot): string {
  const style = `
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 48em; margin: 2em auto; padding: 0 1em; color: #1f2328; background: #ffffff; line-height: 1.6; }
    h1 { border-bottom: 1px solid #d0d7de; padding-bottom: 0.3em; }
    .meta { color: #57606a; font-size: 0.9em; }
    .turn { border: 1px solid #d0d7de; border-radius: 6px; padding: 0.8em 1em; margin: 0.8em 0; }
    .turn .role { font-weight: 600; margin-bottom: 0.4em; }
    .turn.user { background: #f6f8fa; }
    .turn.assistant { background: #ffffff; }
    pre { white-space: pre-wrap; word-wrap: break-word; margin: 0; font-family: ui-monospace, SFMono-Regular, Consolas, monospace; font-size: 0.9em; }
    footer { color: #57606a; font-size: 0.85em; margin-top: 2em; border-top: 1px solid #d0d7de; padding-top: 0.5em; }
  `;

  const turnBlocks = snapshot.turns
    .map((turn) => {
      const roleLabel = turn.role === "user" ? "User" : "Assistant";
      // Redact first, then escape: the HTML can never carry a secret, and the
      // escaped text can never carry markup.
      const safeText = escapeHtml(redactSensitive(turn.text));
      return [
        `<section class="turn ${escapeHtml(turn.role)}">`,
        `<div class="role">${escapeHtml(roleLabel)}</div>`,
        `<pre>${safeText}</pre>`,
        `</section>`,
      ].join("\n");
    })
    .join("\n");

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">",
    "<title>Chat Export</title>",
    `<style>${style}</style>`,
    "</head>",
    "<body>",
    "<h1>Chat Export</h1>",
    `<p class="meta">Model: ${escapeHtml(snapshot.modelId)}</p>`,
    `<p class="meta">Exported: ${escapeHtml(snapshot.timestamp)}</p>`,
    turnBlocks,
    "<footer>Exported by NaN Builders VS Code Extension</footer>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/** Records the latest conversation for export. */

export class ConversationRecorder {
  private latest: ConversationSnapshot | undefined;

  record(modelId: string, turns: ConversationTurn[]): void {
    this.latest = {
      modelId,
      timestamp: new Date().toISOString(),
      turns,
    };
  }

  getLatest(): ConversationSnapshot | undefined {
    return this.latest;
  }

  clear(): void {
    this.latest = undefined;
  }
}