import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";

import { clearAuditEvents, recordAuditEvent } from "../src/auditEvents";

/**
 * End-to-end coverage for the round-10 command handlers (issue #432).
 *
 * Like the activation smoke suite, this loads the compiled extension against
 * a recording `"vscode"` mock, activates it once, and then *invokes the real
 * registered command handlers*:
 *
 * - `nanBuilders.searchExportedConversations` (#417): finds Markdown files,
 *   filters them through the picker, honours the `exportDirectory` setting
 *   (`isUnderDirectory` wiring), warns on an empty workspace, and opens the
 *   selected file with `vscode.open`.
 * - `nanBuilders.showAuditEvents` (#416): shows the buffered MCP audit events
 *   as Quick Pick rows (labels and counts only) or the "no events" message.
 * - `nanBuilders.exportDiagnosticsBundle` (#420): builds the sanitized bundle,
 *   saves it through the file dialog, and redacts token material from the
 *   diagnostics log; cancelling the dialog writes nothing.
 */

interface RegisteredCommand {
  id: string;
  handler: (...args: unknown[]) => unknown;
}

interface FakeUri {
  fsPath: string;
  toString(): string;
}

interface QuickPickMock {
  title: string;
  placeholder: string;
  items: Array<{ label: string; description?: string; detail?: string }>;
  buttons: unknown[];
  busy: boolean;
  selectedItems: Array<{ label: string; description?: string; detail?: string }>;
  shown: number;
  hidden: number;
  onDidAccept(listener: () => void): { dispose(): void };
  onDidHide(listener: () => void): { dispose(): void };
  onDidTriggerButton(listener: (button: unknown) => void): { dispose(): void };
  onDidChangeValue(listener: (value: string) => void): { dispose(): void };
  fireValueChange(value: string): void;
  fireAccept(): void;
  show(): void;
  hide(): void;
  dispose(): void;
}

interface CommandHarness {
  vscode: Record<string, unknown>;
  registeredCommands: RegisteredCommand[];
  /** Markdown files returned by workspace.findFiles, keyed by fsPath. */
  files: Map<string, Uint8Array | undefined>;
  /** exportDirectory override for the nanBuilders section ("" = unset). */
  exportDirectory: string;
  quickPicks: QuickPickMock[];
  informationMessages: string[];
  warningMessages: string[];
  errorMessages: string[];
  executedCommands: Array<{ id: string; args: unknown[] }>;
  writtenFiles: Array<{ uri: FakeUri; bytes: Uint8Array }>;
  /** Return value of the next window.showSaveDialog call; undefined = cancel. */
  saveDialogResult: FakeUri | undefined;
  saveDialogCalls: number;
  resetSaveDialog(): void;
}

function disposable(): { dispose(): void } {
  return { dispose: () => {} };
}

function uri(fsPath: string): FakeUri {
  return { fsPath, toString: () => fsPath };
}

function createQuickPick(): QuickPickMock {
  const acceptListeners: Array<() => void> = [];
  const hideListeners: Array<() => void> = [];
  const valueListeners: Array<(value: string) => void> = [];
  const pick: QuickPickMock = {
    title: "",
    placeholder: "",
    items: [],
    buttons: [],
    busy: false,
    selectedItems: [],
    shown: 0,
    hidden: 0,
    onDidAccept: (listener) => {
      acceptListeners.push(listener);
      return disposable();
    },
    onDidHide: (listener) => {
      hideListeners.push(listener);
      return disposable();
    },
    onDidTriggerButton: () => disposable(),
    onDidChangeValue: (listener) => {
      valueListeners.push(listener);
      return disposable();
    },
    fireValueChange(value) {
      for (const listener of valueListeners) listener(value);
    },
    fireAccept() {
      for (const listener of acceptListeners) listener();
    },
    show() {
      pick.shown += 1;
    },
    hide() {
      pick.hidden += 1;
      for (const listener of hideListeners) listener();
    },
    dispose() {},
  };
  return pick;
}

