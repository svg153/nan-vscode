import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { PUBLIC_COMMANDS } from "../src/constants";

/**
 * Governance guard (#455): package.json must stay aligned with PUBLIC_COMMANDS
 * in both directions — every public command declares activation, and no
 * activation entry points at a command the extension no longer exposes.
 */
type Manifest = {
  activationEvents?: string[];
  contributes?: { commands?: { command: string }[] };
};

const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8")) as Manifest;
const publicCommandIds: readonly string[] = Object.values(PUBLIC_COMMANDS);
const contributedCommands = (manifest.contributes?.commands ?? []).map((entry) => entry.command);
const onCommandEvents = (manifest.activationEvents ?? [])
  .filter((event) => event.startsWith("onCommand:"))
  .map((event) => event.slice("onCommand:".length));

/**
 * Extended guard (#468): catches orphan onCommand registrations in
 * src/extension.ts — vscode.commands.registerCommand("literal.id", ...) calls
 * whose command id is covered neither by PUBLIC_COMMANDS nor by the manifest's
 * onCommand activationEvents. Registrations that pass PUBLIC_COMMANDS.* are
 * already covered by the manifest-alignment tests above and are ignored here.
 */
const extensionSource = readFileSync(resolve(__dirname, "../../src/extension.ts"), "utf8");
const literalRegistrationRe = /registerCommand\(\s*(?:"([^"]+)"|'([^']+)')/g;

export function findOrphanCommandRegistrations(
  source: string,
  knownCommandIds: readonly string[],
): string[] {
  const known = new Set(knownCommandIds);
  const orphans: string[] = [];
  for (const match of source.matchAll(literalRegistrationRe)) {
    const id = match[1] ?? match[2];
    if (id !== undefined && !known.has(id)) {
      orphans.push(id);
    }
  }
  return orphans;
}

test("PUBLIC_COMMANDS matches contributes.commands in both directions", () => {
  assert.deepEqual(
    [...publicCommandIds].sort(),
    [...contributedCommands].sort(),
    "package.json contributes.commands must declare exactly the PUBLIC_COMMANDS set",
  );
  assert.equal(new Set(contributedCommands).size, contributedCommands.length, "contributes.commands has duplicates");
});

test("every public command declares an onCommand activation event", () => {
  const activated = new Set(onCommandEvents);
  const missing = publicCommandIds.filter((id) => !activated.has(id));
  assert.deepEqual(missing, [], "public commands without activation: " + missing.join(", "));
});

test("activationEvents contains no dead onCommand entries", () => {
  const publicIds = new Set(publicCommandIds);
  const dead = onCommandEvents.filter((id) => !publicIds.has(id));
  assert.deepEqual(dead, [], "activation events for non-public commands: " + dead.join(", "));
  assert.equal(new Set(onCommandEvents).size, onCommandEvents.length, "activationEvents has duplicate onCommand entries");
});

test("guard detects simulated orphan literal registrations (#468)", () => {
  const simulatedSource = [
    'vscode.commands.registerCommand("nanBuilders.searchExportedConversations", handler);',
    "context.subscriptions.push(vscode.commands.registerCommand('nanBuilders.showAuditEvents', handler));",
    "vscode.commands.registerCommand(PUBLIC_COMMANDS.manage, handler);",
  ].join("\n");
  const knownCommandIds = [...publicCommandIds, ...onCommandEvents];
  assert.deepEqual(findOrphanCommandRegistrations(simulatedSource, knownCommandIds), [
    "nanBuilders.searchExportedConversations",
    "nanBuilders.showAuditEvents",
  ]);
});

test("src/extension.ts registers no orphan literal command ids (#468)", () => {
  const knownCommandIds = [...publicCommandIds, ...onCommandEvents];
  assert.deepEqual(
    findOrphanCommandRegistrations(extensionSource, knownCommandIds),
    [],
    "extension.ts registers literal command ids missing from PUBLIC_COMMANDS and manifest activationEvents",
  );
});
/**
 * Bidirectional guard (#521): every public command must be *registered*, not
 * only declared. registerCommand(PUBLIC_COMMANDS.key) and a literal id are both
 * accepted; a key that is never registered means the palette entry is dead.
 */
export function findUnregisteredCommands(
  source: string,
  commands: Record<string, string>,
): string[] {
  const unregistered: string[] = [];
  for (const [key, id] of Object.entries(commands)) {
    const viaConstant = new RegExp("registerCommand\\(\\s*PUBLIC_COMMANDS\\." + key + "\\b");
    const viaLiteral = new RegExp("registerCommand\\(\\s*[\"']" + id.replace(/\./g, "\\.") + "[\"']");
    if (!viaConstant.test(source) && !viaLiteral.test(source)) {
      unregistered.push(key);
    }
  }
  return unregistered;
}

test("every public command is registered in src/extension.ts (#521)", () => {
  assert.deepEqual(
    findUnregisteredCommands(extensionSource, PUBLIC_COMMANDS),
    [],
    "PUBLIC_COMMANDS entries with no registerCommand call",
  );
});

test("the registration guard notices a public command nobody registers (#521)", () => {
  const simulatedSource = [
    "vscode.commands.registerCommand(PUBLIC_COMMANDS.manage, handler);",
    'vscode.commands.registerCommand("nanBuilders.refreshModels", handler);',
  ].join("\n");
  const missing = findUnregisteredCommands(simulatedSource, {
    manage: "nanBuilders.manage",
    refreshModels: "nanBuilders.refreshModels",
    showModels: "nanBuilders.showModels",
  });
  assert.deepEqual(missing, ["showModels"]);
});
