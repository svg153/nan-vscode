import assert from "node:assert/strict";
import test from "node:test";
import { Profiler, getModelStats } from "../src/profiler";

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