function createHarness(): CommandHarness {
  const registeredCommands: RegisteredCommand[] = [];
  const quickPicks: QuickPickMock[] = [];
  const informationMessages: string[] = [];
  const warningMessages: string[] = [];
  const errorMessages: string[] = [];
  const executedCommands: Array<{ id: string; args: unknown[] }> = [];
  const writtenFiles: Array<{ uri: FakeUri; bytes: Uint8Array }> = [];
  const saveDialogState = { result: undefined as FakeUri | undefined, calls: 0 };
  // Closures below read this lazily; it is assigned once `harness` exists.
  let harnessRef: CommandHarness | undefined;

  class ThemeIcon {
    constructor(readonly id: string) {}
  }
  class ThemeColor {
    constructor(readonly id: string) {}
  }
  class MarkdownString {
    supportThemeIcons = false;
    value = "";
    appendMarkdown(value: string): MarkdownString {
      this.value += value;
      return this;
    }
    appendText(value: string): MarkdownString {
      this.value += value;
      return this;
    }
  }
  class Range {
    constructor(
      readonly start: unknown,
      readonly end: unknown,
    ) {}
  }
  class EventEmitter<T> {
    private listeners: Array<(value: T) => void> = [];
    readonly event = (listener: (value: T) => void): { dispose(): void } => {
      this.listeners.push(listener);
      return disposable();
    };
    fire(value: T): void {
      for (const listener of this.listeners) listener(value);
    }
    dispose(): void {
      this.listeners = [];
    }
  }
  class CancellationTokenSource {
    readonly token = {
      isCancellationRequested: false,
      onCancellationRequested: () => disposable(),
    };
    cancel(): void {}
    dispose(): void {}
  }

  const workspace = {
    getConfiguration: (_section?: string) => ({
      get: <T,>(key: string, defaultValue?: T): T | undefined => {
        if (key === "exportDirectory") {
          return (harnessRef?.exportDirectory ?? "") as T;
        }
        return defaultValue;
      },
      update: async (_key: string, _value: unknown): Promise<void> => {},
      inspect: (_key: string) => undefined,
    }),
    onDidChangeConfiguration: (_listener: (event: unknown) => void) => disposable(),
    openTextDocument: async (_content: unknown) => ({}),
    findFiles: async (_glob: string) => {
      return Array.from(harnessRef?.files.keys() ?? [], (fsPath) => uri(fsPath));
    },
    fs: {
      readFile: async (target: FakeUri) => {
        const bytes = harnessRef?.files.get(target.fsPath);
        if (bytes === undefined) {
          throw new Error(`ENOENT: ${target.fsPath}`);
        }
        return bytes;
      },
      writeFile: async (target: FakeUri, bytes: Uint8Array) => {
        writtenFiles.push({ uri: target, bytes });
      },
    },
  };

  const window = {
    createStatusBarItem: () => ({
      text: "",
      tooltip: undefined,
      backgroundColor: undefined,
      shown: 0,
      hidden: 0,
      dispose: () => {},
      show: () => {},
      hide: () => {},
    }),
    createOutputChannel: () => ({
      append: (_value: string) => {},
      appendLine: (_value: string) => {},
      clear: () => {},
      show: () => {},
      hide: () => {},
      dispose: () => {},
    }),
    createQuickPick: () => {
      const pick = createQuickPick();
      quickPicks.push(pick);
      return pick;
    },
    showInformationMessage: async (message: string) => {
      informationMessages.push(message);
      return undefined;
    },
    showWarningMessage: async (message: string) => {
      warningMessages.push(message);
      return undefined;
    },
    showErrorMessage: async (message: string) => {
      errorMessages.push(message);
      return undefined;
    },
    showQuickPick: async (_items: unknown) => undefined,
    showInputBox: async (_options: unknown) => undefined,
    showTextDocument: async (_document: unknown) => true,
    showSaveDialog: async (_options: unknown) => {
      saveDialogState.calls += 1;
      return saveDialogState.result;
    },
  };

  const vscode: Record<string, unknown> = {
    version: "1.99.0-test",
    ExtensionMode: { Development: 0, Production: 1, Test: 2 },
    StatusBarAlignment: { Left: 0, Right: 1 },
    ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3 },
    QuickPickItemKind: { Separator: -1, Default: 0 },
    InlineCompletionTriggerKind: { Invoke: 0, Automatic: 1 },
    LanguageModelChatMessageRole: { User: 1, Assistant: 2, System: 3 },
    LanguageModelChatToolMode: { Auto: 0, Required: 1 },
    ThemeIcon,
    ThemeColor,
    MarkdownString,
    Range,
    EventEmitter,
    CancellationTokenSource,
    Uri: {
      parse: (value: string) => uri(value),
      file: (value: string) => uri(value),
    },
    workspace,
    window,
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        registeredCommands.push({ id, handler });
        return disposable();
      },
      executeCommand: async (id: string, ...args: unknown[]) => {
        executedCommands.push({ id, args });
        return undefined;
      },
    },
    languages: {
      registerInlineCompletionItemProvider: () => disposable(),
    },
    lm: {
      registerLanguageModelChatProvider: () => disposable(),
      selectChatModels: async (_filter: unknown) => [],
    },
    env: {
      remoteName: undefined,
      clipboard: { writeText: async (_value: string) => {} },
      openExternal: async (_target: unknown) => true,
    },
    extensions: {
      getExtension: (_extensionId: string) => undefined,
    },
  };

  const harness: CommandHarness = {
    vscode,
    registeredCommands,
    files: new Map(),
    exportDirectory: "",
    quickPicks,
    informationMessages,
    warningMessages,
    errorMessages,
    executedCommands,
    writtenFiles,
    get saveDialogResult() {
      return saveDialogState.result;
    },
    set saveDialogResult(value) {
      saveDialogState.result = value;
    },
    get saveDialogCalls() {
      return saveDialogState.calls;
    },
    resetSaveDialog() {
      saveDialogState.calls = 0;
      saveDialogState.result = undefined;
    },
  };
  harnessRef = harness;
  return harness;
}

