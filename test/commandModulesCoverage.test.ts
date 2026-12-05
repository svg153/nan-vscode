import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// Programmable "vscode" stub for the six extracted command modules. The modules
// are compiled to CommonJS with `__importStar(require("vscode"))`, so the stub
// object is read live on every call: tests set the next canned answer, invoke an
// exported function directly, and assert on the recorded messages/updates.

type PickItem = Record<string, unknown> | undefined;

type RecordedMessage = { kind: "info" | "warning" | "error"; text: unknown };

type Scenario = {
  settings: Map<string, unknown>;
  updates: Array<{ section: string; key: string; value: unknown; target: number }>;
  quickPicks: PickItem[];
  inputs: Array<string | undefined>;
  infos: Array<string | undefined>;
  warnings: Array<string | undefined>;
  messages: RecordedMessage[];
  commands: string[];
  clipboard: string[];
  external: string[];
  documents: unknown[];
  pickers: FakeQuickPick[];
  hostModels: Array<Record<string, unknown>>;
  hostModelsThrows: boolean;
  secretsThrows: boolean;
  clipboardThrows: boolean;
  collectThrows: boolean;
  openTextDocumentThrows: boolean;
  showTextDocumentThrows: boolean;
};

let scenario: Scenario = emptyScenario();

function emptyScenario(): Scenario {
  return {
    settings: new Map(),
    updates: [],
    quickPicks: [],
    inputs: [],
    infos: [],
    warnings: [],
    messages: [],
    commands: [],
    clipboard: [],
    external: [],
    documents: [],
    pickers: [],
    hostModels: [],
    hostModelsThrows: false,
    secretsThrows: false,
    clipboardThrows: false,
    collectThrows: false,
    openTextDocumentThrows: false,
    showTextDocumentThrows: false,
  };
}

function reset(): void {
  scenario = emptyScenario();
}

/** Records the nanBuilders defaults the modules expect. */
function withSettings(values: Record<string, unknown> = {}): void {
  const defaults: Record<string, unknown> = {
    "nanBuilders.profiles": [],
    "nanBuilders.activeProfile": "",
    "nanBuilders.reasoningEffortByModel": {},
    "nanBuilders.completionModel": "",
    "nanBuilders.defaultReasoningEffort": "auto",
    "nanBuilders.baseUrl": "https://api.nan.builders/v1",
  };
  for (const [key, value] of Object.entries({ ...defaults, ...values })) {
    scenario.settings.set(key, value);
  }
}

function consume<T>(queue: T[]): T | undefined {
  return queue.shift();
}

class FakeThemeIcon {
  constructor(readonly id: string) {}
}

class FakeCancellationTokenSource {
  readonly token = { isCancellationRequested: false };
  dispose(): void {}
}

class FakeQuickPick {
  title = "";
  placeholder = "";
  matchOnDescription = false;
  matchOnDetail = false;
  busy = false;
  items: unknown[] = [];
  buttons: Array<{ iconPath: unknown; tooltip?: string }> = [];
  selectedItems: unknown[] = [];
  showCount = 0;
  hideCount = 0;
  disposeCount = 0;
  private acceptHandler?: () => unknown;
  private buttonHandler?: (button: unknown) => unknown;
  private hideHandler?: () => unknown;

  onDidAccept(handler: () => unknown): { dispose(): void } {
    this.acceptHandler = handler;
    return { dispose: () => undefined };
  }

  onDidTriggerButton(handler: (button: unknown) => unknown): { dispose(): void } {
    this.buttonHandler = handler;
    return { dispose: () => undefined };
  }

  onDidHide(handler: () => unknown): { dispose(): void } {
    this.hideHandler = handler;
    return { dispose: () => undefined };
  }

  show(): void {
    this.showCount += 1;
  }

  hide(): void {
    this.hideCount += 1;
  }

  dispose(): void {
    this.disposeCount += 1;
  }

  async triggerButton(id: string): Promise<void> {
    const button = this.buttons.find((entry) => (entry.iconPath as FakeThemeIcon | undefined)?.id === id);
    assert.ok(button, `no button with icon ${id}`);
    await this.buttonHandler?.(button);
  }

  async accept(): Promise<void> {
    await this.acceptHandler?.();
  }

  async fireHide(): Promise<void> {
    await this.hideHandler?.();
  }
}

function configurationOf(section: string) {
  return {
    get: <T>(key: string, defaultValue?: T): T => {
      if (scenario.collectThrows && key === "discoveryMode") {
        throw new Error("report build crashed");
      }
      const stored = scenario.settings.get(`${section}.${key}`);
      return (stored === undefined ? defaultValue : stored) as T;
    },
    update: async (key: string, value: unknown, target: number): Promise<void> => {
      scenario.updates.push({ section, key, value, target });
      scenario.settings.set(`${section}.${key}`, value);
    },
    has: (key: string): boolean => scenario.settings.has(`${section}.${key}`),
    inspect: () => undefined,
  };
}

