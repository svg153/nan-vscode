import assert from "node:assert/strict";
import test from "node:test";

/**
 * Activation smoke test (#358).
 *
 * The compiled extension is CommonJS and does `import * as vscode from "vscode"`,
 * which only resolves inside a real VS Code host. This test intercepts the
 * `"vscode"` module request (Module._resolveFilename + require.cache injection)
 * and loads `out/src/extension.js` against a recording mock, then asserts that
 * `activate()` completes without throwing and performs its core registrations:
 * the language model chat provider, the command palette commands, and the usage
 * status bar item. Inline completions and diagnostics output channels are
 * intentionally out of scope (opt-in settings, fragile surfaces).
 */

interface RegisteredCommand {
  id: string;
  handler: (...args: unknown[]) => unknown;
}

interface RegisteredProvider {
  vendor: string;
  provider: unknown;
}

interface RegisteredMcpProvider {
  providerId: string;
  provider: unknown;
}

interface StatusBarItemMock {
  command?: string;
  text: string;
  tooltip: unknown;
  backgroundColor: unknown;
  shown: number;
  hidden: number;
  show(): void;
  hide(): void;
  dispose(): void;
}

interface VscodeHarness {
  vscode: Record<string, unknown>;
  registeredCommands: RegisteredCommand[];
  registeredProviders: RegisteredProvider[];
  registeredMcpProviders: RegisteredMcpProvider[];
  statusBarItems: StatusBarItemMock[];
}

function disposable(): { dispose(): void } {
  return { dispose: () => {} };
}

function createVscodeHarness(): VscodeHarness {
  const registeredCommands: RegisteredCommand[] = [];
  const registeredProviders: RegisteredProvider[] = [];
  const registeredMcpProviders: RegisteredMcpProvider[] = [];
  const statusBarItems: StatusBarItemMock[] = [];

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
      // Every setting falls back to its shipped default: diagnostics off,
      // status bar on, no completion model, no profiles, no API key.
      get: <T,>(key: string, defaultValue?: T): T | undefined => defaultValue,
      update: async (_key: string, _value: unknown): Promise<void> => {},
      inspect: (_key: string) => undefined,
    }),
    onDidChangeConfiguration: (_listener: (event: unknown) => void) => disposable(),
    openTextDocument: async (_content: unknown) => ({}),
  };

  const window = {
    createStatusBarItem: (_alignment: number, _priority: number): StatusBarItemMock => {
      const item: StatusBarItemMock = {
        text: "",
        tooltip: undefined,
        backgroundColor: undefined,
        shown: 0,
        hidden: 0,
        dispose: () => {},
        show() {
          item.shown += 1;
        },
        hide() {
          item.hidden += 1;
        },
      };
      statusBarItems.push(item);
      return item;
    },
    createOutputChannel: (_name: string, _language?: string) => ({
      append: (_value: string) => {},
      appendLine: (_value: string) => {},
      clear: () => {},
      show: () => {},
      hide: () => {},
      dispose: () => {},
    }),
    createQuickPick: () => ({
      title: "",
      placeholder: "",
      items: [],
      buttons: [],
      busy: false,
      onDidTriggerButton: () => disposable(),
      onDidAccept: () => disposable(),
      onDidHide: () => disposable(),
      show: () => {},
      hide: () => {},
      dispose: () => {},
    }),
    showInformationMessage: async (_message: string) => undefined,
    showWarningMessage: async (_message: string) => undefined,
    showErrorMessage: async (_message: string) => undefined,
    showQuickPick: async (_items: unknown) => undefined,
    showInputBox: async (_options: unknown) => undefined,
    showTextDocument: async (_document: unknown) => true,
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
      parse: (value: string) => ({
        fsPath: value,
        toString: () => value,
      }),
    },
    workspace,
    window,
    commands: {
      registerCommand: (id: string, handler: (...args: unknown[]) => unknown) => {
        registeredCommands.push({ id, handler });
        return disposable();
      },
      executeCommand: async (_id: string) => undefined,
    },
    languages: {
      registerInlineCompletionItemProvider: (_selector: unknown, _provider: unknown) => disposable(),
    },
    lm: {
      registerLanguageModelChatProvider: (vendor: string, provider: unknown) => {
        registeredProviders.push({ vendor, provider });
        return disposable();
      },
      registerMcpServerDefinitionProvider: (providerId: string, provider: unknown) => {
        registeredMcpProviders.push({ providerId, provider });
        return disposable();
      },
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

  return { vscode, registeredCommands, registeredProviders, registeredMcpProviders, statusBarItems };
}

