import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_INLINE_ENABLED,
  INLINE_ENABLED_SETTING,
  resolveInlineEnabled,
  toggleInlineCompletions,
} from "../src/inlineCompletionToggle";

test("the pause flag is on unless it is explicitly false (#226)", () => {
  assert.equal(DEFAULT_INLINE_ENABLED, true);
  assert.equal(resolveInlineEnabled(undefined), true);
  assert.equal(resolveInlineEnabled("false"), true, "a malformed value must not disable a feature");
  assert.equal(resolveInlineEnabled(0), true);
  assert.equal(resolveInlineEnabled(false), false);
  assert.equal(resolveInlineEnabled(true), true);
  assert.equal(INLINE_ENABLED_SETTING, "inlineCompletionsEnabled");
});

test("toggling pauses completions and keeps the model choice (#226)", () => {
  const paused = toggleInlineCompletions(true, true);
  assert.equal(paused.enabled, false);
  assert.match(paused.message, /are off/);
  assert.match(paused.message, /completion model setting is kept/);
  // Resuming is the inverse, and it must not need a model pick.
  const resumed = toggleInlineCompletions(false, true);
  assert.equal(resumed.enabled, true);
  assert.equal(resumed.message, "NaN Builders inline completions are on.");
});

test("resuming with no completion model names the missing step (#226)", () => {
  const resumed = toggleInlineCompletions(false, false);
  assert.equal(resumed.enabled, true);
  assert.match(resumed.message, /no completion model is set/);
  assert.match(resumed.message, /Set Completion Model/);
});

test("the toggle never interpolates the model id into the notification (#226)", () => {
  // Model ids come from the gateway catalog; the notification surface renders
  // codicons and links, so the id must not reach it.
  for (const state of [toggleInlineCompletions(true, true), toggleInlineCompletions(false, true)]) {
    assert.equal(state.message.includes("$("), false);
    assert.equal(state.message.includes("`"), false);
  }
});
