import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test, { after } from "node:test";

// UsageTracker builds a StatusBarItem in its constructor and reads workspace
// configuration while rendering, so stub `vscode` before loading the module
// (same approach as test/modelStatusBar.test.ts).
const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as {
  _load: (request: string, parent: object, isMain: boolean) => unknown;
};
const originalLoad = moduleLoader._load;

const settings: Record<string, unknown> = {};

const vscodeStub = {
  StatusBarAlignment: { Left: 1, Right: 2 },
  ThemeColor: class {
    constructor(readonly id: string) {}
  },
  MarkdownString: class {
    supportThemeIcons = false;
    value = "";
    appendMarkdown(text: string): this {
      this.value += text;
      return this;
    }
  },
  window: {
    createStatusBarItem: () => ({
      text: "",
      tooltip: undefined as unknown,
      backgroundColor: undefined as unknown,
      command: undefined as string | undefined,
      show() {},
      hide() {},
      dispose() {},
    }),
  },
  workspace: {
    getConfiguration: () => ({
      get: (key: string, fallback?: unknown) => (key in settings ? settings[key] : fallback),
    }),
  },
};

moduleLoader._load = (request, parent, isMain) =>
  request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);

// The stub must not outlive this file (#576): any suite loaded afterwards would
// silently receive the fake vscode module instead of failing loudly. The
// assertion lives in the hook so a future edit that drops the restore fails.
after(() => {
  moduleLoader._load = originalLoad;
  assert.equal(moduleLoader._load, originalLoad, "Module._load must be restored");
  for (const key of Object.keys(settings)) {
    delete settings[key];
  }
});

type UsageTrackerModule = typeof import("../src/usageTracker");
const { UsageTracker } = moduleRequire("../src/usageTracker") as UsageTrackerModule;

interface FakeMemento {
  writes: unknown[];
  update(key: string, value: unknown): Promise<void>;
  get<T>(key: string): T | undefined;
}

function fakeMemento(initial?: unknown): FakeMemento {
  const state = new Map<string, unknown>();
  if (initial !== undefined) {
    state.set("nanBuilders.localUsageHistory", initial);
  }
  const writes: unknown[] = [];
  return {
    writes,
    get<T>(key: string): T | undefined {
      return state.get(key) as T | undefined;
    },
    async update(key: string, value: unknown): Promise<void> {
      writes.push(value);
      state.set(key, value);
    },
  };
}

function usage(prompt: number, completion: number) {
  return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
}

test("record accumulates totals and per-model usage (#522)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.record("glm5.3-flash", usage(10, 5) as never);
  await tracker.record("glm5.3-flash", usage(1, 1) as never);
  await tracker.record("qwen3.6", usage(2, 3) as never);
  await tracker.flush();

  const summary = tracker.summary();
  assert.match(summary, /Requests: 3/);
  assert.match(summary, /Prompt tokens: 13/);
  assert.match(summary, /Completion tokens: 9/);
  assert.match(summary, /Last model: qwen3\.6/);
  const quotas = tracker.quotaItems();
  assert.ok(Array.isArray(quotas), "quota items render without throwing");
  const snapshot = storage.writes.at(-1) as Array<{ modelId: string; requests: number }>;
  const byModel = new Map(snapshot.map((row) => [row.modelId, row.requests]));
  assert.equal(byModel.get("glm5.3-flash"), 2);
  assert.equal(byModel.get("qwen3.6"), 1);
});

test("record coalesces bursts into one Memento write (#522)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.flush();
  const writesAfterSetup = storage.writes.length;

  for (let index = 0; index < 10; index += 1) {
    await tracker.record("glm5.3-flash", usage(1, 1) as never);
  }
  const burstWrites = storage.writes.length - writesAfterSetup;
  assert.ok(burstWrites <= 2, "a burst of 10 records must cost at most 2 writes, saw " + burstWrites);

  await tracker.flush();
  const last = storage.writes.at(-1) as Array<{ requests: number; modelId: string }>;
  assert.ok(Array.isArray(last));
  assert.equal(last[0]?.modelId, "glm5.3-flash");
  assert.equal(last[0]?.requests, 10);
});

test("flush persists the pending snapshot without waiting for the debounce (#522)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.record("qwen3.6", usage(4, 6) as never);
  const before = storage.writes.length;

  assert.equal(await tracker.flush(), true);
  assert.equal(storage.writes.length, before + 1);
  const last = storage.writes.at(-1) as Array<{ promptTokens: number; completionTokens: number }>;
  assert.equal(last[0]?.promptTokens, 4);
  assert.equal(last[0]?.completionTokens, 6);
});

test("clearHistory empties totals and persists the empty history (#522)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.record("glm5.3-flash", usage(3, 3) as never);

  assert.equal(await tracker.clearHistory(), true);
  const last = storage.writes.at(-1);
  assert.deepEqual(last, []);
  assert.match(tracker.summary(), /Requests: 0/);
  assert.deepEqual(tracker.historyItems(), [{ label: "No local daily usage history yet" }]);
});

test("dispose flushes usage that was still waiting for the debounce (#522)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.record("qwen3.6", usage(7, 7) as never);
  const before = storage.writes.length;

  tracker.dispose();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.ok(storage.writes.length > before, "dispose must not drop pending usage");
  const last = storage.writes.at(-1) as Array<{ requests: number }>;
  assert.equal(last[0]?.requests, 1);
});

test("record writes the first request before it resolves (#522 follow-up)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);

  await tracker.record("glm5.3-flash", usage(2, 1) as never);

  const last = storage.writes.at(-1) as Array<{ requests: number; promptTokens: number }>;
  assert.equal(last[0]?.requests, 1, "the leading write must land before record resolves");
  assert.equal(last[0]?.promptTokens, 2);
});

test("costItems reports cost unknown until prices are configured (#554)", async () => {
  const storage = fakeMemento();
  const tracker = new UsageTracker(storage as never);
  await tracker.record("glm5.3-flash", usage(1000, 200) as never);
  await tracker.flush();

  for (const item of tracker.costItems()) {
    assert.equal(item.label, "glm5.3-flash");
    assert.match(item.description, /cost unknown/);
  }
});

test("costItems estimates from the configured per-1M prices (#554)", async () => {
  settings.costPer1MInput = 3;
  settings.costPer1MOutput = 15;
  try {
    const storage = fakeMemento();
    const tracker = new UsageTracker(storage as never);
    await tracker.record("glm5.3-flash", usage(1_000_000, 0) as never);
    await tracker.flush();

    const [item] = tracker.costItems();
    assert.ok(item);
    assert.match(item.description, /~\$3\.00 estimated/);
  } finally {
    delete settings.costPer1MInput;
    delete settings.costPer1MOutput;
  }
});
