import assert from "node:assert/strict";
import test from "node:test";
import {
  CONFIRM_CLEAR_HISTORY_LABEL,
  CONFIRM_CLEAR_KEY_LABEL,
  confirmDestructive,
  describeClearHistoryPrompt,
  describeClearKeyPrompt,
} from "../src/destructivePrompt";

/** Records what the prompt asked and answers with a fixed choice. */
function host(answer: string | undefined) {
  const calls: { message: string; modal: boolean; detail: string; actions: string[] }[] = [];
  return {
    calls,
    showWarningMessage(message: string, options: { modal: true; detail: string }, ...actions: string[]) {
      calls.push({ message, modal: options.modal, detail: options.detail, actions });
      return Promise.resolve(answer);
    },
  };
}

test("clearing a key is modal and says it cannot be recovered (#595)", async () => {
  const recording = host(CONFIRM_CLEAR_KEY_LABEL);
  assert.equal(await confirmDestructive(recording, describeClearKeyPrompt()), true);

  assert.equal(recording.calls.length, 1);
  const call = recording.calls[0]!;
  assert.equal(call.modal, true, "a destructive action must block on a modal");
  assert.match(call.message, /Clear the shared NaN Builders API key\?/);
  assert.match(call.detail, /cannot be recovered/);
  assert.deepEqual(call.actions, [CONFIRM_CLEAR_KEY_LABEL]);
});

test("clearing a profile key names the profile and never the secret (#595)", () => {
  const prompt = describeClearKeyPrompt("work");
  assert.match(prompt.title, /profile "work"/);
  assert.match(prompt.detail, /cannot be recovered/);
  // Nothing that could be mistaken for key material reaches the modal.
  assert.equal(/sk-|key=/.test(`${prompt.title} ${prompt.detail}`), false);
});

test("dismissing the key modal keeps the key (#595)", async () => {
  const dismissed = host(undefined);
  assert.equal(await confirmDestructive(dismissed, describeClearKeyPrompt("work")), false);
  // An explicit "Cancel"-style answer is equally a no-op.
  const cancelled = host("Cancel");
  assert.equal(await confirmDestructive(cancelled, describeClearKeyPrompt("work")), false);
});

test("clearing the usage history names every span it erases (#595)", async () => {
  const prompt = describeClearHistoryPrompt();
  assert.equal(prompt.confirmLabel, CONFIRM_CLEAR_HISTORY_LABEL);
  for (const span of [/session/, /per-model/, /30-day/]) {
    assert.match(prompt.detail, span, `the detail must name ${span}`);
  }
  // Exported files survive, and the detail has to say so or users will not clear.
  assert.match(prompt.detail, /exported.*not affected/);

  const recording = host(CONFIRM_CLEAR_HISTORY_LABEL);
  assert.equal(await confirmDestructive(recording, prompt), true);
  assert.equal(recording.calls[0]!.modal, true);
});

test("dismissing the history modal changes nothing (#595)", async () => {
  const recording = host(undefined);
  assert.equal(await confirmDestructive(recording, describeClearHistoryPrompt()), false);
});

test("a same-named-but-different answer is not treated as confirmation (#595)", async () => {
  // Only the exact destructive label proceeds; anything else is a no-op.
  const recording = host("clear key");
  assert.equal(await confirmDestructive(recording, describeClearKeyPrompt()), false);
});
