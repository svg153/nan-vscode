import type * as vscode from "vscode";
import {
  formatConversationHtml,
  formatConversationJsonl,
  formatConversationMarkdown,
  redactSensitive,
  type ConversationSnapshot,
} from "./conversationExport";

/** Save-dialog inputs, kept host-agnostic so the flow is testable. */
export interface ConversationExportDialog {
  defaultFileName: string;
  filterName: string;
  extension: string;
  saveLabel: string;
}

/** Side effects the export commands need; injected so the flows are testable. */
export interface ConversationExportHost {
  getLatestConversation(): ConversationSnapshot | undefined;
  /** `nanBuilders.recordConversations`; enables the actionable empty state (#551). */
  recordingEnabled?(): boolean;
  /** Applies the recording setting when the user accepts the empty-state action. */
  enableRecording?(): Thenable<void>;
  showSaveDialog(dialog: ConversationExportDialog): Thenable<vscode.Uri | undefined>;
  writeFile(uri: vscode.Uri, data: Uint8Array): Thenable<void>;
  showWarningMessage(message: string, ...actions: string[]): Thenable<string | undefined>;
  showInformationMessage(message: string): void;
}

/** One export flavour: file extension, dialog labels and the formatter. */
export interface ConversationExportFormat {
  extension: string;
  filterName: string;
  saveLabel: string;
  format(snapshot: ConversationSnapshot): string;
  now(): number;
}

export type ConversationExportResult = "exported" | "empty" | "cancelled";

export const MARKDOWN_EXPORT: ConversationExportFormat = {
  extension: "md",
  filterName: "Markdown",
  saveLabel: "Export",
  format: formatConversationMarkdown,
  now: Date.now,
};

export const HTML_EXPORT: ConversationExportFormat = {
  extension: "html",
  filterName: "HTML",
  saveLabel: "Export",
  format: formatConversationHtml,
  now: Date.now,
};

/** Structured sidecar for tooling (#556); same redaction as the rendered exports. */
export const JSONL_EXPORT: ConversationExportFormat = {
  extension: "jsonl",
  filterName: "JSON Lines",
  saveLabel: "Export",
  format: formatConversationJsonl,
  now: Date.now,
};

/** Action offered when recording is what blocks the export (#551). */
export const ENABLE_RECORDING_ACTION = "Turn on recording";

/** The opening user message, used to describe and name the exported chat (#551). */
function firstUserText(snapshot: ConversationSnapshot): string {
  const raw = snapshot.turns.find((turn) => turn.role === "user")?.text ?? "";
  // The description reaches a toast and a filename, so it must go through the
  // same redaction as the exported file (#551).
  return redactSensitive(raw);
}

/** Short description of the conversation being exported (#551). */
export function describeConversation(snapshot: ConversationSnapshot): string {
  const opening = firstUserText(snapshot).replace(/\s+/g, " ").trim().slice(0, 40);
  return opening ? `${snapshot.modelId} · "${opening}"` : snapshot.modelId;
}

/** Filename-safe slug for the conversation, so the saved file names its chat (#551). */
function conversationSlug(snapshot: ConversationSnapshot): string {
  const slug = firstUserText(snapshot)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  return slug ? `-${slug}` : "";
}

/**
 * Shared body of `nanBuilders.exportConversation` and
 * `nanBuilders.exportConversationHtml`: warn when there is nothing to export,
 * ask for a destination, write the formatted file and confirm which
 * conversation reached which path.
 */
export async function exportConversation(
  host: ConversationExportHost,
  format: ConversationExportFormat,
): Promise<ConversationExportResult> {
  const snapshot = host.getLatestConversation();
  if (!snapshot) {
    // Name the setting that actually blocks the export instead of telling a
    // user who has been chatting all afternoon to "start a chat first" (#551).
    if (host.recordingEnabled?.() === false) {
      const message =
        "Conversation recording is off, so there is nothing to export. " +
        "Turn on 'nanBuilders.recordConversations' and chat again.";
      const choice = await host.showWarningMessage(message, ENABLE_RECORDING_ACTION);
      if (choice === ENABLE_RECORDING_ACTION && host.enableRecording) {
        await host.enableRecording();
        host.showInformationMessage("NaN Builders will record your next conversation.");
      }
      return "empty";
    }
    host.showWarningMessage("No conversation to export yet. Start a chat first.");
    return "empty";
  }
  const uri = await host.showSaveDialog({
    defaultFileName: `conversation-${format.now()}${conversationSlug(snapshot)}.${format.extension}`,
    filterName: format.filterName,
    extension: format.extension,
    saveLabel: format.saveLabel,
  });
  if (!uri) {
    return "cancelled";
  }
  await host.writeFile(uri, Buffer.from(format.format(snapshot), "utf-8"));
  // Identify which chat was written: only the latest snapshot is recorded, so
  // with two chats open the toast is the only way to tell them apart (#551).
  host.showInformationMessage(`Exported ${describeConversation(snapshot)} to ${uri.fsPath}`);
  return "exported";
}