const vscodeStub = {
  version: "1.100.0",
  QuickPickItemKind: { Separator: -1, Default: 0 },
  ConfigurationTarget: { Global: 1, Workspace: 2, WorkspaceFolder: 3, GlobalLanguage: 6 },
  ThemeIcon: FakeThemeIcon,
  CancellationTokenSource: FakeCancellationTokenSource,
  Uri: { parse: (value: string) => ({ toString: () => value, href: value }) },
  window: {
    showQuickPick: async (_items: unknown, _options?: unknown): Promise<PickItem> => consume(scenario.quickPicks),
    showInputBox: async (options?: {
      validateInput?: (value: string) => string | undefined;
    }): Promise<string | undefined> => {
      const value = consume(scenario.inputs);
      if (value === undefined) {
        return undefined;
      }
      const problem = options?.validateInput?.(value);
      return problem ? undefined : value;
    },
    showInformationMessage: async (...args: unknown[]): Promise<string | undefined> => {
      scenario.messages.push({ kind: "info", text: args[0] });
      return consume(scenario.infos);
    },
    showWarningMessage: async (...args: unknown[]): Promise<string | undefined> => {
      scenario.messages.push({ kind: "warning", text: args[0] });
      return consume(scenario.warnings);
    },
    showErrorMessage: async (...args: unknown[]): Promise<string | undefined> => {
      scenario.messages.push({ kind: "error", text: args[0] });
      return consume(scenario.infos);
    },
    createQuickPick: (): FakeQuickPick => {
      const picker = new FakeQuickPick();
      scenario.pickers.push(picker);
      return picker;
    },
    showTextDocument: async (document: unknown): Promise<unknown> => {
      if (scenario.showTextDocumentThrows) {
        throw new Error("no editor available");
      }
      scenario.documents.push(document);
      return { document };
    },
  },
  workspace: {
    getConfiguration: (section?: string) => configurationOf(section ?? ""),
    openTextDocument: async (options: unknown): Promise<unknown> => {
      if (scenario.openTextDocumentThrows) {
        throw new Error("document provider unavailable");
      }
      return { markdown: (options as { content?: string })?.content };
    },
  },
  commands: {
    executeCommand: async (name: string): Promise<unknown> => {
      scenario.commands.push(name);
      return undefined;
    },
  },
  env: {
    clipboard: {
      writeText: async (value: string): Promise<void> => {
        if (scenario.clipboardThrows) {
          throw new Error("clipboard denied");
        }
        scenario.clipboard.push(value);
      },
    },
    openExternal: async (uri: { toString(): string }): Promise<boolean> => {
      scenario.external.push(uri.toString());
      return true;
    },
  },
  lm: {
    selectChatModels: async (): Promise<Array<Record<string, unknown>>> => {
      if (scenario.hostModelsThrows) {
        throw new Error("host model list failed");
      }
      return scenario.hostModels;
    },
  },
};

const nodeRequire = createRequire(__filename);
const moduleSystem = nodeRequire("node:module") as {
  _load(request: string, parent: unknown, isMain: boolean): unknown;
};
const originalLoad = moduleSystem._load;
moduleSystem._load = function patchedLoad(
  this: unknown,
  request: string,
  parent: unknown,
  isMain: boolean,
): unknown {
  if (request === "vscode") {
    return vscodeStub;
  }
  return originalLoad.call(this, request, parent, isMain);
};
test.after(() => {
  moduleSystem._load = originalLoad;
});

const profileCommands = nodeRequire("../src/profileCommands") as {
  switchActiveProfile: (provider: unknown, onKeyChanged?: () => Promise<void>) => Promise<void>;
  manageProfiles: (context: unknown, provider: unknown, onKeyChanged?: () => Promise<void>) => Promise<void>;
};
const providerCommands = nodeRequire("../src/providerCommands") as {
  manageProvider: (context: unknown, provider: unknown, onKeyChanged?: () => Promise<void>) => Promise<void>;
  testConnection: (provider: unknown) => Promise<void>;
};
const usageCommands = nodeRequire("../src/usageCommands") as {
  SHOW_USAGE_ACTION: string;
  warnLowCredits: (remaining: { percent: number; remaining: number; allowance: number }) => Promise<void>;
  showUsagePicker: (
    account: unknown,
    usage: unknown,
    refreshAccountUsage: (options?: unknown) => Promise<void>,
    onManageProvider: () => Promise<void>,
  ) => void;
};
const modelCommands = nodeRequire("../src/modelCommands") as {
  setModelReasoningEffort: (provider: unknown) => Promise<void>;
  setCompletionModel: (provider: unknown) => Promise<void>;
  currentCompletionModel: () => string;
  showAvailableModels: (provider: unknown) => Promise<void>;
};
const profileAssignments = nodeRequire("../src/profileAssignments") as {
  assignModelProfile: (provider: unknown) => Promise<void>;
  clearModelAssignment: (provider: unknown) => Promise<void>;
};
const diagnosticsCommands = nodeRequire("../src/diagnosticsCommands") as {
  detectHostVendorConflict: (provider: unknown, hostModels?: unknown) => Promise<unknown>;
  showDiagnostics: (context: unknown, provider: unknown, channel: unknown) => Promise<void>;
  copyDiagnostics: (context: unknown, provider: unknown) => Promise<void>;
};
const { HttpEndpointConsentDeniedError } = nodeRequire("../src/httpEndpointGuard") as {
  HttpEndpointConsentDeniedError: new () => Error;
};

// --- helpers ---------------------------------------------------------------

function texts(kind?: RecordedMessage["kind"]): unknown[] {
  return scenario.messages.filter((entry) => (kind ? entry.kind === kind : true)).map((entry) => entry.text);
}

function firstText(fragment: string): RecordedMessage | undefined {
  return scenario.messages.find((entry) => String(entry.text).includes(fragment));
}

function updatesFor(key: string): Array<{ value: unknown; target: number }> {
  return scenario.updates.filter((update) => update.key === key);
}

type ProviderOptions = {
  apiKey?: string;
  profileId?: string;
  models?: Array<Record<string, unknown>>;
  discoveryErrors?: unknown[];
  validateResult?: number;
  validateError?: unknown;
  probeResult?: string[];
  probeError?: unknown;
  trackedModelIds?: string[];
  metadata?: unknown;
  failover?: unknown;
  baseUrlError?: boolean;
  provideError?: boolean;
  secretKeys?: string[];
};

