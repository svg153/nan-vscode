import * as vscode from "vscode";
import {
  MAX_PROFILE_ID_LENGTH,
  isValidProfileId,
  nextActiveProfile,
  parseProfileModelAssignment,
  profileSecretName,
  removeProfileAssignments,
  renameProfileAssignments,
  resolveActiveProfile,
} from "./profiles";
import { buildProfilePickItems, profileFromPick } from "./profilePicker";
import { effortOverrides, profileSettings, writeProfileSettings } from "./extensionSettings";
import type { NanChatModelProvider } from "./provider";
import { MANAGE_PROVIDER_ACTION } from "./vendorConflict";

/**
 * "Switch Active Profile": one-step quick pick over the configured profiles.
 * Writes through `writeProfileSettings`, so validation, the settings order, and
 * the configuration listener that refreshes models and the status bar all stay
 * in one place. Only profile ids are shown; keys never leave SecretStorage.
 */
export async function switchActiveProfile(
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  if (settings.profiles.length === 0) {
    const choice = await vscode.window.showInformationMessage(
      "NaN Builders: no API key profiles are configured. Add a profile from Manage Provider to switch between keys.",
      MANAGE_PROVIDER_ACTION,
    );
    if (choice === MANAGE_PROVIDER_ACTION) {
      await vscode.commands.executeCommand("nanBuilders.manage");
    }
    return;
  }
  const active = resolveActiveProfile(settings);
  const pick = await vscode.window.showQuickPick(buildProfilePickItems(settings.profiles, active), {
    title: "NaN Builders: Switch Active Profile",
    placeHolder: "Profile used by models without a profile::model assignment",
  });
  const profileId = profileFromPick(pick);
  if (!profileId) {
    return;
  }
  if (profileId === active) {
    vscode.window.showInformationMessage(`NaN Builders: profile "${profileId}" is already the active profile.`);
    return;
  }
  await writeProfileSettings(settings.profiles, profileId);
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(`NaN Builders: profile "${profileId}" is now the active profile.`);
}

/** Per-profile actions: activate, key, rename, delete. */
export async function manageProfiles(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const secretKeys = await context.secrets.keys();
  const items: Array<vscode.QuickPickItem & { action?: "add" | "open"; profileId?: string }> = settings.profiles.map(
    (profileId) => ({
      label: `${profileId === activeProfile ? "$(check)" : "$(account)"} ${profileId}`,
      description: [
        profileId === activeProfile ? "active" : undefined,
        secretKeys.includes(profileSecretName(profileId)) ? "key configured" : "no key",
      ]
        .filter((part): part is string => part !== undefined)
        .join(" · "),
      action: "open",
      profileId,
    }),
  );
  if (items.length > 0) {
    items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });
  }
  items.push({ label: "$(add) Add profile", action: "add" });

  const choice = await vscode.window.showQuickPick(items, {
    title: "NaN Builders: profiles",
    placeHolder: "Select a profile to change it, or add one",
  });
  if (!choice?.action) {
    return;
  }
  if (choice.action === "add") {
    await addProfile(provider, onKeyChanged);
    return;
  }
  if (choice.profileId) {
    await manageOneProfile(context, provider, choice.profileId, onKeyChanged);
  }
}

async function addProfile(
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const enteredId = await vscode.window.showInputBox({
    title: "NaN Builders: add profile",
    prompt:
      `Profile id (letters, digits, ".", "_" or "-"; up to ${MAX_PROFILE_ID_LENGTH} characters). ` +
      "Settings store the id only; the key goes to VS Code SecretStorage.",
    placeHolder: "work",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return "Enter a profile id.";
      }
      if (!isValidProfileId(trimmed)) {
        return `Use up to ${MAX_PROFILE_ID_LENGTH} characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`;
      }
      if (settings.profiles.includes(trimmed)) {
        return `Profile "${trimmed}" already exists.`;
      }
      return undefined;
    },
  });
  const profileId = enteredId?.trim();
  if (!profileId) {
    return;
  }
  const key = await vscode.window.showInputBox({
    title: `NaN Builders: API key for profile "${profileId}"`,
    prompt: "Paste the API key. It is stored in VS Code SecretStorage and never written to settings.",
    password: true,
    ignoreFocusOut: true,
    placeHolder: "sk-...",
  });
  const profiles = [...settings.profiles, profileId];
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  if (key?.trim()) {
    await provider.setProfileKey(profileId, key.trim());
  }
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(
    key?.trim()
      ? `NaN Builders profile "${profileId}" added with its API key.`
      : `NaN Builders profile "${profileId}" added without an API key. Requests that resolve to it fail and name the profile until you set one.`,
  );
}

