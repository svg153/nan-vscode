import assert from "node:assert/strict";
import test from "node:test";
import { clearLocalUsageHistory, type ClearUsageDeps } from "../src/clearUsageCommand";

interface Harness {
  deps: ClearUsageDeps;
  infos: string[];
  errors: string[];
  clearCalls: number;
}

function harness(options: { hasHistory: boolean; clearSucceeds: boolean; confirms: boolean }): Harness {
  const infos: string[] = [];
  const errors: string[] = [];
  const state = { clearCalls: 0 };
  const deps: ClearUsageDeps = {
    hasHistory: () => options.hasHistory,
    clearHistory: async () => {
      state.clearCalls += 1;
      return options.clearSucceeds;
    },
    confirmClear: async () => options.confirms,
    report: (message) => infos.push(message),
    reportError: (message) => errors.push(message),
  };
  return { deps, infos, errors, get clearCalls() { return state.clearCalls; } };
}

test("confirm path clears history and reports success", async () => {
  const h = harness({ hasHistory: true, clearSucceeds: true, confirms: true });
  const outcome = await clearLocalUsageHistory(h.deps);
  assert.equal(outcome, "cleared");
  assert.equal(h.clearCalls, 1);
  assert.deepEqual(h.infos, ["NaN Builders local usage history cleared."]);
  assert.deepEqual(h.errors, []);
});

test("cancel path leaves history untouched", async () => {
  let cleared = false;
  const deps: ClearUsageDeps = {
    hasHistory: () => true,
    clearHistory: async () => {
      cleared = true;
      return true;
    },
    confirmClear: async () => false,
    report: () => {},
    reportError: () => {},
  };
  const outcome = await clearLocalUsageHistory(deps);
  assert.equal(outcome, "cancelled");
  assert.equal(cleared, false);
});

test("empty history reports there is nothing to clear without asking", async () => {
  let asked = false;
  const infos: string[] = [];
  const deps: ClearUsageDeps = {
    hasHistory: () => false,
    clearHistory: async () => true,
    confirmClear: async () => {
      asked = true;
      return true;
    },
    report: (message) => infos.push(message),
    reportError: () => {},
  };
  const outcome = await clearLocalUsageHistory(deps);
  assert.equal(outcome, "empty");
  assert.equal(asked, false);
  assert.deepEqual(infos, ["There is no NaN Builders local usage history to clear."]);
});

test("persistence failure reports an error", async () => {
  const errors: string[] = [];
  const deps: ClearUsageDeps = {
    hasHistory: () => true,
    clearHistory: async () => false,
    confirmClear: async () => true,
    report: () => {},
    reportError: (message) => errors.push(message),
  };
  const outcome = await clearLocalUsageHistory(deps);
  assert.equal(outcome, "failed");
  assert.equal(errors.length, 1);
});