function makeProvider(options: ProviderOptions = {}) {
  const calls: string[] = [];
  const discoveryErrors = options.discoveryErrors ?? [];
  let discoveryIndex = 0;
  return {
    calls,
    refresh: () => calls.push("refresh"),
    setProfileKey: async (profileId: string, key: string) => calls.push(`setProfileKey:${profileId}:${key}`),
    clearProfileKey: async (profileId: string) => calls.push(`clearProfileKey:${profileId}`),
    renameProfileSecret: async (from: string, to: string) => calls.push(`renameProfileSecret:${from}->${to}`),
    setApiKey: async (key: string) => calls.push(`setApiKey:${key}`),
    clearApiKey: async () => calls.push("clearApiKey"),
    validateConfiguredKey: async () => {
      if (options.validateError) {
        throw options.validateError;
      }
      return options.validateResult ?? 12;
    },
    probeConfiguredKey: async () => {
      if (options.probeError) {
        throw options.probeError;
      }
      return options.probeResult ?? ["qwen3.8-flash"];
    },
    configuredCredential: async () => ({
      apiKey: options.apiKey ?? "sk-shared",
      profileId: options.profileId,
    }),
    getBaseUrl: () => {
      if (options.baseUrlError) {
        throw new Error("base url unreadable");
      }
      return "https://api.nan.builders/v1";
    },
    discoveryError: () => (discoveryIndex < discoveryErrors.length ? discoveryErrors[discoveryIndex++] : undefined),
    provideLanguageModelChatInformation: async () => {
      if (options.provideError) {
        throw new Error("discovery crashed");
      }
      return options.models ?? [{ id: "qwen3.8-flash", name: "Qwen 3.8 Flash" }];
    },
    trackedModelIds: () => options.trackedModelIds ?? ["qwen3.8-flash"],
    cachedModelMetadata: () => options.metadata ?? [],
    failoverState: () => options.failover ?? { enabled: false, cooling: [] },
  };
}

function makeContext(secrets: Record<string, string> = {}) {
  return {
    extension: { packageJSON: { version: "9.9.9" } },
    secrets: {
      get: async (name: string) => secrets[name],
      keys: async () => {
        if (scenario.secretsThrows) {
          throw new Error("secret storage unavailable");
        }
        return Object.keys(secrets);
      },
    },
    globalState: { get: () => undefined, update: async () => undefined },
  };
}

function makeChannel() {
  const lines: unknown[] = [];
  const shown: unknown[] = [];
  return { lines, shown, appendLine: (line: unknown) => lines.push(line), show: (preserve: unknown) => shown.push(preserve) };
}

const usageReport = {
  totals: {
    totalTokens: 1000,
    promptTokens: 600,
    completionTokens: 400,
    cachedTokens: 120,
    apiRequests: 7,
    byModel: [
      {
        model: "qwen3.8-flash",
        promptTokens: 600,
        completionTokens: 400,
        cachedTokens: 120,
        totalTokens: 1000,
        apiRequests: 7,
        credits: 1.5,
      },
      {
        model: "glm5.3",
        promptTokens: 100,
        completionTokens: 50,
        cachedTokens: 0,
        totalTokens: 150,
        apiRequests: 2,
        credits: 0,
      },
    ],
  },
  allTime: { totalTokens: 5000, apiRequests: 33, cachedAt: "2026-11-01T00:00:00.000Z" },
  credits: {
    allowance: 100,
    used: 60,
    remaining: 40,
    packCredits: 10,
    packExpiresAt: "2026-12-31",
    frozen: true,
    periodStart: "2026-11-01",
    periodEnd: "2026-11-30",
  },
};

function makeAccount(snapshot: unknown, lastError?: unknown) {
  return { snapshot, lastError, refresh: async () => undefined };
}

function makeUsage(clearResult = true) {
  return {
    quotaItems: () => [{ label: "$(gauge) Local session quota", description: "5 of 10 requests" }],
    historyItems: () => [{ label: "2026-11-20", description: "1200 tokens" }],
    clearHistory: async () => clearResult,
  };
}

// --- profileCommands -------------------------------------------------------

test("switchActiveProfile explains the empty state and offers to manage the provider", async () => {
  reset();
  withSettings();
  scenario.infos.push("Manage Provider");
  await profileCommands.switchActiveProfile(makeProvider());
  assert.ok(firstText("no API key profiles are configured"));
  assert.deepEqual(scenario.commands, ["nanBuilders.manage"]);
});

test("switchActiveProfile leaves the empty state alone when the action is dismissed", async () => {
  reset();
  withSettings();
  await profileCommands.switchActiveProfile(makeProvider());
  assert.equal(scenario.commands.length, 0);
});

test("switchActiveProfile writes the active profile and notifies", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work", "home"], "nanBuilders.activeProfile": "home" });
  let keyChanged = 0;
  scenario.quickPicks.push({ profileId: "work" });
  await profileCommands.switchActiveProfile(makeProvider(), async () => {
    keyChanged += 1;
  });
  assert.equal(scenario.settings.get("nanBuilders.activeProfile"), "work");
  assert.equal(updatesFor("profiles").length, 1);
  assert.equal(updatesFor("activeProfile").length, 1);
  assert.equal(keyChanged, 1);
  assert.ok(firstText('profile "work" is now the active profile'));
});

test("switchActiveProfile reports when the picked profile is already active", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ profileId: "work" });
  await profileCommands.switchActiveProfile(makeProvider());
  assert.ok(firstText("is already the active profile"));
  assert.equal(scenario.updates.length, 0);
});

test("switchActiveProfile returns silently on cancel", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push(undefined);
  await profileCommands.switchActiveProfile(makeProvider());
  assert.equal(scenario.messages.length, 0);
});

test("manageProfiles adds a profile with a key", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ action: "add" });
  scenario.inputs.push("studio", "sk-studio");
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.profiles"), ["work", "studio"]);
  assert.ok(provider.calls.includes("setProfileKey:studio:sk-studio"));
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText('added with its API key'));
});

test("manageProfiles adds a profile without a key", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "add" });
  scenario.inputs.push("solo", "   ");
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext(), provider);
  assert.ok(!provider.calls.some((call) => call.startsWith("setProfileKey")));
  assert.ok(firstText("added without an API key"));
});

test("manageProfiles rejects a blank profile id", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "add" });
  scenario.inputs.push("   ");
  await profileCommands.manageProfiles(makeContext(), makeProvider());
  assert.equal(scenario.updates.length, 0);
  assert.equal(scenario.messages.length, 0);
});

test("manageProfiles rejects a malformed profile id", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "add" });
  scenario.inputs.push("bad id!");
  await profileCommands.manageProfiles(makeContext(), makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("manageProfiles rejects a duplicate profile id", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ action: "add" });
  scenario.inputs.push("work");
  await profileCommands.manageProfiles(makeContext(), makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("manageProfiles does nothing when the profile list is dismissed", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push(undefined);
  await profileCommands.manageProfiles(makeContext(), makeProvider());
  assert.equal(scenario.messages.length, 0);
});

