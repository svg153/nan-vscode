import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

// The provider imports `vscode` for configuration, Range and the extension
// version, so the module is stubbed before it is loaded (same pattern as
// test/modelStatusBar.test.ts). Everything else is injected (#578).
const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as {
  _load: (request: string, parent: object, isMain: boolean) => unknown;
};
const originalLoad = moduleLoader._load;

const settings: Record<string, unknown> = {
  completionModel: "glm5.3-flash",
  completionExcludedLanguages: ["plaintext"],
  completionExcludedGlobs: ["**/.env*"],
  completionDebounceMs: 0,
};

const vscodeStub = {
  Range: class {
    constructor(
      readonly start: unknown,
      readonly end: unknown,
    ) {}
  },
  workspace: {
    getConfiguration: () => ({
      get: (key: string, fallback?: unknown) => (key in settings ? settings[key] : fallback),
    }),
  },
  extensions: {
    getExtension: () => ({ packageJSON: { version: "0.0.0-test" } }),
  },
};

moduleLoader._load = (request, parent, isMain) =>
  request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);

type ProviderModule = typeof import("../src/inlineCompletionProvider");
const { NanInlineCompletionProvider } = moduleRequire("../src/inlineCompletionProvider") as ProviderModule;

const ORIGINAL_FETCH = globalThis.fetch;

function documentFor(languageId: string, text = "const value = ", fsPath = "/tmp/app.ts") {
  return {
    languageId,
    uri: { fsPath },
    getText: () => text,
    offsetAt: () => text.length,
  } as never;
}

function position() {
  return {} as never;
}

function token(initiallyCancelled = false) {
  const listeners: Array<() => void> = [];
  return {
    isCancellationRequested: initiallyCancelled,
    onCancellationRequested(listener: () => void) {
      listeners.push(listener);
      return {
        dispose: () => {
          const index = listeners.indexOf(listener);
          if (index >= 0) {
            listeners.splice(index, 1);
          }
        },
      };
    },
    cancel(): void {
      for (const listener of listeners) {
        listener();
      }
    },
    listenerCount: () => listeners.length,
  } as never;
}

function makeProvider(overrides: { secrets?: Record<string, string>; recorded?: unknown[] } = {}) {
  const secrets = overrides.secrets ?? { "nanBuilders.apiKey": "sk-test" };
  const recorded = overrides.recorded ?? [];
  const provider = new NanInlineCompletionProvider(
    {
      get: (name: string) => Promise.resolve(secrets[name]),
    } as never,
    { authorize: () => Promise.resolve() } as never,
    { acquire: () => Promise.resolve({ release: () => {} }) } as never,
    { record: (modelId: string, usage: unknown) => Promise.resolve(recorded.push({ modelId, usage })) } as never,
  );
  return { provider, recorded };
}

function jsonCompletion(text: string): Response {
  return new Response(
    JSON.stringify({
      choices: [{ text }],
      // Usage is what the tracker records; a payload without it is skipped.
      usage: { prompt_tokens: 3, completion_tokens: 1, total_tokens: 4 },
    }),
    {
      status: 200,
      headers: { "Content-Type": "application/json" },
    },
  );
}

