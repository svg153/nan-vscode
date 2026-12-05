import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  COMPLETION_PAUSED_KEY,
  SET_COMPLETION_MODEL_COMMAND,
  decideInlineCompletionToggle,
  resolveInlineRegistration,
  resumeOnModelSelection,
} from "../src/completionToggle";

test("paused flag flips to paused when a model is configured", () => {
  const decision = decideInlineCompletionToggle(false, "gpt-5.3-codex");
  assert.equal(decision.kind, "paused");
  assert.match(decision.message, /paused/i);
});

test("toggling while paused resumes with the configured model", () => {
  const decision = decideInlineCompletionToggle(true, "gpt-5.3-codex");
  assert.equal(decision.kind, "resumed");
  assert.match(decision.message, /gpt-5\.3-codex/);
});

test("toggling without a configured model warns and points to the picker", () => {
  const decision = decideInlineCompletionToggle(false, "");
  assert.equal(decision.kind, "no-model");
  assert.match(decision.message, /Set Inline Completion Model/);
  assert.equal(SET_COMPLETION_MODEL_COMMAND, "nanBuilders.setCompletionModel");
});

test("a whitespace-only model counts as no model", () => {
  assert.equal(decideInlineCompletionToggle(false, "   ").kind, "no-model");
});

test("registration happens only with a model and no pause", () => {
  assert.equal(resolveInlineRegistration("gpt-5.3-codex", false), "register");
  assert.equal(resolveInlineRegistration("gpt-5.3-codex", true), "unregister");
  assert.equal(resolveInlineRegistration("", false), "unregister");
  assert.equal(resolveInlineRegistration("  ", true), "unregister");
});

test("paused completions send no requests even with the model kept", () => {
  // The model setting is untouched while paused, so resume needs no picker.
  const paused = decideInlineCompletionToggle(false, "gpt-5.3-codex");
  const model = "gpt-5.3-codex";
  assert.equal(resolveInlineRegistration(model, paused.kind === "paused"), "unregister");
  const resumed = decideInlineCompletionToggle(true, model);
  assert.equal(resolveInlineRegistration(model, resumed.kind === "paused"), "register");
});

test("pause state key is a stable globalState key", () => {
  assert.equal(COMPLETION_PAUSED_KEY, "nanBuilders.inlineCompletionsPaused");
});

test("selecting a model resumes completions even when paused", () => {
  // Setting a model (or re-selecting the current one) clears a stale pause so
  // the "now use X" message is not lying while the provider is unregistered.
  assert.equal(resumeOnModelSelection("gpt-5.3-codex"), true);
  assert.equal(resumeOnModelSelection("  gpt-5.3-codex  "), true);
  assert.equal(resumeOnModelSelection(""), false);
  assert.equal(resumeOnModelSelection("   "), false);
});
test("README declares the pause is per-window and promises no cross-window sync", () => {
  // #252: globalState has no cross-window change event, so the docs must not
  // promise that pausing in one window stops completions in other windows.
  const readme = readFileSync(resolve(__dirname, "../../README.md"), "utf8");
  assert.doesNotMatch(readme, /other open windows stop/i);
  assert.match(readme, /per-window/i);
  assert.match(readme, /does not push `globalState` changes to other open windows/i);
});
