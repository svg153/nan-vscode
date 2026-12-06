/**
 * Conversation export to Markdown (issue #347).
 *
 * Records the latest chat conversation and exports it to a Markdown file
 * via a save dialog. Sensitive data (API keys, tokens) is redacted.
 */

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
  // OpenAI-style keys: sk-[a-zA-Z0-9]{20,}
  redacted = redacted.replace(/sk-[a-zA-Z0-9_-]{20,}/g, "[REDACTED_API_KEY]");
  // Generic long alphanumeric strings that look like keys (40+ chars)
  redacted = redacted.replace(/\b[a-zA-Z0-9]{40,}\b/g, "[REDACTED_TOKEN]");
  // Bearer tokens
  redacted = redacted.replace(/Bearer\s+[a-zA-Z0-9._-]+/gi, "Bearer [REDACTED]");
  // Password-like patterns
  redacted = redacted.replace(/(password|passwd|pwd)\s*[:=]\s*\S+/gi, "$1=[REDACTED]");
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