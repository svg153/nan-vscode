import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import test from "node:test";

const projectRoot = resolve(__dirname, "..", "..");
const srcDir = join(projectRoot, "src");

const DECOMPOSED_MODULES = [
  "diagnosticsCommands.ts",
  "errors.ts",
  "extensionSettings.ts",
  "modelCommands.ts",
  "profileAssignments.ts",
  "profileCommands.ts",
  "providerCommands.ts",
  "usageCommands.ts",
] as const;

const PUBLIC_COMMANDS = [
  "nanBuilders.manage",
  "nanBuilders.refreshModels",
  "nanBuilders.testConnection",
  "nanBuilders.showModels",
  "nanBuilders.showDiagnostics",
  "nanBuilders.copyDiagnostics",
  "nanBuilders.setReasoningEffort",
  "nanBuilders.setCompletionModel",
  "nanBuilders.switchProfile",
  "nanBuilders.showUsage",
  "nanBuilders.toggleInlineCompletions",
] as const;

function readSource(name: string): string {
  const file = join(srcDir, name);
  assert.ok(existsSync(file), `expected src/${name} to exist`);
  return readFileSync(file, "utf8");
}

test("extension.ts stays a thin activation shell", () => {
  const source = readSource("extension.ts");
  const lines = source.split(/\r?\n/);
  assert.ok(
    lines.length <= 400,
    `extension.ts grew back to ${lines.length} lines; keep the activation shell small (#221)`,
  );
});

test("every decomposed module exists and stays under 400 lines", () => {
  for (const name of DECOMPOSED_MODULES) {
    const lines = readSource(name).split(/\r?\n/);
    assert.ok(lines.length <= 400, `src/${name} is ${lines.length} lines; keep modules under 400 (#221)`);
  }
});

test("the public command surface is unchanged", () => {
  const source = readSource("extension.ts");
  for (const command of PUBLIC_COMMANDS) {
    assert.match(source, new RegExp(`registerCommand\\("${command.replace(".", "\\.")}"`), `command ${command} must still be registered in extension.ts`);
  }
  // Commands moved out of the activation shell must not be redefined there.
  assert.doesNotMatch(source, /function (manageProvider|manageProfiles|switchActiveProfile|showAvailableModels|setCompletionModel|setModelReasoningEffort|showDiagnostics|copyDiagnostics|testConnection|warnLowCredits)\b/);
});