test("manageProfiles ignores a pick without an action", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ label: "separator" });
  await profileCommands.manageProfiles(makeContext(), makeProvider());
  assert.equal(scenario.messages.length, 0);
});

test("manage one profile activates it", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work", "home"], "nanBuilders.activeProfile": "home" });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "activate" });
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.equal(scenario.settings.get("nanBuilders.activeProfile"), "work");
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText('is now the active profile'));
});

test("manage one profile stores a new key", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  let keyChanged = 0;
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "setKey" });
  scenario.inputs.push(" sk-new ");
  const provider = makeProvider();
  await profileCommands.manageProfiles(
    makeContext(),
    provider,
    async () => {
      keyChanged += 1;
    },
  );
  assert.ok(provider.calls.includes("setProfileKey:work:sk-new"));
  assert.equal(keyChanged, 1);
  assert.ok(firstText('API key saved for profile "work"'));
});

test("manage one profile keeps the old key when the input is cancelled", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "setKey" });
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext(), provider);
  assert.equal(provider.calls.length, 0);
  assert.equal(scenario.messages.length, 0);
});

test("manage one profile clears the key", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "clearKey" });
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.ok(provider.calls.includes("clearProfileKey:work"));
  assert.ok(firstText("API key removed for profile"));
});

test("manage one profile renames it and moves the assignments", async () => {
  reset();
  withSettings({
    "nanBuilders.profiles": ["work"],
    "nanBuilders.activeProfile": "work",
    "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high", "home::glm5.3": "low" },
  });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "rename" });
  scenario.inputs.push("office", "Office key");
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.ok(provider.calls.includes("renameProfileSecret:work->office"));
  assert.deepEqual(scenario.settings.get("nanBuilders.profiles"), ["office"]);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), {
    "office::qwen3.8-flash": "high",
    "home::glm5.3": "low",
  });
  assert.ok(firstText('renamed to "office"'));
});

test("manage one profile skips a rename to the same id", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "rename" });
  scenario.inputs.push("work");
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext(), provider);
  assert.equal(provider.calls.length, 0);
  assert.equal(scenario.messages.length, 0);
});

test("manage one profile deletes the profile, key and assignments", async () => {
  reset();
  withSettings({
    "nanBuilders.profiles": ["work", "home"],
    "nanBuilders.activeProfile": "work",
    "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high", "home::glm5.3": "low" },
  });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "delete" });
  scenario.warnings.push("Delete profile");
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.profiles"), ["home"]);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { "home::glm5.3": "low" });
  assert.ok(provider.calls.includes("clearProfileKey:work"));
  assert.ok(firstText("deleted with its API key and model assignments"));
});

test("manage one profile leaves the profile when the delete is declined", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ action: "open", profileId: "work" }, { action: "delete" });
  scenario.warnings.push(undefined);
  const provider = makeProvider();
  await profileCommands.manageProfiles(makeContext(), provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.profiles"), ["work"]);
  assert.equal(provider.calls.length, 0);
});

// --- providerCommands ------------------------------------------------------

test("manageProvider does nothing when the list is dismissed", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push(undefined);
  await providerCommands.manageProvider(makeContext(), makeProvider());
  assert.equal(scenario.messages.length, 0);
});

test("manageProvider stores the shared key and reports the model count", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "set" });
  scenario.inputs.push("sk-shared");
  const provider = makeProvider({ validateResult: 7 });
  await providerCommands.manageProvider(makeContext(), provider);
  assert.ok(provider.calls.includes("setApiKey:sk-shared"));
  assert.ok(firstText("API key saved for the shared key. 7 model IDs"));
});

test("manageProvider stores a profile key when a profile is active", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ action: "set" });
  scenario.inputs.push("sk-profile");
  const provider = makeProvider({ validateResult: 3 });
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey.work": "sk-old" }), provider);
  assert.ok(provider.calls.includes("setProfileKey:work:sk-profile"));
  assert.ok(firstText('saved for the profile "work". 3 model IDs'));
});

test("manageProvider keeps an unvalidated key when HTTP consent was declined", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "set" });
  scenario.inputs.push("sk-x");
  const provider = makeProvider({ validateError: new HttpEndpointConsentDeniedError() });
  await providerCommands.manageProvider(makeContext(), provider);
  assert.ok(firstText("it was not validated because HTTP endpoint access was declined"));
});

test("manageProvider reports a validation failure for the saved key", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "set" });
  scenario.inputs.push("sk-x");
  const provider = makeProvider({ validateError: new Error("key rejected") });
  await providerCommands.manageProvider(makeContext(), provider);
  assert.ok(firstText("key rejected"));
});

test("manageProvider stays silent when saving was aborted", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "set" });
  scenario.inputs.push("sk-x");
  const abort = new Error("aborted");
  abort.name = "AbortError";
  const provider = makeProvider({ validateError: abort });
  await providerCommands.manageProvider(makeContext(), provider);
  assert.equal(texts("error").length, 0);
});

test("manageProvider ignores a cancelled key prompt", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "set" });
  const provider = makeProvider();
  await providerCommands.manageProvider(makeContext(), provider);
  assert.equal(provider.calls.length, 0);
});

test("manageProvider validates the configured key", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "validate" });
  const provider = makeProvider({ validateResult: 4 });
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk-shared" }), provider);
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText("API key is valid for the shared key. 4 model IDs"));
});

test("manageProvider notes a declined validation", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "validate" });
  const provider = makeProvider({ validateError: new HttpEndpointConsentDeniedError() });
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk-shared" }), provider);
  assert.ok(firstText("Validation was canceled because HTTP endpoint access was declined."));
});

test("manageProvider surfaces a validation error", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "validate" });
  const provider = makeProvider({ validateError: new Error("gateway 502") });
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk-shared" }), provider);
  assert.deepEqual(texts("error"), ["gateway 502"]);
});

test("manageProvider clears the shared key", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "clear" });
  const provider = makeProvider();
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk-shared" }), provider);
  assert.ok(provider.calls.includes("clearApiKey"));
  assert.ok(firstText("API key removed from VS Code SecretStorage (shared key)"));
});

