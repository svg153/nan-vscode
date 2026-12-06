import assert from "node:assert/strict";
import test from "node:test";

import { completionToggleMessage, nextCompletionToggle } from "../src/completionToggle.js";

test("pause when a completion model is configured", () => {
  assert.deepEqual(nextCompletionToggle("gpt-5-mini", undefined), {
    kind: "pause",
    model: "gpt-5-mini",
  });
});

test("resume with the remembered model when completions are off", () => {
  assert.deepEqual(nextCompletionToggle("", "gpt-5-mini"), {
    kind: "resume",
    model: "gpt-5-mini",
  });
});

test("whitespace-only values count as off and empty memory", () => {
  assert.deepEqual(nextCompletionToggle("   ", "  "), { kind: "pick" });
});

test("falls back to the picker when nothing was remembered", () => {
  assert.deepEqual(nextCompletionToggle("", undefined), { kind: "pick" });
});

test("messages describe pause and resume, picker is silent", () => {
  assert.match(completionToggleMessage({ kind: "pause", model: "m1" }), /paused \(was m1\)/);
  assert.match(completionToggleMessage({ kind: "resume", model: "m1" }), /resumed with m1/);
  assert.equal(completionToggleMessage({ kind: "pick" }), "");
});