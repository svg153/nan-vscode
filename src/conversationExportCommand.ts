import type * as vscode from "vscode";
import {
  formatConversationHtml,
  formatConversationMarkdown,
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
  showSaveDialog(dialog: ConversationExportDialog): Thenable<vscode.Uri | undefined>;
  writeFile(uri: vscode.Uri, data: Uint8Array): Thenable<void>;
  showWarningMessage(message: string): void;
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

/**
 * Shared body of `nanBuilders.exportConversation` and
 * `nanBuilders.exportConversationHtml`: warn when there is nothing to export,
 * ask for a destination, write the formatted file and confirm the path.
 */
export async function exportConversation(
  host: ConversationExportHost,
  format: ConversationExportFormat,
): Promise<ConversationExportResult> {
  const snapshot = host.getLatestConversation();
  if (!snapshot) {
    host.showWarningMessage("No conversation to export yet. Start a chat first.");
    return "empty";
  }
  const uri = await host.showSaveDialog({
    defaultFileName: `conversation-${format.now()}.${format.extension}`,
    filterName: format.filterName,
    extension: format.extension,
    saveLabel: format.saveLabel,
  });
  if (!uri) {
    return "cancelled";
  }
  await host.writeFile(uri, Buffer.from(format.format(snapshot), "utf-8"));
  host.showInformationMessage(`Conversation exported to ${uri.fsPath}`);
  return "exported";
}
