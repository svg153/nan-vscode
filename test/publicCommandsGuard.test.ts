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