type ResolveFilename = (request: string, parent: unknown, isMain?: boolean, options?: unknown) => string;

/** Redirects every `require("vscode")` to the in-memory mock until restored. */
function installVscodeMock(vscodeMock: Record<string, unknown>): () => void {
  const nodeModule = require("node:module") as Record<string, unknown>;
  const cache = nodeModule["_cache"] as Record<string, unknown>;
  const originalResolve = nodeModule["_resolveFilename"] as ResolveFilename;
  nodeModule["_resolveFilename"] = function (request: string, ...rest: unknown[]): string {
    if (request === "vscode") {
      return "vscode";
    }
    return originalResolve.call(this, request, ...(rest as [unknown, boolean?, unknown?]));
  };
  cache["vscode"] = {
    id: "vscode",
    filename: "vscode",
    path: "",
    loaded: true,
    exports: vscodeMock,
    children: [],
    paths: [],
  };
  return () => {
    nodeModule["_resolveFilename"] = originalResolve;
    delete cache["vscode"];
  };
}

function createMockContext(logDirectory: string): Record<string, unknown> {
  return {
    subscriptions: [],
    globalState: {
      get: (_key: string, defaultValue?: unknown) => defaultValue,
      update: async (_key: string, _value: unknown) => true,
      keys: () => [],
      setKeysForSync: () => {},
    },
    workspaceState: {
      get: (_key: string, defaultValue?: unknown) => defaultValue,
      update: async (_key: string, _value: unknown) => true,
      keys: () => [],
      setKeysForSync: () => {},
    },
    secrets: {
      get: async (_key: string) => undefined,
      store: async (_key: string, _value: string) => {},
      delete: async (_key: string) => {},
      keys: async () => [],
      onDidChange: (_listener: unknown) => disposable(),
    },
    extensionUri: { fsPath: process.cwd(), toString: () => process.cwd() },
    extensionPath: process.cwd(),
    logUri: { fsPath: logDirectory, toString: () => logDirectory },
    extensionMode: 1,
    extension: {
      packageJSON: { version: "0.0.0-test" },
      extensionPath: process.cwd(),
    },
  };
}

