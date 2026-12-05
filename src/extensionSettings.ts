import * as vscode from "vscode";
import { normalizeProfileIds, type ProfileSettings } from "./profiles";

/** Profile settings as the extension reads them; ids only, never keys. */
export function profileSettings(): ProfileSettings {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  return {
    profiles: normalizeProfileIds(configuration.get<unknown>("profiles", [])),
    activeProfile: configuration.get<string>("activeProfile", ""),
  };
}

export function effortOverrides(): Record<string, unknown> {
  return vscode.workspace.getConfiguration("nanBuilders").get<Record<string, unknown>>("reasoningEffortByModel", {}) ?? {};
}

/**
 * Writes `profiles` and `activeProfile` together, profile list first: a request
 * resolving between the two writes then sees the new list with a stale active
 * id, which falls back to the first profile instead of a removed one.
 */
export async function writeProfileSettings(profiles: readonly string[], activeProfile: string): Promise<void> {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  await configuration.update("profiles", profiles, vscode.ConfigurationTarget.Global);
  await configuration.update("activeProfile", activeProfile, vscode.ConfigurationTarget.Global);
}