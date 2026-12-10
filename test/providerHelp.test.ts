import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import type * as vscode from "vscode";
import { DEFAULT_MAX_RETRIES } from "../src/retry";
import { COMMAND_TITLES, PUBLIC_COMMANDS } from "../src/constants";
import { Profiler } from "../src/profiler";
import { DEFAULT_MAX_PARALLEL_REQUESTS, SlotQueueRegistry } from "../src/openai/slotQueue";

type ModuleLoader = {
  _load: (request: string, parent: NodeJS.Module | null, isMain: boolean) => unknown;
};

class FakeEventEmitter {
  readonly event = () => ({ dispose: () => undefined });

  fire(): void {}

  dispose(): void {}
}

class FakeLanguageModelTextPart {
  constructor(readonly value: string) {}
}

const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as ModuleLoader;
const originalLoad = moduleLoader._load;
const originalFetch = globalThis.fetch;
const settings = new Map<string, unknown>();
const vscodeStub = {
  CancellationTokenSource: class {
    token = {
      isCancellationRequested: false,
      onCancellationRequested: () => ({ dispose: () => undefined }),
    };
    dispose(): void {
      /* no-op for unit tests */
    }
  },
  EventEmitter: FakeEventEmitter,
  extensions: { getExtension: () => undefined },
  LanguageModelChatMessageRole: { User: 1, Assistant: 2 },
  LanguageModelChatToolMode: { Auto: 1, Required: 2 },
  LanguageModelTextPart: FakeLanguageModelTextPart,
  LanguageModelToolCallPart: class {
    constructor(
      readonly callId: string,
      readonly name: string,
      readonly input: Record<string, unknown>,
    ) {}
  },
  version: "test",
  window: { showInputBox: async () => undefined },
  workspace: {
    getConfiguration: () => ({
      get: (key: string, defaultValue: unknown) => settings.get(key) ?? defaultValue,
    }),
  },
};

moduleLoader._load = (request, parent, isMain) =>
  request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);

let NanChatModelProvider: typeof import("../src/provider").NanChatModelProvider;
let buildHelpOverview: typeof import("../src/provider").buildHelpOverview;
let isHelpRequest: typeof import("../src/provider").isHelpRequest;
try {
  const providerModule = moduleRequire("../src/provider") as typeof import("../src/provider");
  NanChatModelProvider = providerModule.NanChatModelProvider;
  buildHelpOverview = providerModule.buildHelpOverview;
  isHelpRequest = providerModule.isHelpRequest;
} finally {
  moduleLoader._load = originalLoad;
}

function chatMessage(text: string): vscode.LanguageModelChatRequestMessage {
  return {
    role: 1 as vscode.LanguageModelChatMessageRole,
    name: "user",
    content: [{ value: text } as unknown as vscode.LanguageModelTextPart],
  };
}

function chatToolCallMessage(): vscode.LanguageModelChatRequestMessage {
  return {
    role: 2 as vscode.LanguageModelChatMessageRole,
    name: "assistant",
    content: [
      {
        callId: "call-1",
        name: "someTool",
        input: { value: "not user text" },
      } as unknown as vscode.LanguageModelToolCallPart,
    ],
  };
}

function createHarness(fetcher: typeof fetch, apiKey: string | undefined = "unit-test-key") {
  settings.clear();
  settings.set("apiBaseUrl", "https://unit.test/v1/");
  settings.set("includeUnknownModels", false);
  settings.set("modelCacheSeconds", 300);
  const calls: string[] = [];
  globalThis.fetch = async (input, init) => {
    calls.push(String(input));
    return fetcher(input, init);
  };
  const secrets: vscode.SecretStorage = {
    keys: async () => (apiKey === undefined ? [] : ["NaN_API_KEY"]),
    get: async () => apiKey,
    store: async () => undefined,
    delete: async () => undefined,
    onDidChange: () => ({ dispose: () => undefined }),
  };
  const values = new Map<string, unknown>();
  const globalState = {
    keys: () => [...values.keys()],
    get: <T>(key: string, defaultValue?: T) => (values.has(key) ? (values.get(key) as T) : defaultValue),
    update: (key: string, value: unknown) => {
      if (value === undefined) {
        values.delete(key);
      } else {
        values.set(key, value);
      }
      return Promise.resolve();
    },
    setKeysForSync: () => undefined,
  } as unknown as vscode.ExtensionContext["globalState"];
  const provider = new NanChatModelProvider(
    { secrets, globalState },
    { record: async () => undefined },
    new Profiler(),
    { authorize: async () => undefined },
    new SlotQueueRegistry(DEFAULT_MAX_PARALLEL_REQUESTS),
  );
  return { provider, calls };
}

