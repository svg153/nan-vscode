import assert from "node:assert/strict";
import test from "node:test";
import { addUsage, formatHistory, hasClearableUsageState, normalizeHistory, type DailyUsage } from "../src/usageHistory";

const today = "2026-09-24";

test("aggregates requests and reported token counts by UTC day and model", () => {
  const history = addUsage([], "glm5.3-flash", { prompt_tokens: 10, completion_tokens: 4 }, today);
  const repeated = addUsage(history, "glm5.3-flash", undefined, today);
  assert.deepEqual(repeated, [{
    date: today,
    modelId: "glm5.3-flash",
    requests: 2,
    promptTokens: 10,
    completionTokens: 4,
  }]);
});

test("drops expired, malformed, and excess history records", () => {
  const input: unknown = [
    { date: "2026-08-24", modelId: "old", requests: 1, promptTokens: 1, completionTokens: 1 },
    { date: today, modelId: "ok", requests: 1, promptTokens: 2, completionTokens: 3 },
    { date: today, modelId: "bad", requests: -1, promptTokens: 0, completionTokens: 0 },
    { date: "not-a-date", modelId: "bad", requests: 1, promptTokens: 0, completionTokens: 0 },
    { date: "2026-02-31", modelId: "bad", requests: 1, promptTokens: 0, completionTokens: 0 },
  ];
  assert.deepEqual(normalizeHistory(input, today), [{
    date: today,
    modelId: "ok",
    requests: 1,
    promptTokens: 2,
    completionTokens: 3,
  }] satisfies DailyUsage[]);
  assert.deepEqual(normalizeHistory({ unexpected: true }, today), []);
});

test("bounds retained data to 30 days and 1000 model/day rows", () => {
  const many: DailyUsage[] = Array.from({ length: 1001 }, (_, i) => ({
    date: today,
    modelId: `model-${i}`,
    requests: 1,
    promptTokens: 0,
    completionTokens: 0,
  }));
  assert.equal(normalizeHistory(many, today).length, 1000);
});

test("shows inline completion usage alongside chat usage for the same day", () => {
  const chat = addUsage([], "glm5.3-flash", { prompt_tokens: 120, completion_tokens: 30 }, today);
  const both = addUsage(chat, "qwen3.8-flash", { prompt_tokens: 4_000, completion_tokens: 64 }, today);

  assert.deepEqual(both, [
    { date: today, modelId: "glm5.3-flash", requests: 1, promptTokens: 120, completionTokens: 30 },
    { date: today, modelId: "qwen3.8-flash", requests: 1, promptTokens: 4_000, completionTokens: 64 },
  ] satisfies DailyUsage[]);

  const formatted = formatHistory(both);
  assert.ok(
    formatted.includes(`glm5.3-flash · 1 request(s) · prompt ${(120).toLocaleString()} + completion 30`),
  );
  assert.ok(
    formatted.includes(
      `qwen3.8-flash · 1 request(s) · prompt ${(4_000).toLocaleString()} + completion 64`,
    ),
  );
});

test("hasClearableUsageState reports state clearHistory would reset (#234)", () => {
  const empty = {
    historyRows: 0,
    modelUsageEntries: 0,
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    lastModel: undefined,
  };
  assert.equal(hasClearableUsageState(empty), false);
  assert.equal(hasClearableUsageState({ ...empty, historyRows: 1 }), true);
  assert.equal(hasClearableUsageState({ ...empty, modelUsageEntries: 1 }), true);
  assert.equal(hasClearableUsageState({ ...empty, requests: 1 }), true);
  assert.equal(hasClearableUsageState({ ...empty, promptTokens: 1 }), true);
  assert.equal(hasClearableUsageState({ ...empty, completionTokens: 1 }), true);
  assert.equal(hasClearableUsageState({ ...empty, lastModel: "glm5.3-flash" }), true);
});
