import assert from "node:assert/strict";
import test from "node:test";
import {
  completionStatusPresentation,
  deriveCompletionStatus,
} from "../src/completionStatus";

const base = {
  model: "glm5.3-flash",
  languageId: "typescript",
  filePath: "C:/repo/src/app.ts",
};

test("no configured model is off even for an ordinary file", () => {
  assert.equal(deriveCompletionStatus({ ...base, model: "" }), "off");
  assert.equal(deriveCompletionStatus({ ...base, model: "   " }), "off");
});

test("default excluded languages report excluded", () => {
  assert.equal(
    deriveCompletionStatus({ ...base, languageId: "plaintext", filePath: "C:/repo/notes.txt" }),
    "excluded",
  );
});

test("default excluded globs report excluded", () => {
  assert.equal(deriveCompletionStatus({ ...base, filePath: "C:/repo/.env.local" }), "excluded");
  assert.equal(deriveCompletionStatus({ ...base, filePath: "C:\\repo\\certs\\server.pem" }), "excluded");
});

test("configured model with a non-excluded editor is active", () => {
  assert.equal(deriveCompletionStatus(base), "active");
});

test("paused flag reports paused even when the editor is not excluded (#235)", () => {
  assert.equal(deriveCompletionStatus({ ...base, paused: true }), "paused");
  assert.equal(
    deriveCompletionStatus({ ...base, paused: true, languageId: "plaintext", filePath: "C:/repo/notes.txt" }),
    "paused",
  );
});

test("pause without a configured model stays off", () => {
  assert.equal(deriveCompletionStatus({ ...base, model: "", paused: true }), "off");
});

test("resume clears the paused report (#235)", () => {
  assert.equal(deriveCompletionStatus({ ...base, paused: true }), "paused");
  assert.equal(deriveCompletionStatus({ ...base, paused: false }), "active");
});

test("custom exclusion lists are honored", () => {
  assert.equal(
    deriveCompletionStatus({ ...base, excludedLanguages: ["typescript"] }),
    "excluded",
  );
  assert.equal(
    deriveCompletionStatus({ ...base, excludedGlobs: [] }),
    "active",
  );
});

test("off presentation points at the model picker", () => {
  const presentation = completionStatusPresentation("off", "");
  assert.equal(presentation.text, "$(circle-slash) NaN completions off");
  assert.match(presentation.tooltip, /off/i);
  assert.match(presentation.tooltip, /click to choose/i);
});

test("excluded presentation names the file rule", () => {
  const presentation = completionStatusPresentation("excluded", base.model);
  assert.equal(presentation.text, "$(eye-closed) NaN completions excluded");
  assert.match(presentation.tooltip, /excluded for this file/i);
});

test("active presentation shows the model id", () => {
  const presentation = completionStatusPresentation("active", "  glm5.3-flash  ");
  assert.equal(presentation.text, "$(check) NaN glm5.3-flash");
  assert.match(presentation.tooltip, /glm5\.3-flash/);
});

test("paused presentation points at the toggle command (#235)", () => {
  const presentation = completionStatusPresentation("paused", base.model);
  assert.equal(presentation.text, "$(debug-pause) NaN completions paused");
  assert.match(presentation.tooltip, /paused/i);
  assert.match(presentation.tooltip, /Toggle Inline Completions/);
});