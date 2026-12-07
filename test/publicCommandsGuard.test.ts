import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";
import { COMMAND_TITLES, PUBLIC_COMMANDS } from "../src/constants";

/**
 * Governance guard (#455): package.json must stay aligned with PUBLIC_COMMANDS
 * in both directions — every public command declares activation, and no
 * activation entry points at a command the extension no longer exposes.
 */
type Manifest = {
  activationEvents?: string[];
  contributes?: { commands?: { command: string; title?: string }[] };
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
    "context.subscriptions.push(vscode.commands.registerCommand('nanBuilders.showAuditTrail', handler));",
    "vscode.commands.registerCommand(PUBLIC_COMMANDS.manage, handler);",
  ].join("\n");
  const knownCommandIds = [...publicCommandIds, ...onCommandEvents];
  assert.deepEqual(findOrphanCommandRegistrations(simulatedSource, knownCommandIds), [
    "nanBuilders.searchExportedConversations",
    "nanBuilders.showAuditTrail",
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
/** Expands the pattern metacharacters CodeQL flags; `$&` means "the match". */
function escapeRegExpLiteral(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function findUnregisteredCommands(
  source: string,
  commands: Record<string, string>,
): string[] {
  const unregistered: string[] = [];
  for (const [key, id] of Object.entries(commands)) {
    const viaConstant = new RegExp("registerCommand\\(\\s*PUBLIC_COMMANDS\\." + escapeRegExpLiteral(key) + "\\b");
    const viaLiteral = new RegExp("registerCommand\\(\\s*[\"']" + escapeRegExpLiteral(id) + "[\"']");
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

/**
 * Third-direction guard (#598): the in-chat `/help` lists commands by their
 * contributed title, so `COMMAND_TITLES` must match `contributes.commands`
 * exactly. A renamed command otherwise tells the user to run something the
 * Command Palette no longer shows.
 */
test("COMMAND_TITLES matches the contributed titles for every public command (#598)", () => {
  const contributed = new Map(
    (manifest.contributes?.commands ?? []).map((entry) => [entry.command, entry.title]),
  );
  for (const [key, id] of Object.entries(PUBLIC_COMMANDS)) {
    assert.equal(
      COMMAND_TITLES[key as keyof typeof COMMAND_TITLES],
      contributed.get(id),
      `title drift for ${id}`,
    );
  }
  // No orphan titles: every entry in the map belongs to a public command.
  assert.deepEqual(new Set(Object.keys(COMMAND_TITLES)), new Set(Object.keys(PUBLIC_COMMANDS)));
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

/**
 * Second-direction guard (#552): a status-bar item must not name its click
 * target with a string literal. Both items already use PUBLIC_COMMANDS, and a
 * future rename would otherwise leave the click wired to a dead id.
 */
const statusBarSources: ReadonlyArray<{ name: string; source: string }> = [
  "src/modelStatusBar.ts",
  "src/usageTracker.ts",
].map((name) => ({ name, source: readFileSync(resolve(__dirname, "../../" + name), "utf8") }));

export function findLiteralCommandInStatusBar(source: string): string[] {
  const found: string[] = [];
  // Only a `command` assignment is a click target; other nanBuilders.* literals
  // are storage keys, not command ids.
  for (const line of source.split(/\r?\n/)) {
    if (!/\bcommand\b\s*[=:]/.test(line)) {
      continue;
    }
    for (const match of line.matchAll(/"nanBuilders\.[A-Za-z0-9.]+"/g)) {
      found.push(match[0]);
    }
  }
  return found;
}

test("status-bar sources drive clicks through PUBLIC_COMMANDS (#552)", () => {
  const offenders = statusBarSources
    .map(({ name, source }) => ({ name, literals: findLiteralCommandInStatusBar(source) }))
    .filter(({ literals }) => literals.length > 0);

  assert.deepEqual(offenders, [], "status bars must not hardcode command ids");
});

test("the status-bar guard notices a literal command id (#552)", () => {
  const simulated = 'this.item.command = "nanBuilders.showUsage";';
  assert.deepEqual(findLiteralCommandInStatusBar(simulated), ['"nanBuilders.showUsage"']);
});

test("findUnregisteredCommands escapes regex metacharacters in ids and keys (#581)", () => {
  // A command id with regex syntax must be matched literally, not compiled.
  const commands = { "a+b": "nanBuilders.a+b", c: "(paren)" };
  const source = [
    "registerCommand(PUBLIC_COMMANDS['a+b'], handler);",
    'registerCommand("nanBuilders.a+b", handler);',
    'registerCommand("(paren)", handler);',
  ].join("\n");

  assert.deepEqual(findUnregisteredCommands(source, commands), []);
});

test("findUnregisteredCommands still reports a genuinely missing command (#581)", () => {
  assert.deepEqual(
    findUnregisteredCommands("registerCommand(PUBLIC_COMMANDS.manage, handler);", {
      manage: "nanBuilders.manage",
      missing: "nanBuilders.missing",
    }),
    ["missing"],
  );
});
