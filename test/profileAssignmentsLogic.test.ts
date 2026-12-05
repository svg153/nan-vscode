import assert from "node:assert/strict";
import test from "node:test";
import {
  buildAssignmentEffortItems,
  buildAssignmentModelItems,
  buildAssignmentProfileItems,
  buildRemoveAssignmentItems,
  formatModelAssignedMessage,
  formatModelUnassignedMessage,
  listModelAssignments,
  resolveAssignableModelIds,
} from "../src/profileAssignmentsLogic";

test("resolveAssignableModelIds prefers live discovery", () => {
  const discovered = ["m-new"];
  const result = resolveAssignableModelIds(discovered, ["m-tracked"]);
  assert.deepEqual(result, ["m-new"]);
  assert.notEqual(result, discovered);
  assert.deepEqual(resolveAssignableModelIds([], ["m-tracked", "m-two"]), ["m-tracked", "m-two"]);
});

test("buildAssignmentModelItems annotates existing assignments", () => {
  const items = buildAssignmentModelItems(["m1", "m2"], { "work::m1": "auto" }, ["work"]);
  assert.deepEqual(items.map((item) => item.id), ["m1", "m2"]);
  assert.equal(items[0].description, 'profile "work"');
  assert.match(items[0].detail ?? "", /Already assigned/);
  assert.equal(items[1].description, undefined);
  assert.equal(items[1].detail, undefined);
});

test("buildAssignmentModelItems ignores assignments to unknown profiles", () => {
  const items = buildAssignmentModelItems(["m1"], { "ghost::m1": "auto" }, ["work"]);
  assert.equal(items[0].description, undefined);
});

test("buildAssignmentProfileItems marks the active profile", () => {
  const items = buildAssignmentProfileItems(["a", "b"], "b");
  assert.deepEqual(items.map((item) => item.label), ["a", "b"]);
  assert.equal(items[0].description, undefined);
  assert.equal(items[1].description, "active profile");
});

test("buildAssignmentEffortItems offers routing-only auto plus the ladder", () => {
  const items = buildAssignmentEffortItems("m1", "w", ["low", "high"]);
  assert.deepEqual(items.map((item) => item.label), ["auto", "low", "high"]);
  assert.equal(items[0].description, "routing only");
  assert.equal(items[1].description, "effort for this profile");
  assert.equal(items[1].detail, 'm1 on profile "w" runs at low.');
});

test("listModelAssignments keeps only valid profile::model entries", () => {
  const overrides = { "w::m1": "auto", "w::m2": "low", plain: "high", "::m3": "x", "w::": "y", "!!::m4": "z" };
  assert.deepEqual(listModelAssignments(overrides), [
    { profileId: "w", modelId: "m1" },
    { profileId: "w", modelId: "m2" },
  ]);
});

test("buildRemoveAssignmentItems carries the ids for the delete step", () => {
  const items = buildRemoveAssignmentItems([{ profileId: "w", modelId: "m1" }]);
  assert.deepEqual(items, [
    {
      label: "m1",
      description: 'profile "w"',
      modelId: "m1",
      profileId: "w",
    },
  ]);
});

test("assignment confirmation messages name model and profile", () => {
  assert.equal(formatModelAssignedMessage("m1", "w"), 'NaN Builders: m1 now uses profile "w".');
  assert.equal(
    formatModelUnassignedMessage("m1", "w"),
    'NaN Builders: m1 is no longer assigned to profile "w".',
  );
});
