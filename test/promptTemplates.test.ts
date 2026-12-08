import assert from "node:assert/strict";
import test from "node:test";

import {
  extractTemplateVariables,
  normalizePromptTemplates,
  renderPromptTemplate,
} from "../src/promptTemplates";

test("normalizePromptTemplates keeps valid entries and trims strings", () => {
  const templates = normalizePromptTemplates([
    { id: "explain", label: " Explain code ", template: "Explain ${focus}" },
    { id: "tests", template: "Write tests for ${target}" },
  ]);
  assert.deepEqual(templates, [
    { id: "explain", label: "Explain code", template: "Explain ${focus}" },
    { id: "tests", label: "tests", template: "Write tests for ${target}" },
  ]);
});

test("normalizePromptTemplates drops malformed entries", () => {
  const templates = normalizePromptTemplates([
    null,
    "nope",
    42,
    { id: "", template: "x" },
    { id: "a" },
    { id: "b", template: "   " },
    { id: "ok", template: "fine" },
  ]);
  assert.deepEqual(templates, [{ id: "ok", label: "ok", template: "fine" }]);
});

test("normalizePromptTemplates keeps the first occurrence of each id", () => {
  const templates = normalizePromptTemplates([
    { id: "dup", label: "First", template: "one" },
    { id: "dup", label: "Second", template: "two" },
  ]);
  assert.deepEqual(templates, [{ id: "dup", label: "First", template: "one" }]);
});

test("normalizePromptTemplates returns an empty list for non-array input", () => {
  assert.deepEqual(normalizePromptTemplates(undefined), []);
  assert.deepEqual(normalizePromptTemplates({ id: "x", template: "y" }), []);
  assert.deepEqual(normalizePromptTemplates("templates"), []);
});

test("extractTemplateVariables lists each placeholder once in order", () => {
  const template = "Refactor ${target} then add tests for ${target} and ${style}";
  assert.deepEqual(extractTemplateVariables(template), ["target", "style"]);
});

test("extractTemplateVariables ignores non-placeholder text", () => {
  assert.deepEqual(extractTemplateVariables("no variables here $ {x} ${} ${1bad}"), []);
});

test("renderPromptTemplate substitutes every known variable", () => {
  const rendered = renderPromptTemplate("Explain ${focus} in ${language}", {
    focus: "the auth flow",
    language: "TypeScript",
  });
  assert.equal(rendered, "Explain the auth flow in TypeScript");
});

test("renderPromptTemplate leaves unknown placeholders untouched", () => {
  const rendered = renderPromptTemplate("Hi ${name}, see ${missing}", { name: "Sergio" });
  assert.equal(rendered, "Hi Sergio, see ${missing}");
});

test("renderPromptTemplate handles templates without placeholders", () => {
  assert.equal(renderPromptTemplate("plain text", {}), "plain text");
});