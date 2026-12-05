import assert from "node:assert/strict";
import test from "node:test";
import {
  buildProviderMenu,
  credentialScope,
  formatConnectionOkMessage,
  formatKeyRemovedMessage,
  formatKeySaveConsentMessage,
  formatKeySavedMessage,
  formatKeyValidMessage,
  formatMissingKeyTestConnectionMessage,
  keyInputPrompts,
  type ProviderMenuState,
} from "../src/providerCommandLogic";

function stateWith(overrides: Partial<ProviderMenuState>): ProviderMenuState {
  return {
    existingKey: true,
    scope: "shared key",
    profiles: [],
    activeProfile: undefined,
    assignmentCount: 0,
    completionModel: "",
    inlinePaused: false,
    ...overrides,
  };
}

test("credentialScope names the active profile or the shared key", () => {
  assert.equal(credentialScope("work"), 'profile "work"');
  assert.equal(credentialScope(undefined), "shared key");
});

test("buildProviderMenu always offers the core actions and links", () => {
  const items = buildProviderMenu(stateWith({}));
  const actions = items.filter((item) => item.action).map((item) => item.action);
  assert.deepEqual(
    actions,
    ["set", "validate", "clear", "completionModel", "toggleCompletions", "profiles", "assign", "dashboard", "docs"],
  );
});

test("buildProviderMenu hides the clear row when no key exists", () => {
  const items = buildProviderMenu(stateWith({ existingKey: false }));
  assert.equal(items.some((item) => item.action === "clear"), false);
  assert.equal(
    items.find((item) => item.action === "validate")?.description,
    "Configure a key first",
  );
});

test("buildProviderMenu shows the unassign row only with assignments", () => {
  assert.equal(buildProviderMenu(stateWith({})).some((item) => item.action === "unassign"), false);
  const items = buildProviderMenu(stateWith({ assignmentCount: 2 }));
  const row = items.find((item) => item.action === "unassign");
  assert.equal(row?.description, "2 profile::model assignment(s) configured");
});

test("buildProviderMenu describes state-dependent rows", () => {
  const items = buildProviderMenu(
    stateWith({ completionModel: "nan-3.5", profiles: ["a", "b"], activeProfile: "b", scope: 'profile "b"' }),
  );
  assert.equal(items.find((item) => item.action === "set")?.description, "A key is configured for the profile \"b\"");
  assert.equal(items.find((item) => item.action === "completionModel")?.description, "Current: nan-3.5");
  assert.equal(items.find((item) => item.action === "profiles")?.description, "2 configured · active: b");
  assert.equal(
    items.find((item) => item.action === "assign")?.description,
    "Route one model with a profile::model entry",
  );
});

test("buildProviderMenu offers the pause toggle with state-dependent labels (#253)", () => {
  const toggleRow = (state: ProviderMenuState) =>
    buildProviderMenu(state).find((item) => item.action === "toggleCompletions");

  const unpaused = toggleRow(stateWith({ completionModel: "nan-3.5" }));
  assert.equal(unpaused?.label, "$(pause) Pause inline completions");
  assert.equal(unpaused?.description, "Keeps the model for a quick resume");

  const paused = toggleRow(stateWith({ completionModel: "nan-3.5", inlinePaused: true }));
  assert.equal(paused?.label, "$(play) Resume inline completions");
  assert.equal(paused?.description, "Paused; the model is kept");

  const noModel = toggleRow(stateWith({}));
  assert.equal(noModel?.label, "$(pause) Pause inline completions");
  assert.equal(noModel?.description, "Off");
});

test("buildProviderMenu marks sections with separator rows", () => {
  const separators = buildProviderMenu(stateWith({}))
    .filter((item) => item.separator)
    .map((item) => item.label);
  assert.deepEqual(separators, ["Inline completions", "Profiles", "Links"]);
});

test("buildProviderMenu says add a profile first when none exist", () => {
  const items = buildProviderMenu(stateWith({ profiles: [], activeProfile: undefined }));
  assert.equal(
    items.find((item) => item.action === "profiles")?.description,
    "No profiles configured; models use the shared key",
  );
  assert.equal(items.find((item) => item.action === "assign")?.description, "Add a profile first");
});

test("keyInputPrompts phrases prompts per scope", () => {
  const profile = keyInputPrompts("work", "nanBuilders.apiKey.work");
  assert.equal(profile.title, 'NaN Builders API Key for profile "work"');
  assert.match(profile.prompt, /stored in VS Code SecretStorage under nanBuilders\.apiKey\.work/);
  const shared = keyInputPrompts(undefined, "nanBuilders.apiKey");
  assert.equal(shared.title, "NaN Builders API Key");
  assert.equal(shared.prompt, "Paste your API key. It is stored in VS Code SecretStorage.");
});

test("key flow messages name the scope and model count", () => {
  assert.equal(
    formatKeySavedMessage("shared key", 3),
    "NaN Builders API key saved for the shared key. 3 model IDs are currently available to this API key.",
  );
  assert.equal(
    formatKeySaveConsentMessage('profile "x"'),
    'The API key was saved for the profile "x", but it was not validated because HTTP endpoint access was declined.',
  );
  assert.equal(
    formatKeyValidMessage("shared key", 2),
    "NaN Builders API key is valid for the shared key. 2 model IDs are currently available to this API key.",
  );
  assert.equal(
    formatKeyRemovedMessage("shared key"),
    "NaN Builders API key removed from VS Code SecretStorage (shared key).",
  );
});

test("test connection messages cover profile, missing key, and consent", () => {
  assert.match(formatMissingKeyTestConnectionMessage("work"), /profile "work" has no API key/);
  assert.match(formatMissingKeyTestConnectionMessage(undefined), /^No NaN Builders API key is configured\./);
  assert.equal(formatConnectionOkMessage("connected: 4 models"), "NaN Builders: connected: 4 models");
});
