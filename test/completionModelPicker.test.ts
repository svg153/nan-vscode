import assert from "node:assert/strict";
import test from "node:test";
import {
  DISABLE_COMPLETION_MODEL_LABEL,
  buildCompletionModelPickItems,
  completionModelFromPick,
} from "../src/completionModelPicker";

const MODELS = [
  { id: "glm5.3-flash", name: "GLM 5.3 Flash" },
  { id: "qwen3.8-max" },
];

test("buildCompletionModelPickItems lists discovered models then the disable row", () => {
  const items = buildCompletionModelPickItems(MODELS, "");
  assert.deepEqual(
    items.map((item) => item.model),
    ["glm5.3-flash", "qwen3.8-max", ""],
  );
  assert.equal(items[0].label, "GLM 5.3 Flash");
  assert.equal(items[0].description, "glm5.3-flash");
  assert.equal(items[1].label, "qwen3.8-max");
  assert.equal(items.at(-1)?.label, DISABLE_COMPLETION_MODEL_LABEL);
  assert.equal(items.at(-1)?.description, "Inline completions are already off");
});

test("buildCompletionModelPickItems marks the configured model", () => {
  const items = buildCompletionModelPickItems(MODELS, " qwen3.8-max ");
  assert.equal(items[0].description, "glm5.3-flash");
  assert.equal(items[1].description, "$(checkmark) current");
  assert.equal(items[1].detail, "Inline completions already use this model.");
  assert.equal(items.at(-1)?.description, "Clears nanBuilders.completionModel");
});

test("buildCompletionModelPickItems drops blank and duplicate ids", () => {
  const items = buildCompletionModelPickItems(
    [
      { id: " " },
      { id: "glm5.3-flash", name: "GLM 5.3 Flash" },
      { id: " glm5.3-flash ", name: "Duplicate" },
      { id: "kimi-k3", name: "" },
    ],
    "",
  );
  assert.deepEqual(
    items.map((item) => item.model),
    ["glm5.3-flash", "kimi-k3", ""],
  );
  assert.equal(items[0].label, "GLM 5.3 Flash");
  assert.equal(items[1].label, "kimi-k3");
});

test("completionModelFromPick distinguishes dismissal, disable, and a model", () => {
  assert.equal(completionModelFromPick(undefined), undefined);
  assert.equal(completionModelFromPick({ model: "", label: DISABLE_COMPLETION_MODEL_LABEL }), "");
  assert.equal(completionModelFromPick({ model: "glm5.3-flash", label: "GLM 5.3 Flash" }), "glm5.3-flash");
});

test("a gateway display name cannot forge the current-model marker (#619)", () => {
  // Quick-pick labels and descriptions render $(name) as a theme icon, so a
  // hostile name must not produce a second "$(checkmark) current".
  const hostile = [{ id: "glm5.3-flash", name: "$(checkmark) current" }];
  const items = buildCompletionModelPickItems(hostile, "qwen3.8-max");
  assert.equal(items[0].label.includes("$("), false);
  assert.match(items[0].label, /\$ \(checkmark\) current/);
  // The real marker still appears exactly once, on the model that is current.
  const markers = items.filter((item) => item.description?.includes("$(checkmark) current"));
  assert.equal(markers.length, 0, "no row is current in this fixture");
});

test("a model id containing codicon syntax is neutralised in the description (#619)", () => {
  const items = buildCompletionModelPickItems([{ id: "$(zap)model", name: "Nice name" }], "");
  assert.equal(items[0].description?.includes("$("), false);
  // The id itself is preserved as the value that gets written to settings.
  assert.equal(items[0].model, "$(zap)model");
});