test("manageProvider clears a profile key", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ action: "clear" });
  const provider = makeProvider();
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), provider);
  assert.ok(provider.calls.includes("clearProfileKey:work"));
  assert.ok(firstText("removed from VS Code SecretStorage (profile \"work\")"));
});

test("manageProvider delegates to the completion model picker", async () => {
  reset();
  withSettings({ "nanBuilders.completionModel": "qwen3.8-flash" });
  scenario.quickPicks.push({ action: "completionModel" }, { model: "glm5.3-flash" });
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk" }), makeProvider());
  assert.equal(scenario.settings.get("nanBuilders.completionModel"), "glm5.3-flash");
  assert.ok(firstText("inline completions now use glm5.3-flash"));
});

test("manageProvider delegates to profile management", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ action: "profiles" }, undefined);
  await providerCommands.manageProvider(makeContext(), makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("manageProvider delegates to model assignment", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work", "home"] });
  scenario.quickPicks.push(
    { action: "assign" },
    { label: "home" },
    { id: "qwen3.8-flash", label: "qwen3.8-flash" },
    { label: "auto" },
  );
  const provider = makeProvider();
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk" }), provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { "home::qwen3.8-flash": "auto" });
});

test("manageProvider removes a model assignment", async () => {
  reset();
  withSettings({
    "nanBuilders.profiles": ["work"],
    "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high" },
  });
  scenario.quickPicks.push({ action: "unassign" }, { modelId: "qwen3.8-flash", profileId: "work" });
  const provider = makeProvider();
  await providerCommands.manageProvider(makeContext({ "nanBuilders.apiKey": "sk" }), provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), {});
  assert.ok(firstText("is no longer assigned to profile \"work\""));
});

test("manageProvider opens the dashboard and documentation", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ action: "dashboard" });
  await providerCommands.manageProvider(makeContext(), makeProvider());
  scenario.quickPicks.push({ action: "docs" });
  await providerCommands.manageProvider(makeContext(), makeProvider());
  assert.deepEqual(scenario.external, ["https://cloud.nan.builders", "https://nan.builders/docs"]);
});

test("testConnection warns when the credential has no key", async () => {
  reset();
  withSettings();
  await providerCommands.testConnection(makeProvider({ apiKey: "", profileId: "work" }));
  assert.ok(firstText('profile "work" has no API key'));
});

test("testConnection reports reachable models", async () => {
  reset();
  withSettings();
  await providerCommands.testConnection(makeProvider({ probeResult: ["qwen3.8-flash", "glm5.3"] }));
  assert.ok(firstText("OK — 2 models reachable"));
});

test("testConnection warns when the key sees no models", async () => {
  reset();
  withSettings();
  await providerCommands.testConnection(makeProvider({ probeResult: [], discoveryErrors: ["401 unauthorized"] }));
  assert.ok(firstText("found no models for the configured API key"));
});

test("testConnection stays silent when HTTP consent was declined", async () => {
  reset();
  withSettings();
  await providerCommands.testConnection(makeProvider({ probeError: new HttpEndpointConsentDeniedError() }));
  assert.ok(firstText("access to the HTTP endpoint was declined"));
});

test("testConnection stays silent when the probe was aborted", async () => {
  reset();
  withSettings();
  const abort = new Error("aborted");
  abort.name = "AbortError";
  await providerCommands.testConnection(makeProvider({ probeError: abort }));
  assert.equal(scenario.messages.length, 0);
});

test("testConnection turns a probe failure into a warning", async () => {
  reset();
  withSettings();
  await providerCommands.testConnection(makeProvider({ probeError: new Error("socket hang up") }));
  assert.ok(firstText("found no models for the configured API key"));
  assert.ok(firstText("detail was withheld"));
});

// --- usageCommands ---------------------------------------------------------

test("warnLowCredits offers the usage picker", async () => {
  reset();
  scenario.warnings.push("Show Usage");
  await usageCommands.warnLowCredits({ percent: 8, remaining: 8, allowance: 100 });
  assert.ok(firstText("only 8% of your plan credits remain"));
  assert.deepEqual(scenario.commands, ["nanBuilders.showUsage"]);
});

test("warnLowCredits stays quiet when dismissed", async () => {
  reset();
  await usageCommands.warnLowCredits({ percent: 0.05, remaining: 5, allowance: 100 });
  assert.equal(scenario.commands.length, 0);
});

test("showUsagePicker renders account, quota, history and link rows", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(
    makeAccount({ report: usageReport, startDate: "2026-11-01", endDate: "2026-11-30", fetchedAt: "10:00" }),
    makeUsage(),
    async () => undefined,
    async () => undefined,
  );
  const picker = scenario.pickers[0];
  assert.equal(scenario.pickers.length, 1);
  assert.equal(picker.showCount, 1);
  assert.equal(picker.buttons.length, 4);
  const labels = picker.items.map((item) => (item as { label?: string }).label);
  assert.ok(labels.includes("$(pulse) Account usage"));
  assert.ok(labels.includes("All-time totals"));
  assert.ok(labels.some((label) => String(label).startsWith("  qwen3.8-flash")));
  assert.ok(labels.includes("$(credit-card) Window credits (calendar month)"));
  assert.ok(labels.some((label) => String(label).startsWith("$(link-external)")));
});

test("showUsagePicker refresh button rebuilds items and clears busy", async () => {
  reset();
  withSettings();
  let refreshes = 0;
  usageCommands.showUsagePicker(
    makeAccount({ report: usageReport, startDate: "2026-11-01", endDate: "2026-11-30", fetchedAt: "10:00" }),
    makeUsage(),
    async () => {
      refreshes += 1;
    },
    async () => undefined,
  );
  const picker = scenario.pickers[0];
  await picker.triggerButton("refresh");
  assert.equal(refreshes, 1);
  assert.equal(picker.busy, false);
  assert.ok(picker.items.length > 0);
});

test("showUsagePicker trash button clears local history", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(true), async () => undefined, async () => undefined);
  await scenario.pickers[0].triggerButton("trash");
  assert.ok(firstText("local usage history cleared"));
});

