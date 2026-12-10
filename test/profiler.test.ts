import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  Profiler,
  getModelStats,
  computeTrends,
  parseProfileEntries,
  PROFILER_STORAGE_KEY,
  type ProfilerMemento,
} from "../src/profiler";

/** In-memory stand-in for `context.globalState`. */
class FakeMemento implements ProfilerMemento {
  readonly store = new Map<string, unknown>();
  updateCount = 0;

  get<T>(key: string): T | undefined {
    return this.store.get(key) as T | undefined;
  }

  update(key: string, value: unknown): Thenable<void> {
    this.updateCount += 1;
    this.store.set(key, value);
    return Promise.resolve();
  }
}

test("Profiler records entries and caps at MAX_ENTRIES", () => {
  const p = new Profiler();
  for (let i = 0; i < 25; i++) {
    p.record(`model-${i}`, 100 + i, 200 + i, 500 + i, 10, 20);
  }
  assert.equal(p.getEntries().length, 20);
  // Most recent first
  assert.equal(p.getEntries()[0].modelId, "model-24");
});

test("Profiler.getStats aggregates correctly", () => {
  const p = new Profiler();
  p.record("model-a", 100, 200, 500, 10, 20);
  p.record("model-a", 200, 300, 700, 30, 40);
  p.record("model-b", 150, 250, 600, 15, 25);

  const stats = p.getStats();
  assert.equal(stats.requestCount, 3);
  assert.equal(stats.totalPromptTokens, 55);
  assert.equal(stats.totalCompletionTokens, 85);
  assert.equal(stats.avgRequestLatencyMs, Math.round((100 + 200 + 150) / 3));
  assert.equal(stats.avgFirstTokenMs, Math.round((200 + 300 + 250) / 3));
  assert.equal(stats.avgTotalMs, Math.round((500 + 700 + 600) / 3));
  assert.equal(stats.minRequestLatencyMs, 100);
  assert.equal(stats.maxRequestLatencyMs, 200);
  assert.equal(stats.minTotalMs, 500);
  assert.equal(stats.maxTotalMs, 700);
});

test("Profiler.getStats returns zeros when empty", () => {
  const p = new Profiler();
  const stats = p.getStats();
  assert.equal(stats.requestCount, 0);
  assert.equal(stats.avgRequestLatencyMs, 0);
  assert.equal(stats.totalPromptTokens, 0);
});

test("Profiler.getStats excludes entries without first token from average", () => {
  const p = new Profiler();
  p.record("model-a", 100, 200, 500, 10, 20);
  p.record("model-a", 150, -1, 600, 15, 25);  // -1 means no text token
  p.record("model-a", 200, 300, 700, 30, 40);

  const stats = p.getStats();
  assert.equal(stats.requestCount, 3);
  // Average first token should only include entries with firstTokenMs >= 0
  assert.equal(stats.avgFirstTokenMs, Math.round((200 + 300) / 2));
});

test("Profiler.clear resets entries", () => {
  const p = new Profiler();
  p.record("model-x", 100, 200, 500, 10, 20);
  p.clear();
  assert.equal(p.getEntries().length, 0);
  assert.equal(p.getStats().requestCount, 0);
});

test("getModelStats groups by model and computes averages", () => {
  const p = new Profiler();
  p.record("model-a", 100, 200, 500, 10, 20);
  p.record("model-a", 200, 300, 700, 30, 40);
  p.record("model-b", 150, 250, 600, 15, 25);

  const stats = getModelStats(p.getEntries());
  const a = stats.get("model-a");
  assert.ok(a);
  assert.equal(a.count, 2);
  assert.equal(a.avgLatency, Math.round((500 + 700) / 2));
  assert.equal(a.totalPrompt, 40);
  assert.equal(a.totalCompletion, 60);

  const b = stats.get("model-b");
  assert.ok(b);
  assert.equal(b.count, 1);
  assert.equal(b.avgLatency, 600);
  assert.equal(b.totalPrompt, 15);
  assert.equal(b.totalCompletion, 25);
});

test("Profiler persists entries and restores the last 20 on reload", () => {
  const memento = new FakeMemento();
  const first = new Profiler(memento);
  for (let i = 0; i < 25; i++) {
    first.record(`model-${i}`, 100 + i, 200 + i, 500 + i, 10, 20);
  }
  const persisted = memento.store.get(PROFILER_STORAGE_KEY);
  assert.ok(Array.isArray(persisted));
  assert.equal((persisted as unknown[]).length, 20);

  // Simulate a reload: a new Profiler reading the same memento.
  const reloaded = new Profiler(memento);
  assert.equal(reloaded.getEntries().length, 20);
  assert.equal(reloaded.getEntries()[0].modelId, "model-24");
  assert.equal(reloaded.getEntries()[19].modelId, "model-5");
});

