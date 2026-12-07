import assert from "node:assert/strict";
import test from "node:test";
import { PUBLIC_COMMANDS } from "../src/constants";
import {
  describeModelAvailability,
  modelAvailabilityActionLabel,
  type ModelAvailabilityContext,
} from "../src/modelAvailability";

const base: ModelAvailabilityContext = {
  keyPresent: true,
  discoveryFailed: false,
  discoveredCount: 3,
  offeredCount: 3,
};

test("models available is not a blocked state (#597)", () => {
  assert.equal(describeModelAvailability(base), undefined);
  assert.equal(describeModelAvailability({ ...base, discoveredCount: 1, offeredCount: 1 }), undefined);
});

test("a missing key is reported as the blocker (#597)", () => {
  const guidance = describeModelAvailability({ ...base, keyPresent: false, discoveredCount: 0, offeredCount: 0 });
  assert.ok(guidance);
  assert.equal(guidance.blocked, true);
  assert.match(guidance.message, /No NaN Builders API key is configured/);
  assert.equal(guidance.action, PUBLIC_COMMANDS.manage);
});

test("a recorded discovery failure outranks an empty catalog (#597)", () => {
  // The request never succeeded, so blaming the key or the account would be
  // wrong: the user needs the recorded reason.
  const guidance = describeModelAvailability({
    ...base,
    discoveryFailed: true,
    discoveredCount: 0,
    offeredCount: 0,
  });
  assert.ok(guidance);
  assert.match(guidance.message, /discovery failed/i);
  assert.match(guidance.message, /Test Connection/);
  assert.equal(guidance.action, PUBLIC_COMMANDS.testConnection);
  // It must not repeat the old "configure an API key first" misdiagnosis.
  assert.equal(/configure an API key/i.test(guidance.message), false);
});

test("an accepted key returning nothing points at the account, not the key (#597)", () => {
  const guidance = describeModelAvailability({ ...base, discoveredCount: 0, offeredCount: 0 });
  assert.ok(guidance);
  assert.match(guidance.message, /gateway returned no chat models/);
  assert.match(guidance.message, /Refresh Models/);
  assert.equal(guidance.action, PUBLIC_COMMANDS.showModels);
});

test("everything filtered out is a configuration problem with its count (#597)", () => {
  const guidance = describeModelAvailability({ ...base, discoveredCount: 7, offeredCount: 0 });
  assert.ok(guidance);
  assert.match(guidance.message, /All 7 discovered model/);
  assert.match(guidance.message, /discoveryMode/);
  assert.match(guidance.message, /includeUnknownModels/);
  assert.equal(guidance.action, PUBLIC_COMMANDS.showDiagnostics);
});

test("every guidance action is a real public command (#597)", () => {
  const contexts: ModelAvailabilityContext[] = [
    { ...base, keyPresent: false, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveryFailed: true, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveredCount: 2, offeredCount: 0 },
  ];
  const actions = new Set<string>(Object.values(PUBLIC_COMMANDS));
  for (const context of contexts) {
    const guidance = describeModelAvailability(context);
    assert.ok(guidance?.action, "every blocked state offers an action");
    assert.ok(actions.has(guidance.action), `${guidance.action} must exist in PUBLIC_COMMANDS`);
  }
});

test("no blocked message claims success (#597)", () => {
  const contexts: ModelAvailabilityContext[] = [
    { ...base, keyPresent: false, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveryFailed: true, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveredCount: 0, offeredCount: 0 },
    { ...base, discoveredCount: 2, offeredCount: 0 },
  ];
  for (const context of contexts) {
    const guidance = describeModelAvailability(context);
    assert.equal(/refreshed|are available|is valid/i.test(guidance!.message), false);
  }
});

test("an action button carries the contributed title, never a raw id (#599)", () => {
  assert.equal(
    modelAvailabilityActionLabel(PUBLIC_COMMANDS.manage),
    "NaN Builders: Manage Provider",
  );
  assert.equal(
    modelAvailabilityActionLabel(PUBLIC_COMMANDS.testConnection),
    "NaN Builders: Test Connection",
  );
  // An id that is not public still gets a readable label, not the id itself.
  const fallback = modelAvailabilityActionLabel("some.unknown.command");
  assert.equal(fallback.includes("some.unknown.command"), false);
  assert.match(fallback, /^NaN Builders: /);
});