test("showUsagePicker reports a failed history clear", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(false), async () => undefined, async () => undefined);
  await scenario.pickers[0].triggerButton("trash");
  assert.ok(firstText("Could not clear NaN Builders local usage history"));
});

test("showUsagePicker gear button hides the picker and opens manage", async () => {
  reset();
  withSettings();
  let managed = 0;
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(), async () => undefined, async () => {
    managed += 1;
  });
  const picker = scenario.pickers[0];
  await picker.triggerButton("gear");
  assert.equal(managed, 1);
  assert.equal(picker.hideCount, 1);
});

test("showUsagePicker globe button opens the dashboard", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(), async () => undefined, async () => undefined);
  await scenario.pickers[0].triggerButton("globe");
  assert.deepEqual(scenario.external, ["https://cloud.nan.builders"]);
});

test("showUsagePicker accepts a link row and copies nothing else", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(), async () => undefined, async () => undefined);
  const picker = scenario.pickers[0];
  const link = picker.items.find((item) => String((item as { label?: string }).label).startsWith("$(link-external)"));
  assert.ok(link);
  picker.selectedItems = [link];
  await picker.accept();
  assert.ok(scenario.external.length > 0);
  assert.equal(picker.hideCount, 1);
  picker.selectedItems = [{ label: "All-time totals" }];
  await picker.accept();
  assert.equal(picker.hideCount, 1);
});

test("showUsagePicker disposes on hide", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(makeAccount(undefined), makeUsage(), async () => undefined, async () => undefined);
  const picker = scenario.pickers[0];
  await picker.fireHide();
  assert.equal(picker.disposeCount, 1);
});

test("showUsagePicker shows the not-loaded state and the last error", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(
    makeAccount(undefined, { message: "usage endpoint 503", retryAfterSeconds: 30 }),
    makeUsage(),
    async () => undefined,
    async () => undefined,
  );
  const labels = scenario.pickers[0].items.map((item) => (item as { label?: string }).label);
  assert.ok(labels.includes("$(warning) Account usage unavailable"));
});

test("showUsagePicker surfaces the refresh error row alongside a snapshot", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(
    makeAccount(
      { report: { ...usageReport, credits: undefined }, startDate: "2026-11-01", endDate: "2026-11-30", fetchedAt: "10:00" },
      { message: "rate limited" },
    ),
    makeUsage(),
    async () => undefined,
    async () => undefined,
  );
  const items = scenario.pickers[0].items as Array<{ label?: string; detail?: string }>;
  const failed = items.find((item) => item.label === "$(warning) Last refresh failed");
  assert.ok(failed);
  assert.equal(failed?.detail, "rate limited");
  const labels = items.map((item) => item.label);
  assert.ok(!labels.includes("$(credit-card) Plan credits"));
});

test("showUsagePicker labels the unavailable account without a snapshot", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(
    makeAccount(undefined, { message: "no key configured" }),
    makeUsage(),
    async () => undefined,
    async () => undefined,
  );
  const labels = scenario.pickers[0].items.map((item) => (item as { label?: string }).label);
  assert.ok(labels.includes("$(warning) Account usage unavailable"));
});

test("showUsagePicker shows an unfrozen credit plan with a pack expiry", async () => {
  reset();
  withSettings();
  usageCommands.showUsagePicker(
    makeAccount({
      report: {
        ...usageReport,
        credits: {
          allowance: 200,
          used: 20,
          remaining: 180,
          packCredits: 25,
          packExpiresAt: "2027-01-31",
          periodEnd: "2026-12-01",
        },
      },
      startDate: "2026-11-01",
      endDate: "2026-11-30",
      fetchedAt: "10:00",
    }),
    makeUsage(),
    async () => undefined,
    async () => undefined,
  );
  const items = scenario.pickers[0].items as Array<{ label?: string }>;
  const labels = items.map((item) => item.label);
  assert.ok(labels.includes("$(credit-card) Plan credits"));
  assert.ok(labels.includes("Credit pack expiry"));
});

// --- modelCommands ---------------------------------------------------------

test("currentCompletionModel trims the configured value", () => {
  reset();
  withSettings({ "nanBuilders.completionModel": "  qwen3.8-flash  " });
  assert.equal(modelCommands.currentCompletionModel(), "qwen3.8-flash");
  withSettings({ "nanBuilders.completionModel": undefined });
  assert.equal(modelCommands.currentCompletionModel(), "");
});

test("setModelReasoningEffort explains when no model has a ladder", async () => {
  reset();
  withSettings();
  await modelCommands.setModelReasoningEffort(makeProvider({ models: [{ id: "kimi-k3.1-pro" }] }));
  assert.ok(firstText("No NaN Builders models with selectable reasoning effort"));
});

test("setModelReasoningEffort writes a per-model override", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ id: "qwen3.8-flash", label: "Qwen 3.8 Flash" }, { label: "high" });
  const provider = makeProvider();
  await modelCommands.setModelReasoningEffort(provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { "qwen3.8-flash": "high" });
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText("Qwen 3.8 Flash reasoning effort set to high."));
});

test("setModelReasoningEffort keeps routing when resetting to auto", async () => {
  reset();
  withSettings({
    "nanBuilders.profiles": ["work"],
    "nanBuilders.activeProfile": "work",
    "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high" },
  });
  scenario.quickPicks.push({ id: "qwen3.8-flash", label: "Qwen 3.8 Flash" }, { label: "Reset to auto" });
  await modelCommands.setModelReasoningEffort(makeProvider());
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { "work::qwen3.8-flash": "auto" });
  assert.ok(firstText('reset to auto. The model still uses profile "work"'));
});

test("setModelReasoningEffort drops an unassigned override on reset", async () => {
  reset();
  withSettings({ "nanBuilders.reasoningEffortByModel": { "qwen3.8-flash": "low" } });
  scenario.quickPicks.push({ id: "qwen3.8-flash", label: "Qwen 3.8 Flash" }, { label: "Reset to auto" });
  await modelCommands.setModelReasoningEffort(makeProvider());
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), {});
});