/** The usage write is fire-and-forget, so let its promise chain settle. */
function settle(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test("an excluded language makes no request and records no usage (#578)", async () => {
  let fetched = 0;
  globalThis.fetch = (() => {
    fetched += 1;
    return Promise.resolve(jsonCompletion("never"));
  }) as unknown as typeof fetch;
  const { provider, recorded } = makeProvider();

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("plaintext"),
      position(),
      {} as never,
      token(),
    );
    assert.equal(items, undefined);
    assert.equal(fetched, 0, "an excluded document costs no request");
    assert.deepEqual(recorded, []);
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("an excluded glob makes no request (#578)", async () => {
  let fetched = 0;
  globalThis.fetch = (() => {
    fetched += 1;
    return Promise.resolve(jsonCompletion("never"));
  }) as unknown as typeof fetch;
  const { provider } = makeProvider();

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript", "API_KEY=", "/repo/.env.local"),
      position(),
      {} as never,
      token(),
    );
    assert.equal(items, undefined);
    assert.equal(fetched, 0);
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("a paused inline-completions setting makes no request (#226)", async () => {
  let fetched = 0;
  globalThis.fetch = (() => {
    fetched += 1;
    return Promise.resolve(jsonCompletion("never"));
  }) as unknown as typeof fetch;
  const { provider, recorded } = makeProvider();
  // The model is still set; only the pause flag changed.
  settings.inlineCompletionsEnabled = false;

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    assert.equal(items, undefined);
    assert.equal(fetched, 0, "paused completions cost no request and no key lookup");
    assert.deepEqual(recorded, []);
  } finally {
    delete settings.inlineCompletionsEnabled;
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("resuming inline completions works without re-picking a model (#226)", async () => {
  globalThis.fetch = (() => Promise.resolve(jsonCompletion("1;"))) as unknown as typeof fetch;
  const { provider } = makeProvider();
  settings.inlineCompletionsEnabled = true;

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    assert.ok(Array.isArray(items), "the kept completionModel resumes suggestions");
  } finally {
    delete settings.inlineCompletionsEnabled;
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("a successful completion is returned and its usage recorded (#578)", async () => {
  globalThis.fetch = (() =>
    Promise.resolve(jsonCompletion("1;"))) as unknown as typeof fetch;
  const { provider, recorded } = makeProvider();

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    assert.ok(items);
    assert.equal(items[0]?.insertText, "1;");
    await settle();
    assert.equal(recorded.length, 1, "exactly one usage record for the accepted request");
    assert.equal((recorded[0] as { modelId: string }).modelId, "glm5.3-flash");
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("a new trigger aborts the previous request, which records no usage (#578)", async () => {
  const resolvers: Array<(response: Response) => void> = [];
  globalThis.fetch = ((_url: string, init?: RequestInit) =>
    new Promise<Response>((resolve, reject) => {
      resolvers.push(resolve);
      init?.signal?.addEventListener("abort", () =>
        reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
      );
    })) as unknown as typeof fetch;
  const { provider, recorded } = makeProvider();

  try {
    const first = provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    // Let the first request reach its fetch before the second trigger.
    await new Promise((resolve) => setTimeout(resolve, 5));
    const second = provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(resolvers.length, 2, "both triggers reached the gateway");

    resolvers[1]?.(jsonCompletion("second"));
    const secondItems = await second;
    const firstItems = await first;

    assert.equal(firstItems, undefined, "the superseded request yields no ghost text");
    assert.ok(secondItems);
    assert.equal(secondItems[0]?.insertText, "second");
    await settle();
    assert.equal(recorded.length, 1, "only the accepted request records usage");
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("an already-cancelled token makes no request (#578)", async () => {
  let fetched = 0;
  globalThis.fetch = (() => {
    fetched += 1;
    return Promise.resolve(jsonCompletion("never"));
  }) as unknown as typeof fetch;
  const { provider, recorded } = makeProvider();

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(true),
    );
    assert.equal(items, undefined);
    assert.equal(fetched, 0);
    assert.deepEqual(recorded, []);
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("a missing profile key returns silently without a request (#578)", async () => {
  let fetched = 0;
  globalThis.fetch = (() => {
    fetched += 1;
    return Promise.resolve(jsonCompletion("never"));
  }) as unknown as typeof fetch;
  const { provider } = makeProvider({ secrets: {} });

  try {
    const items = await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      token(),
    );
    assert.equal(items, undefined);
    assert.equal(fetched, 0, "no key means no request");
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
  }
});

test("the cancellation listener is disposed after each request (#578)", async () => {
  globalThis.fetch = (() => Promise.resolve(jsonCompletion("1;"))) as unknown as typeof fetch;
  const { provider } = makeProvider();
  const cancellationToken = token();

  try {
    await provider.provideInlineCompletionItems(
      documentFor("typescript"),
      position(),
      {} as never,
      cancellationToken,
    );
    assert.equal((cancellationToken as unknown as { listenerCount(): number }).listenerCount(), 0);
  } finally {
    globalThis.fetch = ORIGINAL_FETCH;
    moduleLoader._load = originalLoad;
  }
});