function sseResponse(): Response {
  const body =
    `data: ${JSON.stringify({ choices: [{ delta: { content: "ok" } }] })}\n\ndata: [DONE]\n\n`;
  return new Response(body, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

const noFetch: typeof fetch = async () => {
  throw new Error("fetch must not be called for local pseudo-commands");
};

test.afterEach(() => {
  globalThis.fetch = originalFetch;
});

function chatResponse(
  provider: InstanceType<typeof NanChatModelProvider>,
  model: vscode.LanguageModelChatInformation,
  messages: readonly vscode.LanguageModelChatRequestMessage[],
  reported: unknown[],
): Promise<unknown> {
  return provider
    .provideLanguageModelChatResponse(
      model,
      messages,
      { toolMode: 1 as vscode.LanguageModelChatToolMode },
      { report: (part) => reported.push(part) },
      { isCancellationRequested: false, onCancellationRequested: () => ({ dispose: () => undefined }) },
    )
    .then(
      () => undefined,
      (error: unknown) => error,
    );
}

const testModel = {
  id: "test-model",
  name: "Test Model",
  family: "test",
  version: "1.0.0",
  maxInputTokens: 4096,
  maxOutputTokens: 1024,
} as unknown as vscode.LanguageModelChatInformation;

test("isHelpRequest detects /help and /capabilities at the start of the last message", () => {
  assert.equal(isHelpRequest([chatMessage("/help")]), true);
  assert.equal(isHelpRequest([chatMessage("/capabilities")]), true);
  assert.equal(isHelpRequest([chatMessage("  /HELP  extra args")]), true);
  assert.equal(isHelpRequest([chatMessage("/help"), chatMessage("follow-up")]), false);
});

test("isHelpRequest ignores normal text, prefixes of commands, and non-text parts", () => {
  assert.equal(isHelpRequest([chatMessage("/helpful answer please")]), false);
  assert.equal(isHelpRequest([chatMessage("how do I use /help?")]), false);
  assert.equal(isHelpRequest([chatMessage("")]), false);
  assert.equal(isHelpRequest([chatToolCallMessage()]), false);
  assert.equal(isHelpRequest([]), false);
});

test("buildHelpOverview lists models, public commands, and limits", () => {
  const overview = buildHelpOverview(["model-a", "model-b"]);
  assert.match(overview, /model-a/);
  assert.match(overview, /model-b/);
  // Every public command is listed by its contributed title, which is what the
  // Command Palette matches; raw ids send the user to a search that finds
  // nothing (#598).
  for (const command of Object.keys(PUBLIC_COMMANDS) as (keyof typeof PUBLIC_COMMANDS)[]) {
    assert.ok(
      overview.includes(`\`NaN Builders: ${COMMAND_TITLES[command]}\``),
      `help must list "${command}" by title`,
    );
    assert.equal(overview.includes(command), false, `help must not print the raw id ${command}`);
  }
  assert.match(overview, new RegExp(String(DEFAULT_MAX_PARALLEL_REQUESTS)));
  assert.match(overview, new RegExp(String(DEFAULT_MAX_RETRIES)));
});

test("buildHelpOverview escapes gateway model ids so they cannot render markup (#598)", () => {
  const hostile = "[click](https://evil.example) $(zap) *bold*";
  const overview = buildHelpOverview([hostile]);

  // The literal id never reaches the rendered Markdown unescaped.
  assert.equal(overview.includes("[click](https://evil.example)"), false);
  assert.equal(overview.includes("$(zap)"), false);
  assert.ok(overview.includes("\\[click\\]\\(https://evil.example\\)"), "brackets are escaped");
  // The sanitiser now also breaks the codicon opener before escaping runs, so
  // no `$(` sequence survives to be parsed as a theme icon (#619).
  assert.equal(overview.includes("$("), false);
});

test("/help reports the overview without any gateway call, even without an API key", async () => {
  const { provider, calls } = createHarness(noFetch, undefined);
  const reported: unknown[] = [];
  const outcome = await chatResponse(provider, testModel, [chatMessage("/help")], reported);
  assert.equal(outcome, undefined);
  assert.equal(calls.length, 0);
  assert.equal(reported.length, 1);
  const part = reported[0] as FakeLanguageModelTextPart;
  assert.ok(part instanceof FakeLanguageModelTextPart);
  assert.match(part.value, /NaN Builders/);
  assert.match(part.value, /NaN Builders: Manage Provider/);
});

test("/capabilities behaves like /help with no fetch and no key needed", async () => {
  const { provider, calls } = createHarness(noFetch, undefined);
  const reported: unknown[] = [];
  const outcome = await chatResponse(provider, testModel, [chatMessage("/capabilities")], reported);
  assert.equal(outcome, undefined);
  assert.equal(calls.length, 0);
  assert.equal(reported.length, 1);
  const part = reported[0] as FakeLanguageModelTextPart;
  assert.match(part.value, /NaN Builders/);
});

test("a normal message still reaches the gateway unchanged", async () => {
  const { provider, calls } = createHarness(async () => sseResponse());
  const reported: unknown[] = [];
  const outcome = await chatResponse(provider, testModel, [chatMessage("hello")], reported);
  assert.equal(outcome, undefined);
  assert.equal(calls.length, 1);
  assert.match(calls[0], /unit\.test/);
  assert.ok(
    reported.some(
      (part) =>
        part instanceof FakeLanguageModelTextPart &&
        (part as FakeLanguageModelTextPart).value === "ok",
    ),
  );
});