test("setModelReasoningEffort returns on cancel", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ id: "qwen3.8-flash", label: "Qwen 3.8 Flash" }, undefined);
  const provider = makeProvider();
  await modelCommands.setModelReasoningEffort(provider);
  assert.equal(provider.calls.length, 0);
  assert.equal(scenario.updates.length, 0);
});

test("setCompletionModel warns when discovery fails during the call", async () => {
  reset();
  withSettings();
  const failure = { kind: "network" };
  let calls = 0;
  const provider = {
    ...makeProvider(),
    discoveryError: () => (++calls === 2 ? failure : undefined),
  };
  await modelCommands.setCompletionModel(provider);
  assert.ok(firstText("found no models for the configured API key"));
});

test("setCompletionModel warns when nothing was discovered", async () => {
  reset();
  withSettings();
  await modelCommands.setCompletionModel(makeProvider({ models: [] }));
  assert.ok(firstText("cannot set an inline completion model yet"));
});

test("setCompletionModel switches the model", async () => {
  reset();
  withSettings({ "nanBuilders.completionModel": "qwen3.8-flash" });
  scenario.quickPicks.push({ model: "glm5.3" });
  await modelCommands.setCompletionModel(makeProvider());
  assert.equal(scenario.settings.get("nanBuilders.completionModel"), "glm5.3");
  assert.ok(firstText("inline completions now use glm5.3"));
});

test("setCompletionModel reports when the model already matches", async () => {
  reset();
  withSettings({ "nanBuilders.completionModel": "qwen3.8-flash" });
  scenario.quickPicks.push({ model: "qwen3.8-flash" });
  await modelCommands.setCompletionModel(makeProvider());
  assert.ok(firstText("inline completions already use qwen3.8-flash"));
});

test("setCompletionModel disables inline completions", async () => {
  reset();
  withSettings({ "nanBuilders.completionModel": "qwen3.8-flash" });
  scenario.quickPicks.push({ model: "" });
  await modelCommands.setCompletionModel(makeProvider());
  assert.equal(scenario.settings.get("nanBuilders.completionModel"), "");
  assert.ok(firstText("inline completions disabled"));
});

test("setCompletionModel notes when the feature is already off", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ model: "" });
  await modelCommands.setCompletionModel(makeProvider());
  assert.ok(firstText("inline completions are already disabled"));
});

test("setCompletionModel returns when the picker is dismissed", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push(undefined);
  await modelCommands.setCompletionModel(makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("showAvailableModels asks to configure a key first", async () => {
  reset();
  withSettings();
  scenario.warnings.push("Manage Provider");
  await modelCommands.showAvailableModels(makeProvider({ apiKey: "" }));
  assert.deepEqual(scenario.commands, ["nanBuilders.manage"]);
});

test("showAvailableModels names the profile without a key", async () => {
  reset();
  withSettings();
  await modelCommands.showAvailableModels(makeProvider({ apiKey: "", profileId: "work" }));
  assert.ok(firstText('profile "work" has no API key'));
});

test("showAvailableModels warns when discovery fails during the call", async () => {
  reset();
  withSettings();
  let calls = 0;
  const provider = {
    ...makeProvider({ metadata: [] }),
    discoveryError: () => (++calls === 2 ? { kind: "auth" } : undefined),
  };
  await modelCommands.showAvailableModels(provider);
  assert.ok(firstText("found no models for the configured API key"));
});

test("showAvailableModels warns when no metadata was cached", async () => {
  reset();
  withSettings();
  const provider = { ...makeProvider(), cachedModelMetadata: () => undefined };
  await modelCommands.showAvailableModels(provider);
  assert.ok(firstText("found no models for the configured API key"));
});

test("showAvailableModels warns when every model is unusable", async () => {
  reset();
  withSettings();
  await modelCommands.showAvailableModels(makeProvider({ models: [], metadata: [] }));
  assert.ok(firstText("found no usable chat models"));
});

test("showAvailableModels copies the picked model id", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push({ model: "qwen3.8-flash" });
  await modelCommands.showAvailableModels(
    makeProvider({ metadata: [{ id: "qwen3.8-flash", name: "Qwen 3.8 Flash", contextWindow: 100, maxOutputTokens: 10, imageInput: true, toolCalling: false }] }),
  );
  assert.deepEqual(scenario.clipboard, ["qwen3.8-flash"]);
  assert.ok(firstText("copied qwen3.8-flash to the clipboard"));
});

test("showAvailableModels returns on cancel", async () => {
  reset();
  withSettings();
  scenario.quickPicks.push(undefined);
  await modelCommands.showAvailableModels(makeProvider({ metadata: [] }));
  assert.equal(scenario.clipboard.length, 0);
});

// --- profileAssignments ----------------------------------------------------

test("assignModelProfile asks for a profile first", async () => {
  reset();
  withSettings();
  await profileAssignments.assignModelProfile(makeProvider());
  assert.ok(firstText("Add a profile first"));
});

test("assignModelProfile returns when the profile pick is cancelled", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push(undefined);
  await profileAssignments.assignModelProfile(makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("assignModelProfile notes when no model is available", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ label: "work" });
  const provider = { ...makeProvider({ models: [] }), trackedModelIds: () => [] };
  await profileAssignments.assignModelProfile(provider);
  assert.ok(firstText("No NaN Builders models are available to assign yet"));
});

test("assignModelProfile falls back to tracked models and writes the entry", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work", "home"], "nanBuilders.activeProfile": "work" });
  scenario.quickPicks.push({ label: "home" }, { id: "qwen3.8-flash", label: "qwen3.8-flash" }, { label: "high" });
  const provider = makeProvider({ models: [], trackedModelIds: ["qwen3.8-flash"] });
  await profileAssignments.assignModelProfile(provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { "home::qwen3.8-flash": "high" });
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText('qwen3.8-flash now uses profile "home"'));
});

test("assignModelProfile returns when the effort pick is cancelled", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  scenario.quickPicks.push({ label: "work" }, { id: "qwen3.8-flash", label: "qwen3.8-flash" }, undefined);
  await profileAssignments.assignModelProfile(makeProvider());
  assert.equal(scenario.updates.length, 0);
});

