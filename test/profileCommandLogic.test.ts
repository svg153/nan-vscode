import assert from "node:assert/strict";
import test from "node:test";
import {
  addProfileInput,
  addProfileKeyInput,
  buildProfileActionItems,
  buildProfileMenuItems,
  collectAssignedModelIds,
  formatAlreadyActiveMessage,
  formatNowActiveMessage,
  formatProfileAddedMessage,
  formatProfileDeletedMessage,
  formatProfileDeleteWarning,
  formatProfileKeyRemovedMessage,
  formatProfileKeySavedMessage,
  formatProfileRenamedMessage,
  planProfileAdd,
  planProfileDelete,
  planProfileRename,
  profileKeyInput,
  validateProfileIdInput,
} from "../src/profileCommandLogic";

test("buildProfileMenuItems marks the active profile and appends add", () => {
  const items = buildProfileMenuItems(["a", "b"], "a", (id) => id === "a");
  assert.deepEqual(items.map((item) => item.label), ["$(check) a", "$(account) b", "", "$(add) Add profile"]);
  assert.equal(items[0].description, "active · key configured");
  assert.equal(items[1].description, "no key");
  assert.equal(items[2].separator, true);
  assert.deepEqual(items.map((item) => item.action), ["open", "open", undefined, "add"]);
  assert.equal(items[1].profileId, "b");
});

test("buildProfileMenuItems skips the separator when no profiles exist", () => {
  const items = buildProfileMenuItems([], undefined, () => false);
  assert.equal(items.length, 1);
  assert.equal(items[0].action, "add");
});

test("buildProfileActionItems only offers key removal when a key is stored", () => {
  const withKey = buildProfileActionItems(true, true);
  assert.deepEqual(withKey.map((item) => item.action), ["activate", "setKey", "clearKey", "rename", "delete"]);
  assert.equal(withKey[0].description, "already active");
  assert.equal(withKey[1].description, "A key is stored for this profile");

  const bare = buildProfileActionItems(false, false);
  assert.equal(bare.length, 4);
  assert.equal(bare[0].description, "default for models without an assignment");
  assert.equal(bare[1].description, "No key stored for this profile");
});

test("validateProfileIdInput rejects blank, malformed, and duplicate ids", () => {
  assert.equal(validateProfileIdInput("  ", []), "Enter a profile id.");
  assert.match(validateProfileIdInput("-bad", []) ?? "", /letters, digits/);
  assert.match(validateProfileIdInput("a".repeat(33), []) ?? "", /up to 32 characters/);
  assert.equal(validateProfileIdInput("work", ["work"]), 'Profile "work" already exists.');
});

test("validateProfileIdInput trims and allows the current id on rename", () => {
  assert.equal(validateProfileIdInput(" work ", []), undefined);
  assert.equal(validateProfileIdInput("work", ["work"], "work"), undefined);
});

test("planProfileAdd appends and keeps a live active profile", () => {
  assert.deepEqual(planProfileAdd(["a"], "b", "a"), { profiles: ["a", "b"], active: "a" });
  assert.deepEqual(planProfileAdd([], "x", undefined), { profiles: ["x"], active: "x" });
});

test("planProfileRename preserves order and follows the rename", () => {
  assert.deepEqual(planProfileRename(["a", "b"], "a", "z", "a"), { profiles: ["z", "b"], active: "z" });
});

test("planProfileDelete drops the profile and repoints active", () => {
  assert.deepEqual(planProfileDelete(["a", "b"], "a", "a"), { profiles: ["b"], active: "b" });
  assert.deepEqual(planProfileDelete(["a"], "a", "a"), { profiles: [], active: "" });
});

test("collectAssignedModelIds lists models routed through the profile", () => {
  const overrides = { "w::m1": "auto", "w::m2": "low", "o::m3": "auto", plain: "high", "w::": "x" };
  assert.deepEqual(collectAssignedModelIds(overrides, "w"), ["m1", "m2"]);
});

test("profile messages cover every add/switch/delete outcome", () => {
  assert.equal(formatAlreadyActiveMessage("w"), 'NaN Builders: profile "w" is already the active profile.');
  assert.equal(formatNowActiveMessage("w"), 'NaN Builders: profile "w" is now the active profile.');
  assert.match(formatProfileAddedMessage("w", true), /added with its API key/);
  assert.match(formatProfileAddedMessage("w", false), /added without an API key/);
  assert.equal(formatProfileKeySavedMessage("w"), 'NaN Builders: API key saved for profile "w".');
  assert.match(formatProfileKeyRemovedMessage("w"), /API key removed for profile "w"/);
  assert.equal(
    formatProfileRenamedMessage("a", "b"),
    'NaN Builders: profile "a" renamed to "b" (key and model assignments moved).',
  );
  assert.match(formatProfileDeleteWarning("w", 2), /2 model assignment\(s\) are cleared/);
  assert.match(formatProfileDeletedMessage("w", "x"), /Active profile: "x"\./);
  assert.match(formatProfileDeletedMessage("w", undefined), /Models use the shared API key again/);
});

test("input prompts describe the profile flows", () => {
  assert.equal(profileKeyInput("w").title, 'NaN Builders API Key for profile "w"');
  assert.match(profileKeyInput("w").prompt, /stored in VS Code SecretStorage/);
  assert.equal(addProfileInput().title, "NaN Builders: add profile");
  assert.match(addProfileInput().prompt, /up to 32 characters/);
  assert.equal(addProfileKeyInput("w").title, 'NaN Builders: API key for profile "w"');
  assert.match(addProfileKeyInput("w").prompt, /never written to settings/);
});
