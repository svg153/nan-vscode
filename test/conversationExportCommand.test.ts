import assert from "node:assert/strict";
import test from "node:test";
import type * as vscode from "vscode";
import {
  ENABLE_RECORDING_ACTION,
  HTML_EXPORT,
  MARKDOWN_EXPORT,
  describeConversation,
  exportConversation,
  type ConversationExportDialog,
  type ConversationExportHost,
} from "../src/conversationExportCommand";
import type { ConversationSnapshot } from "../src/conversationExport";

const SNAPSHOT: ConversationSnapshot = {
  modelId: "nan/claude-sonnet-4-5-20250422",
  timestamp: "2025-06-15T12:00:00.000Z",
  turns: [{ role: "user", text: "My key is sk-proj-abc12345678901234567890abcdefghij" }],
};

const TARGET = { fsPath: "C:/out/conversation.html" } as vscode.Uri;

function makeHost(options: {
  snapshot?: ConversationSnapshot;
  saves?: boolean;
  recording?: boolean;
  warningChoice?: string;
}): {
  host: ConversationExportHost;
  dialogs: ConversationExportDialog[];
  writes: Array<{ uri: vscode.Uri; text: string }>;
  warnings: string[];
  infos: string[];
  enabled: boolean[];
} {
  const dialogs: ConversationExportDialog[] = [];
  const writes: Array<{ uri: vscode.Uri; text: string }> = [];
  const warnings: string[] = [];
  const infos: string[] = [];
  const enabled: boolean[] = [];
  const host: ConversationExportHost = {
    getLatestConversation: () => options.snapshot,
    ...(options.recording === undefined
      ? {}
      : {
          recordingEnabled: () => options.recording === true,
          enableRecording: () => {
            enabled.push(true);
            return Promise.resolve();
          },
        }),
    showSaveDialog: (dialog) => {
      dialogs.push(dialog);
      return Promise.resolve(options.saves === false ? undefined : TARGET);
    },
    writeFile: (uri, data) => {
      writes.push({ uri, text: Buffer.from(data).toString("utf-8") });
      return Promise.resolve();
    },
    showWarningMessage: (message: string, ...actions: string[]) => {
      warnings.push(message);
      return Promise.resolve(
        options.warningChoice !== undefined && actions.includes(options.warningChoice)
          ? options.warningChoice
          : undefined,
      );
    },
    showInformationMessage: (message) => {
      infos.push(message);
    },
  };
  return { host, dialogs, writes, warnings, infos, enabled };
}

test("exportConversationHtml writes the rendered HTML and confirms the path", async () => {
  const format = { ...HTML_EXPORT, now: () => 1_750_000_000_000 };
  const { host, dialogs, writes, infos } = makeHost({ snapshot: SNAPSHOT });

  assert.equal(await exportConversation(host, format), "exported");

  assert.deepEqual(dialogs, [
    {
      defaultFileName: "conversation-1750000000000-my-key-is-redacted-api-key.html",
      filterName: "HTML",
      extension: "html",
      saveLabel: "Export",
    },
  ]);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].uri, TARGET);
  assert.match(writes[0].text, /^<!DOCTYPE html>/);
  assert.match(writes[0].text, /<footer>Exported by NaN Builders VS Code Extension<\/footer>/);
  assert.equal(writes[0].text.includes("sk-proj-"), false, "the written file must be redacted");
  assert.deepEqual(infos, [`Exported ${describeConversation(SNAPSHOT)} to ${TARGET.fsPath}`]);
  assert.equal(infos[0].includes("sk-proj-abc12345678901234567890abcdefghij"), false, "the toast must not leak the key");
});

test("exportConversation writes Markdown with its own dialog descriptor", async () => {
  const { host, dialogs, writes } = makeHost({ snapshot: SNAPSHOT });

  assert.equal(await exportConversation(host, MARKDOWN_EXPORT), "exported");

  assert.equal(dialogs[0].filterName, "Markdown");
  assert.equal(dialogs[0].extension, "md");
  assert.match(dialogs[0].defaultFileName, /^conversation-\d+-my-key-is-redacted-api-key\.md$/);
  assert.match(writes[0].text, /^# Chat Export/);
});

test("exportConversation warns and writes nothing when no conversation is recorded", async () => {
  const { host, dialogs, writes, warnings, infos } = makeHost({ snapshot: undefined });

  assert.equal(await exportConversation(host, HTML_EXPORT), "empty");

  assert.deepEqual(warnings, ["No conversation to export yet. Start a chat first."]);
  assert.deepEqual(dialogs, []);
  assert.deepEqual(writes, []);
  assert.deepEqual(infos, []);
});

test("exportConversation stops at a cancelled save dialog", async () => {
  const { host, writes, warnings, infos } = makeHost({ snapshot: SNAPSHOT, saves: false });

  assert.equal(await exportConversation(host, HTML_EXPORT), "cancelled");

  assert.deepEqual(writes, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(infos, []);
});

test("the empty state names the recording setting when it is off (#551)", async () => {
  const { host, warnings, enabled } = makeHost({
    snapshot: undefined,
    recording: false,
    warningChoice: ENABLE_RECORDING_ACTION,
  });

  assert.equal(await exportConversation(host, MARKDOWN_EXPORT), "empty");
  assert.match(warnings[0], /nanBuilders\.recordConversations/);
  assert.equal(warnings[0].includes("Start a chat first"), false);
  assert.deepEqual(enabled, [true], "accepting the action turns recording on");
});

test("the empty state keeps the start-a-chat wording when recording is on (#551)", async () => {
  const { host, warnings, enabled } = makeHost({ snapshot: undefined, recording: true });

  assert.equal(await exportConversation(host, MARKDOWN_EXPORT), "empty");
  assert.match(warnings[0], /Start a chat first/);
  assert.deepEqual(enabled, []);
});
