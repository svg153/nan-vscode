import assert from "node:assert/strict";
import test from "node:test";
import {
  AUTO_EFFORT,
} from "../src/profiles";
import { toDisplayMetadata } from "../src/modelCatalog";
import {
  buildEffortLevelItems,
  buildEffortModelItems,
  completionChangedMessage,
  completionUnchangedMessage,
  decideEffortWrite,
  effortLevelPickerTitle,
  effortOverrideKey,
  effortRoutedFollowup,
  formatCopiedModelMessage,
  formatNoKeyModelsMessage,
  RESET_EFFORT_LABEL,
  selectEffortModels,
  toAvailableModelOptions,
} from "../src/modelCommandLogic";

const ENTRIES = [
  { id: "m-a", name: "Model A", ladder: ["low", "medium", "high"] },
  { id: "m-b", name: "Model B", ladder: [] },
];

test("selectEffortModels keeps only models with documented effort levels", () => {
  assert.deepEqual(selectEffortModels(ENTRIES).map((entry) => entry.id), ["m-a"]);
});

test("buildEffortModelItems joins the ladder for the description", () => {
  const items = buildEffortModelItems(selectEffortModels(ENTRIES));
  assert.deepEqual(items, [{ id: "m-a", label: "Model A", description: "low < medium < high" }]);
});

test("buildEffortLevelItems annotates the current level and appends reset", () => {
  const items = buildEffortLevelItems(["low", "medium"], "medium", undefined);
  assert.deepEqual(items.map((item) => item.label), ["low", "medium", RESET_EFFORT_LABEL]);
  assert.equal(items[0].description, undefined);
  assert.equal(items[1].description, "$(checkmark) current");
  assert.equal(items[1].detail, "effective default");
  assert.equal(items[2].description, "no override set");
});

test("buildEffortLevelItems distinguishes per-model overrides", () => {
  const items = buildEffortLevelItems(["low"], "low", "high");
  assert.equal(items[0].detail, "per-model override");
  assert.equal(items[1].description, "clears the per-model override");
});

test("effortLevelPickerTitle names the routed profile when there is one", () => {
  assert.equal(effortLevelPickerTitle("Model A", undefined), "Model A: reasoning effort");
  assert.equal(effortLevelPickerTitle("Model A", "work"), 'Model A: reasoning effort (profile "work")');
});

test("effortOverrideKey uses the profile::model key only for routed models", () => {
  assert.equal(effortOverrideKey("m-a", undefined), "m-a");
  assert.equal(effortOverrideKey("m-a", "work"), "work::m-a");
});

test("decideEffortWrite sets a level and keeps other overrides", () => {
  const plan = decideEffortWrite({
    overrides: { other: "low" },
    overrideKey: "m-a",
    routedTo: undefined,
    modelLabel: "Model A",
    pickedLabel: "high",
  });
  assert.deepEqual(plan.next, { other: "low", "m-a": "high" });
  assert.equal(plan.message, "NaN Builders: Model A reasoning effort set to high.");
});

test("decideEffortWrite removes the plain key on reset, routes keep auto", () => {
  const plain = decideEffortWrite({
    overrides: { "m-a": "high", other: "low" },
    overrideKey: "m-a",
    routedTo: undefined,
    modelLabel: "Model A",
    pickedLabel: RESET_EFFORT_LABEL,
  });
  assert.deepEqual(plain.next, { other: "low" });
  assert.equal(plain.message, "NaN Builders: Model A reasoning effort reset to auto.");

  const routed = decideEffortWrite({
    overrides: {},
    overrideKey: "work::m-a",
    routedTo: "work",
    modelLabel: "Model A",
    pickedLabel: RESET_EFFORT_LABEL,
  });
  assert.deepEqual(routed.next, { "work::m-a": AUTO_EFFORT });
});

test("effortRoutedFollowup reminds that routing is unchanged", () => {
  assert.equal(effortRoutedFollowup("work"), 'The model still uses profile "work".');
});

test("completion messages cover changed, unchanged, and disabled cases", () => {
  assert.equal(completionUnchangedMessage("nan-3.5"), "NaN Builders: inline completions already use nan-3.5.");
  assert.equal(completionUnchangedMessage(undefined), "NaN Builders: inline completions are already disabled.");
  assert.equal(completionChangedMessage("nan-3.5"), "NaN Builders: inline completions now use nan-3.5.");
  assert.equal(completionChangedMessage(undefined), "NaN Builders: inline completions disabled.");
});

test("no-key and copy messages name the scope", () => {
  assert.match(formatNoKeyModelsMessage("work"), /profile "work" has no API key/);
  assert.match(formatNoKeyModelsMessage(undefined), /^No NaN Builders API key is configured\./);
  assert.equal(formatCopiedModelMessage("m-a"), "NaN Builders: copied m-a to the clipboard.");
});

test("toAvailableModelOptions merges catalog metadata with discovered ids", () => {
  const metadata = [
    {
      id: "m-known",
      name: "Known Model",
      contextWindow: 200_000,
      maxOutputTokens: 8_000,
      imageInput: true,
      toolCalling: true,
    },
  ];
  const options = toAvailableModelOptions([{ id: "m-known" }, { id: "m-other" }], metadata);
  assert.deepEqual(options[0], {
    id: "m-known",
    name: "Known Model",
    contextWindow: 200_000,
    maxOutputTokens: 8_000,
    imageInput: true,
    toolCalling: true,
    largerModel: undefined,
  });
  const fallback = toDisplayMetadata("m-other");
  assert.equal(options[1].name, fallback.name);
  assert.equal(options[1].contextWindow, fallback.contextWindow);
});