describe("round-10 command handlers end-to-end", () => {
  let harness: CommandHarness;
  let logDirectory: string;
  const encoder = new TextEncoder();

  function command(id: string): RegisteredCommand {
    const entry = harness.registeredCommands.find((candidate) => candidate.id === id);
    assert.ok(entry, `expected command "${id}" to be registered`);
    return entry;
  }

  before(async () => {
    harness = createHarness();
    logDirectory = await mkdtemp(join(tmpdir(), "nan-activation-commands-"));
    const context = createMockContext(logDirectory);
    const restore = installVscodeMock(harness.vscode);
    try {
      const extension = require("../src/extension") as { activate(context: unknown): unknown };
      extension.activate(context);
    } finally {
      restore();
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  });

  after(async () => {
    await rm(logDirectory, { recursive: true, force: true });
  });

  beforeEach(() => {
    harness.files.clear();
    harness.exportDirectory = "";
    harness.quickPicks.length = 0;
    harness.informationMessages.length = 0;
    harness.warningMessages.length = 0;
    harness.errorMessages.length = 0;
    harness.executedCommands.length = 0;
    harness.writtenFiles.length = 0;
    harness.resetSaveDialog();
    clearAuditEvents();
  });

  describe("nanBuilders.searchExportedConversations", () => {
    test("finds exported Markdown files and filters them live", async () => {
      harness.files.set("/ws/exported/2026-11-01-refactor-auth.md", encoder.encode("# Auth refactor\n\nDiscussed the login flow."));
      harness.files.set("/ws/exported/notes/2026-11-05-debug-latency.md", encoder.encode("# Debug latency\n\nStream timing notes."));

      await command("nanBuilders.searchExportedConversations").handler();

      assert.equal(harness.quickPicks.length, 1);
      const pick = harness.quickPicks[0]!;
      assert.equal(pick.shown, 1);
      assert.equal(pick.title, "Search exported conversations");
      assert.equal(pick.items.length, 2);
      assert.deepEqual(
        pick.items.map((item) => item.label).sort(),
        ["2026-11-01-refactor-auth.md", "2026-11-05-debug-latency.md"],
      );
      assert.ok(pick.items.every((item) => (item.description ?? "").startsWith("/ws/exported")));

      // Live filtering: only the latency conversation matches.
      pick.fireValueChange("latency");
      assert.equal(pick.items.length, 1);
      assert.equal(pick.items[0]?.label, "2026-11-05-debug-latency.md");
      assert.equal(pick.items[0]?.description, "/ws/exported/notes");

      // A query with no match keeps the picker open with the empty hint.
      pick.fireValueChange("zzz-no-match");
      assert.equal(pick.items.length, 0);
      assert.equal(pick.placeholder, "No exported conversations match.");
    });

    test("opens the selected conversation with vscode.open", async () => {
      harness.files.set("/ws/exported/chat.md", encoder.encode("# Chat export"));
      await command("nanBuilders.searchExportedConversations").handler();
      const pick = harness.quickPicks[0]!;
      pick.selectedItems = [pick.items[0]!];
      pick.fireAccept();
      assert.equal(pick.hidden, 1);
      assert.equal(harness.executedCommands.length, 1);
      assert.equal(harness.executedCommands[0]?.id, "vscode.open");
      const opened = harness.executedCommands[0]?.args[0] as FakeUri;
      assert.equal(opened.fsPath, "/ws/exported/chat.md");
    });

    test("restricts results to the configured export directory", async () => {
      harness.exportDirectory = "exported";
      harness.files.set("/ws/exported/inside.md", encoder.encode("# Inside export dir"));
      harness.files.set("/ws/other/outside.md", encoder.encode("# Outside export dir"));

      await command("nanBuilders.searchExportedConversations").handler();

      const pick = harness.quickPicks[0]!;
      assert.equal(pick.items.length, 1);
      assert.equal(pick.items[0]?.label, "inside.md");
    });

    test("warns and returns without throwing on an empty workspace", async () => {
      await command("nanBuilders.searchExportedConversations").handler();
      assert.equal(harness.quickPicks.length, 0);
      assert.equal(harness.warningMessages.length, 1);
      assert.match(harness.warningMessages[0]!, /no exported Markdown conversations found under the workspace/);
    });
  });

  describe("nanBuilders.showAuditEvents", () => {
    test("shows the no-events message when the buffer is empty", async () => {
      await command("nanBuilders.showAuditEvents").handler();
      assert.equal(harness.quickPicks.length, 0);
      assert.deepEqual(harness.informationMessages, ["No MCP audit events recorded yet."]);
    });

    test("lists buffered audit events as label/count rows", async () => {
      recordAuditEvent("mcp.resolve.start");
      recordAuditEvent("mcp.resolve.start");
      recordAuditEvent("secretStoreMissing");

      await command("nanBuilders.showAuditEvents").handler();

      assert.equal(harness.quickPicks.length, 1);
      const pick = harness.quickPicks[0]!;
      assert.equal(pick.title, "MCP Audit Events");
      assert.equal(pick.items.length, 2);
      assert.deepEqual(
        pick.items.map((item) => item.label),
        ["mcp.resolve.start", "secretStoreMissing"],
      );
      assert.equal(pick.items[0]?.detail, "count: 2");
      assert.ok(typeof pick.items[0]?.description === "string" && pick.items[0]?.description.length > 0);
    });
  });

  describe("nanBuilders.exportDiagnosticsBundle", () => {
    test("writes the sanitized bundle and confirms the save", async () => {
      // A diagnostics log with token material that must never reach the file.
      await writeFile(
        join(logDirectory, "nan-vscode-diagnostics.log"),
        "2026-11-01 error: upstream 401 Bearer sk-supersecrettoken123\n",
        "utf8",
      );
      harness.saveDialogResult = uri(join(logDirectory, "bundle.txt"));

      await command("nanBuilders.exportDiagnosticsBundle").handler();

      assert.equal(harness.writtenFiles.length, 1);
      const written = harness.writtenFiles[0]!;
      const bundle = new TextDecoder().decode(written.bytes);
      assert.match(bundle, /^# NaN Builders diagnostics bundle/);
      assert.match(bundle, /- Extension: 0\.0\.0-test/);
      assert.match(bundle, /## Settings \(allowlisted, non-secret\)/);
      assert.match(bundle, /## Diagnostics log \(sanitized\)/);
      assert.doesNotMatch(bundle, /sk-supersecrettoken123/);
      assert.match(bundle, /\*{6}/);
      assert.deepEqual(harness.informationMessages, ["NaN Builders diagnostics bundle saved."]);
      assert.deepEqual(harness.errorMessages, []);
    });

    test("writes nothing when the save dialog is cancelled", async () => {
      harness.saveDialogResult = undefined;

      await command("nanBuilders.exportDiagnosticsBundle").handler();

      assert.equal(harness.saveDialogCalls, 1);
      assert.equal(harness.writtenFiles.length, 0);
      assert.deepEqual(harness.informationMessages, []);
    });
  });
});