test("clearModelAssignment notes when nothing is assigned", async () => {
  reset();
  withSettings();
  await profileAssignments.clearModelAssignment(makeProvider());
  assert.ok(firstText("No NaN Builders model assignments are configured"));
});

test("clearModelAssignment removes the selected entry", async () => {
  reset();
  withSettings({ "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high", plain: "low" } });
  scenario.quickPicks.push({ modelId: "qwen3.8-flash", profileId: "work" });
  const provider = makeProvider();
  await profileAssignments.clearModelAssignment(provider);
  assert.deepEqual(scenario.settings.get("nanBuilders.reasoningEffortByModel"), { plain: "low" });
  assert.ok(provider.calls.includes("refresh"));
  assert.ok(firstText('qwen3.8-flash is no longer assigned to profile "work"'));
});

test("clearModelAssignment returns when the pick is cancelled", async () => {
  reset();
  withSettings({ "nanBuilders.reasoningEffortByModel": { "work::qwen3.8-flash": "high" } });
  scenario.quickPicks.push(undefined);
  await profileAssignments.clearModelAssignment(makeProvider());
  assert.equal(scenario.updates.length, 0);
});

// --- diagnosticsCommands ---------------------------------------------------

test("detectHostVendorConflict skips detection when nothing is published", async () => {
  reset();
  withSettings();
  assert.equal(await diagnosticsCommands.detectHostVendorConflict(makeProvider({ provideError: true })), undefined);
  assert.equal(await diagnosticsCommands.detectHostVendorConflict(makeProvider({ models: [] })), undefined);
});

test("detectHostVendorConflict finds foreign models sharing the vendor", async () => {
  reset();
  withSettings();
  const conflict = await diagnosticsCommands.detectHostVendorConflict(
    makeProvider({ models: [{ id: "qwen3.8-flash" }] }),
    [{ id: "qwen3.8-flash" }, { id: "other-model" }],
  );
  assert.equal((conflict as { observedModelCount?: number } | undefined)?.observedModelCount, 2);
});

test("detectHostVendorConflict reads the host list through the stub", async () => {
  reset();
  withSettings();
  scenario.hostModels = [{ id: "other-model" }, { id: "qwen3.8-flash", vendor: "nan-builders" }];
  const conflict = await diagnosticsCommands.detectHostVendorConflict(makeProvider());
  assert.ok(conflict);
});

test("detectHostVendorConflict swallows a failing host model list", async () => {
  reset();
  withSettings();
  scenario.hostModelsThrows = true;
  assert.equal(await diagnosticsCommands.detectHostVendorConflict(makeProvider()), undefined);
});

test("showDiagnostics opens the markdown report", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"], "nanBuilders.activeProfile": "work" });
  scenario.hostModels = [{ id: "qwen3.8-flash", maxInputTokens: 100000 }];
  await diagnosticsCommands.showDiagnostics(
    makeContext({ "nanBuilders.apiKey.work": "sk-work" }),
    makeProvider({ trackedModelIds: ["qwen3.8-flash"], failover: { enabled: true, cooling: [] } }),
    makeChannel(),
  );
  assert.equal(scenario.documents.length, 1);
  assert.equal(scenario.messages.length, 0);
});

test("showDiagnostics falls back to the output channel", async () => {
  reset();
  withSettings();
  scenario.openTextDocumentThrows = true;
  const channel = makeChannel();
  await diagnosticsCommands.showDiagnostics(makeContext({ "nanBuilders.apiKey": "sk" }), makeProvider(), channel);
  assert.equal(channel.lines.length, 1);
  assert.deepEqual(channel.shown, [true]);
});

test("showDiagnostics reports a failing host model list", async () => {
  reset();
  withSettings();
  scenario.hostModelsThrows = true;
  await diagnosticsCommands.showDiagnostics(makeContext(), makeProvider(), makeChannel());
  assert.ok(firstText("failed to read the host model list"));
});

test("showDiagnostics reports a failing secret listing", async () => {
  reset();
  withSettings();
  scenario.secretsThrows = true;
  await diagnosticsCommands.showDiagnostics(makeContext(), makeProvider(), makeChannel());
  assert.ok(firstText("failed to read the stored key list"));
});

test("showDiagnostics reports a base url failure", async () => {
  reset();
  withSettings();
  await diagnosticsCommands.showDiagnostics(makeContext(), makeProvider({ baseUrlError: true }), makeChannel());
  assert.ok(firstText("base url unreadable"));
});

test("showDiagnostics reports a report build failure", async () => {
  reset();
  withSettings();
  scenario.collectThrows = true;
  await diagnosticsCommands.showDiagnostics(makeContext(), makeProvider(), makeChannel());
  assert.ok(firstText("failed to build the report"));
});

test("showDiagnostics reports a credential read failure", async () => {
  reset();
  withSettings();
  const provider = { ...makeProvider(), trackedModelIds: () => { throw new Error("cache corrupt"); } };
  await diagnosticsCommands.showDiagnostics(makeContext(), provider, makeChannel());
  assert.ok(firstText("cache corrupt"));
});

test("copyDiagnostics writes the redacted report to the clipboard", async () => {
  reset();
  withSettings({ "nanBuilders.profiles": ["work"] });
  await diagnosticsCommands.copyDiagnostics(makeContext({ "nanBuilders.apiKey.work": "sk-work" }), makeProvider());
  assert.equal(scenario.clipboard.length, 1);
  assert.ok(!String(scenario.clipboard[0]).includes("sk-work"));
  assert.ok(firstText("copied"));
});

test("copyDiagnostics reports a clipboard failure", async () => {
  reset();
  withSettings();
  scenario.clipboardThrows = true;
  await diagnosticsCommands.copyDiagnostics(makeContext(), makeProvider());
  assert.ok(firstText("could not copy the diagnostics report"));
});

test("copyDiagnostics reports a snapshot failure", async () => {
  reset();
  withSettings();
  scenario.secretsThrows = true;
  await diagnosticsCommands.copyDiagnostics(makeContext(), makeProvider());
  assert.ok(firstText("failed to read the stored key list"));
});