type ResolveFilename = (request: string, parent: unknown, isMain?: boolean, options?: unknown) => string;

/**
 * Redirects every `require("vscode")` to the in-memory mock for as long as the
 * returned restore function has not been called. Node's module internals are
 * private, so they are accessed through bracket notation on a loose record.
 */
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

interface ActivationHarness {
  harness: VscodeHarness;
  result: unknown;
  subscriptions: Array<{ dispose(): void }>;
}

const EXPECTED_COMMANDS = [
  "nanBuilders.manage",
  "nanBuilders.refreshModels",
  "nanBuilders.testConnection",
  "nanBuilders.showModels",
  "nanBuilders.showDiagnostics",
  "nanBuilders.copyDiagnostics",
  "nanBuilders.setReasoningEffort",
  "nanBuilders.setCompletionModel",
  "nanBuilders.switchProfile",
  "nanBuilders.showUsage",
];

function createMockContext(): Record<string, unknown> {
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
    logUri: { fsPath: process.cwd(), toString: () => process.cwd() },
    // Production (1): exercises the real activation path. No API key is
    // configured in the mock, so model discovery returns [] and the
    // vendor-conflict check and initial usage refresh settle without network.
    extensionMode: 1,
    extension: {
      packageJSON: { version: "0.0.0-test" },
      extensionPath: process.cwd(),
    },
  };
}

let activation: ActivationHarness | undefined;

test("activate() completes without throwing against the mocked VS Code API", async () => {
  const harness = createVscodeHarness();
  const context = createMockContext();
  const restore = installVscodeMock(harness.vscode);
  let result: unknown;
  try {
    const extension = require("../src/extension") as {
      activate(context: unknown): unknown;
      deactivate(): void;
    };
    result = extension.activate(context);
    assert.doesNotThrow(() => extension.deactivate());
  } finally {
    restore();
  }

  // Let the fire-and-forget activation tasks (vendor-conflict check, initial
  // usage refresh) settle so unhandled rejections surface here, not later.
  await new Promise((resolve) => setTimeout(resolve, 25));

  const subscriptions = context.subscriptions as Array<{ dispose(): void }>;
  activation = { harness, result, subscriptions };
  assert.ok(subscriptions.length >= EXPECTED_COMMANDS.length + 3);
  for (const subscription of subscriptions) {
    assert.equal(typeof subscription.dispose, "function");
  }
});

test("registers the language model chat provider under the nan-builders vendor", () => {
  assert.ok(activation, "activation smoke test must run first");
  const { registeredProviders } = activation.harness;
  assert.equal(registeredProviders.length, 1);
  assert.equal(registeredProviders[0]?.vendor, "nan-builders");
  assert.equal(typeof registeredProviders[0]?.provider, "object");
});

test("registers the MCP server definition provider", () => {
  assert.ok(activation, "activation smoke test must run first");
  const { registeredMcpProviders } = activation.harness;
  assert.equal(registeredMcpProviders.length, 1);
  assert.equal(registeredMcpProviders[0]?.providerId, "nanBuilders.mcp");
  assert.equal(typeof registeredMcpProviders[0]?.provider, "object");
});

test("registers every expected command", () => {
  assert.ok(activation, "activation smoke test must run first");
  const registeredIds = new Set(activation.harness.registeredCommands.map((entry) => entry.id));
  for (const command of EXPECTED_COMMANDS) {
    assert.ok(registeredIds.has(command), `expected command "${command}" to be registered`);
  }
  for (const command of activation.harness.registeredCommands) {
    assert.equal(typeof command.handler, "function");
  }
});

test("creates the usage status bar item and shows it", () => {
  assert.ok(activation, "activation smoke test must run first");
  const { statusBarItems } = activation.harness;
  assert.equal(statusBarItems.length, 1);
  const item = statusBarItems[0];
  assert.ok(item);
  assert.equal(item.command, "nanBuilders.showUsage");
  assert.ok(item.shown >= 1);
  assert.equal(item.hidden, 0);
});

test("activate() returns no test hooks in Production mode", () => {
  assert.ok(activation, "activation smoke test must run first");
  assert.equal(activation.result, undefined);
});