test("Profiler persists an empty window after clear", () => {
  const memento = new FakeMemento();
  const p = new Profiler(memento);
  p.record("model-x", 100, 200, 500, 10, 20);
  p.clear();
  const reloaded = new Profiler(memento);
  assert.equal(reloaded.getEntries().length, 0);
});

test("resetProfiler command is declared in the manifest and wired in activate", () => {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8")) as {
    activationEvents?: string[];
    contributes?: { commands?: { command: string; title: string }[] };
  };
  assert.ok(manifest.activationEvents?.includes("onCommand:nanBuilders.resetProfiler"));
  const contribution = manifest.contributes?.commands?.find((c) => c.command === "nanBuilders.resetProfiler");
  assert.ok(contribution, "resetProfiler must appear in contributes.commands");
  assert.equal(contribution.title, "Reset Profiling Data");

  const extensionSource = readFileSync(resolve(__dirname, "../../src/extension.ts"), "utf8");
  assert.ok(
    extensionSource.includes("registerCommand(PUBLIC_COMMANDS.resetProfiler"),
    "extension.ts must register the resetProfiler command",
  );
  assert.ok(extensionSource.includes("profiler.clear()"), "resetProfiler must call Profiler.clear()");
});

test("parseProfileEntries drops malformed persisted entries", () => {
  const valid = {
    modelId: "model-a",
    requestLatencyMs: 100,
    firstTokenMs: 200,
    totalMs: 500,
    promptTokens: 10,
    completionTokens: 20,
    timestamp: 1_700_000_000_000,
  };
  const parsed = parseProfileEntries([
    valid,
    { ...valid, modelId: "" },
    { ...valid, requestLatencyMs: "fast" },
    { ...valid, totalMs: Number.NaN },
    null,
    "nonsense",
    { ...valid, timestamp: undefined },
  ]);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].modelId, "model-a");

  assert.deepEqual(parseProfileEntries(undefined), []);
  assert.deepEqual(parseProfileEntries("not-an-array"), []);
});

test("parseProfileEntries strips unknown fields from persisted entries", () => {
  const polluted = {
    modelId: "model-a",
    requestLatencyMs: 100,
    firstTokenMs: 200,
    totalMs: 500,
    promptTokens: 10,
    completionTokens: 20,
    timestamp: 1_700_000_000_000,
    prompt: "secret content",
    response: "more content",
  };
  const [entry] = parseProfileEntries([polluted]);
  assert.ok(entry);
  assert.deepEqual(new Set(Object.keys(entry)), new Set([
    "completionTokens",
    "firstTokenMs",
    "modelId",
    "promptTokens",
    "requestLatencyMs",
    "timestamp",
    "totalMs",
  ]));
});

test("parseProfileEntries caps at MAX_ENTRIES", () => {
  const entries = Array.from({ length: 30 }, (_, i) => ({
    modelId: `model-${i}`,
    requestLatencyMs: 100,
    firstTokenMs: 200,
    totalMs: 500,
    promptTokens: 10,
    completionTokens: 20,
    timestamp: 1_700_000_000_000,
  }));
  assert.equal(parseProfileEntries(entries).length, 20);
});

test("computeTrends returns min/avg/p95 per phase", () => {
  const p = new Profiler();
  for (let i = 1; i <= 20; i++) {
    p.record("model-a", i, i * 2, i * 10, 10, 20);
  }
  const trends = computeTrends(p.getEntries());
  assert.deepEqual(trends.map((t) => t.phase), ["request", "firstToken", "total"]);

  const request = trends[0];
  assert.equal(request.count, 20);
  assert.equal(request.min, 1);
  assert.equal(request.avg, 11); // round(10.5)
  // Nearest-rank p95 over sorted 1..20: index ceil(0.95*20)-1 = 18 → 19
  assert.equal(request.p95, 19);

  const total = trends[2];
  assert.equal(total.min, 10);
  assert.equal(total.p95, 190); // sorted 10..200, index 18 → 190
});

test("computeTrends excludes first-token gaps and returns empty for no entries", () => {
  const p = new Profiler();
  p.record("model-a", 100, 200, 500, 10, 20);
  p.record("model-a", 150, -1, 600, 15, 25);
  const trends = computeTrends(p.getEntries());
  const firstToken = trends.find((t) => t.phase === "firstToken");
  assert.ok(firstToken);
  assert.equal(firstToken.count, 1);
  assert.equal(firstToken.avg, 200);

  assert.deepEqual(computeTrends([]), []);
});

test("Profiler without storage stays in-memory only", () => {
  const p = new Profiler();
  p.record("model-x", 100, 200, 500, 10, 20);
  assert.equal(p.getEntries().length, 1);
});