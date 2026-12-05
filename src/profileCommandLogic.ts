/**
 * Pure decision logic for the profile commands (issue #239): profile-id
 * validation, picker row construction, and the settings-planning and message
 * decisions behind add/rename/delete/switch. No `vscode` imports.
 */
import {
  MAX_PROFILE_ID_LENGTH,
  isValidProfileId,
  nextActiveProfile,
  parseProfileModelAssignment,
} from "./profiles";
import type { CommandPickItem } from "./commandPickItem";

export type ProfileMenuAction = "add" | "open";
export type ProfileAction = "activate" | "setKey" | "clearKey" | "rename" | "delete";

export interface ProfileMenuPickItem extends CommandPickItem {
  action?: ProfileMenuAction;
  profileId?: string;
}

export interface ProfileActionPickItem extends CommandPickItem {
  action: ProfileAction;
}

/** Informational message when no profiles exist to switch between. */
export const NO_PROFILES_MESSAGE =
  "NaN Builders: no API key profiles are configured. Add a profile from Manage Provider to switch between keys.";

/** Profile list rows: one per profile, a separator, then the add row. */
export function buildProfileMenuItems(
  profiles: readonly string[],
  activeProfile: string | undefined,
  hasKey: (profileId: string) => boolean,
): ProfileMenuPickItem[] {
  const items: ProfileMenuPickItem[] = profiles.map((profileId) => ({
    label: `${profileId === activeProfile ? "$(check)" : "$(account)"} ${profileId}`,
    description: [
      profileId === activeProfile ? "active" : undefined,
      hasKey(profileId) ? "key configured" : "no key",
    ]
      .filter((part): part is string => part !== undefined)
      .join(" · "),
    action: "open",
    profileId,
  }));
  if (items.length > 0) {
    items.push({ label: "", separator: true });
  }
  items.push({ label: "$(add) Add profile", action: "add" });
  return items;
}

/** Action rows for one profile; the clear-key row only exists when a key is stored. */
export function buildProfileActionItems(active: boolean, hasKey: boolean): ProfileActionPickItem[] {
  const items: ProfileActionPickItem[] = [
    {
      label: "$(check) Use as active profile",
      description: active ? "already active" : "default for models without an assignment",
      action: "activate",
    },
    {
      label: "$(key) Set or replace API key",
      description: hasKey ? "A key is stored for this profile" : "No key stored for this profile",
      action: "setKey",
    },
  ];
  if (hasKey) {
    items.push({ label: "$(trash) Clear API key", description: "Remove it from SecretStorage", action: "clearKey" });
  }
  items.push(
    { label: "$(pencil) Rename profile", description: "Moves the key and its model assignments", action: "rename" },
    {
      label: "$(trash) Delete profile",
      description: "Removes its key and every profile::model assignment",
      action: "delete",
    },
  );
  return items;
}

/**
 * Validate a profile id for add/rename. `keepId` (rename) allows the profile
 * to keep its current id; add passes no keepId. Returns the error message or
 * undefined when the value is acceptable.
 */
export function validateProfileIdInput(
  value: string,
  existingIds: readonly string[],
  keepId?: string,
): string | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return "Enter a profile id.";
  }
  if (!isValidProfileId(trimmed)) {
    return `Use up to ${MAX_PROFILE_ID_LENGTH} characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`;
  }
  if (trimmed !== keepId && existingIds.includes(trimmed)) {
    return `Profile "${trimmed}" already exists.`;
  }
  return undefined;
}

/** Settings edit produced by adding a profile: it joins the list, active follows nextActiveProfile. */
export function planProfileAdd(
  existing: readonly string[],
  profileId: string,
  currentActive: string | undefined,
): { profiles: string[]; active: string } {
  const profiles = [...existing, profileId];
  return { profiles, active: nextActiveProfile(profiles, currentActive) };
}

/** Settings edit produced by renaming a profile in place (order preserved). */
export function planProfileRename(
  existing: readonly string[],
  from: string,
  to: string,
  currentActive: string | undefined,
): { profiles: string[]; active: string } {
  const profiles = existing.map((entry) => (entry === from ? to : entry));
  return { profiles, active: nextActiveProfile(profiles, currentActive) };
}

/** Settings edit produced by deleting a profile. */
export function planProfileDelete(
  existing: readonly string[],
  profileId: string,
  currentActive: string | undefined,
): { profiles: string[]; active: string } {
  const profiles = existing.filter((entry) => entry !== profileId);
  return { profiles, active: nextActiveProfile(profiles, currentActive) };
}

/** Model ids currently routed through the given profile. */
export function collectAssignedModelIds(overrides: Record<string, unknown>, profileId: string): string[] {
  return Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment) => assignment?.profileId === profileId)
    .map((assignment) => assignment!.modelId);
}

export function formatAlreadyActiveMessage(profileId: string): string {
  return `NaN Builders: profile "${profileId}" is already the active profile.`;
}

export function formatNowActiveMessage(profileId: string): string {
  return `NaN Builders: profile "${profileId}" is now the active profile.`;
}

export function formatProfileAddedMessage(profileId: string, withKey: boolean): string {
  return withKey
    ? `NaN Builders profile "${profileId}" added with its API key.`
    : `NaN Builders profile "${profileId}" added without an API key. Requests that resolve to it fail and name the profile until you set one.`;
}

export function formatProfileKeySavedMessage(profileId: string): string {
  return `NaN Builders: API key saved for profile "${profileId}".`;
}

/** InputBox title/prompt for pasting a profile's API key. */
export function profileKeyInput(profileId: string): { title: string; prompt: string } {
  return {
    title: `NaN Builders API Key for profile "${profileId}"`,
    prompt: `Paste the API key for profile "${profileId}". It is stored in VS Code SecretStorage.`,
  };
}

/** InputBox title/prompt for the key step of the add-profile flow. Restores the
 * pre-split copy that promised the key is never written to settings. */
export function addProfileKeyInput(profileId: string): { title: string; prompt: string } {
  return {
    title: `NaN Builders: API key for profile "${profileId}"`,
    prompt: "Paste the API key. It is stored in VS Code SecretStorage and never written to settings.",
  };
}

/** InputBox title/prompt for the add-profile flow. */
export function addProfileInput(): { title: string; prompt: string } {
  return {
    title: "NaN Builders: add profile",
    prompt:
      `Profile id (letters, digits, ".", "_" or "-"; up to ${MAX_PROFILE_ID_LENGTH} characters). ` +
      "Settings store the id only; the key goes to VS Code SecretStorage.",
  };
}

export function formatProfileKeyRemovedMessage(profileId: string): string {
  return `NaN Builders: API key removed for profile "${profileId}". Requests that resolve to it now fail and name the profile.`;
}

export function formatProfileRenamedMessage(from: string, to: string): string {
  return `NaN Builders: profile "${from}" renamed to "${to}" (key and model assignments moved).`;
}

/** Modal warning before a delete, counting the assignments that will clear. */
export function formatProfileDeleteWarning(profileId: string, assignedCount: number): string {
  return (
    `Delete NaN Builders profile "${profileId}"? Its API key is removed from SecretStorage and ` +
    `${assignedCount} model assignment(s) are cleared, so no request uses it afterwards.`
  );
}

export function formatProfileDeletedMessage(profileId: string, remainingActive: string | undefined): string {
  return (
    `NaN Builders: profile "${profileId}" deleted with its API key and model assignments. ` +
    (remainingActive ? `Active profile: "${remainingActive}".` : "Models use the shared API key again.")
  );
}