async function manageOneProfile(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const hasKey = (await context.secrets.keys()).includes(profileSecretName(profileId));
  type ProfileAction = "activate" | "setKey" | "clearKey" | "rename" | "delete";
  const items: Array<vscode.QuickPickItem & { action: ProfileAction }> = [
    {
      label: "$(check) Use as active profile",
      description: profileId === activeProfile ? "already active" : "default for models without an assignment",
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

  const choice = await vscode.window.showQuickPick(items, {
    title: `NaN Builders profile "${profileId}"`,
    placeHolder: "Choose an action",
  });
  if (!choice) {
    return;
  }
  switch (choice.action) {
    case "activate": {
      await writeProfileSettings(settings.profiles, profileId);
      provider.refresh();
      vscode.window.showInformationMessage(`NaN Builders: profile "${profileId}" is now the active profile.`);
      return;
    }
    case "setKey": {
      const value = await vscode.window.showInputBox({
        title: `NaN Builders API Key for profile "${profileId}"`,
        prompt: `Paste the API key for profile "${profileId}". It is stored in VS Code SecretStorage.`,
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-...",
      });
      if (!value?.trim()) {
        return;
      }
      await provider.setProfileKey(profileId, value.trim());
      await onKeyChanged?.();
      vscode.window.showInformationMessage(`NaN Builders: API key saved for profile "${profileId}".`);
      return;
    }
    case "clearKey":
      await provider.clearProfileKey(profileId);
      vscode.window.showInformationMessage(
        `NaN Builders: API key removed for profile "${profileId}". Requests that resolve to it now fail and name the profile.`,
      );
      return;
    case "rename":
      await renameProfile(provider, profileId, onKeyChanged);
      return;
    case "delete":
      await deleteProfile(context, provider, profileId, onKeyChanged);
      return;
  }
}

async function renameProfile(
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const enteredId = await vscode.window.showInputBox({
    title: `NaN Builders: rename profile "${profileId}"`,
    prompt: "New profile id. Its API key and model assignments move with it.",
    value: profileId,
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return "Enter a profile id.";
      }
      if (!isValidProfileId(trimmed)) {
        return `Use up to ${MAX_PROFILE_ID_LENGTH} characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`;
      }
      if (trimmed !== profileId && settings.profiles.includes(trimmed)) {
        return `Profile "${trimmed}" already exists.`;
      }
      return undefined;
    },
  });
  const nextId = enteredId?.trim();
  if (!nextId || nextId === profileId) {
    return;
  }
  const profiles = settings.profiles.map((entry) => (entry === profileId ? nextId : entry));
  // The key moves before the settings do: if the secret move fails, nothing
  // points at an id whose key was never written.
  await provider.renameProfileSecret(profileId, nextId);
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update(
      "reasoningEffortByModel",
      renameProfileAssignments(effortOverrides(), profileId, nextId),
      vscode.ConfigurationTarget.Global,
    );
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(
    `NaN Builders: profile "${profileId}" renamed to "${nextId}" (key and model assignments moved).`,
  );
}

async function deleteProfile(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const overrides = effortOverrides();
  const assignedModels = Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment) => assignment?.profileId === profileId)
    .map((assignment) => assignment!.modelId);
  const confirmed = await vscode.window.showWarningMessage(
    `Delete NaN Builders profile "${profileId}"? Its API key is removed from SecretStorage and ` +
      `${assignedModels.length} model assignment(s) are cleared, so no request uses it afterwards.`,
    { modal: true },
    "Delete profile",
  );
  if (confirmed !== "Delete profile") {
    return;
  }
  const profiles = settings.profiles.filter((entry) => entry !== profileId);
  // Settings first: while the profile is gone from settings nothing can resolve
  // to it, even if a secret or an assignment is still being removed below.
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  await provider.clearProfileKey(profileId);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeProfileAssignments(overrides, profileId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  await onKeyChanged?.();
  const remaining = resolveActiveProfile(profileSettings());
  vscode.window.showInformationMessage(
    `NaN Builders: profile "${profileId}" deleted with its API key and model assignments. ` +
      (remaining ? `Active profile: "${remaining}".` : "Models use the shared API key again."),
  );
}