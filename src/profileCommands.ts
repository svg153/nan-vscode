import * as vscode from "vscode";
import {
  profileSecretName,
  removeProfileAssignments,
  renameProfileAssignments,
  resolveActiveProfile,
} from "./profiles";
import { buildProfilePickItems, profileFromPick } from "./profilePicker";
import {
  addProfileInput,
  addProfileKeyInput,
  buildProfileActionItems,
  buildProfileMenuItems,
  collectAssignedModelIds,
  formatAlreadyActiveMessage,
  formatNowActiveMessage,
  formatProfileAddedMessage,
  formatProfileDeleteWarning,
  formatProfileDeletedMessage,
  formatProfileKeyRemovedMessage,
  formatProfileKeySavedMessage,
  formatProfileRenamedMessage,
  NO_PROFILES_MESSAGE,
  planProfileAdd,
  planProfileDelete,
  planProfileRename,
  profileKeyInput,
  validateProfileIdInput,
} from "./profileCommandLogic";
import { effortOverrides, profileSettings, writeProfileSettings } from "./extensionSettings";
import type { NanChatModelProvider } from "./provider";
import { MANAGE_PROVIDER_ACTION } from "./vendorConflict";
import { toQuickPickItems } from "./vscodePickItems";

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
      NO_PROFILES_MESSAGE,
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
    vscode.window.showInformationMessage(formatAlreadyActiveMessage(profileId));
    return;
  }
  await writeProfileSettings(settings.profiles, profileId);
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(formatNowActiveMessage(profileId));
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
  const hasKey = (profileId: string) => secretKeys.includes(profileSecretName(profileId));
  const items = buildProfileMenuItems(settings.profiles, activeProfile, hasKey);
  const choice = await vscode.window.showQuickPick(toQuickPickItems(items), {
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
  const input = addProfileInput();
  const enteredId = await vscode.window.showInputBox({
    title: input.title,
    prompt: input.prompt,
    placeHolder: "work",
    ignoreFocusOut: true,
    validateInput: (value) => validateProfileIdInput(value, settings.profiles),
  });
  const profileId = enteredId?.trim();
  if (!profileId) {
    return;
  }
  const keyInput = addProfileKeyInput(profileId);
  const key = await vscode.window.showInputBox({
    title: keyInput.title,
    prompt: keyInput.prompt,
    password: true,
    ignoreFocusOut: true,
    placeHolder: "sk-...",
  });
  const plan = planProfileAdd(settings.profiles, profileId, settings.activeProfile);
  await writeProfileSettings(plan.profiles, plan.active);
  if (key?.trim()) {
    await provider.setProfileKey(profileId, key.trim());
  }
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(formatProfileAddedMessage(profileId, !!key?.trim()));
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
  const items = buildProfileActionItems(profileId === activeProfile, hasKey);

  const choice = await vscode.window.showQuickPick(toQuickPickItems(items), {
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
      vscode.window.showInformationMessage(formatNowActiveMessage(profileId));
      return;
    }
    case "setKey": {
      const input = profileKeyInput(profileId);
      const value = await vscode.window.showInputBox({
        title: input.title,
        prompt: input.prompt,
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-...",
      });
      if (!value?.trim()) {
        return;
      }
      await provider.setProfileKey(profileId, value.trim());
      await onKeyChanged?.();
      vscode.window.showInformationMessage(formatProfileKeySavedMessage(profileId));
      return;
    }
    case "clearKey":
      await provider.clearProfileKey(profileId);
      vscode.window.showInformationMessage(formatProfileKeyRemovedMessage(profileId));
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
    validateInput: (value) => validateProfileIdInput(value, settings.profiles, profileId),
  });
  const nextId = enteredId?.trim();
  if (!nextId || nextId === profileId) {
    return;
  }
  const plan = planProfileRename(settings.profiles, profileId, nextId, settings.activeProfile);
  // The key moves before the settings do: if the secret move fails, nothing
  // points at an id whose key was never written.
  await provider.renameProfileSecret(profileId, nextId);
  await writeProfileSettings(plan.profiles, plan.active);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update(
      "reasoningEffortByModel",
      renameProfileAssignments(effortOverrides(), profileId, nextId),
      vscode.ConfigurationTarget.Global,
    );
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(formatProfileRenamedMessage(profileId, nextId));
}

async function deleteProfile(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const overrides = effortOverrides();
  const assignedCount = collectAssignedModelIds(overrides, profileId).length;
  const confirmed = await vscode.window.showWarningMessage(
    formatProfileDeleteWarning(profileId, assignedCount),
    { modal: true },
    "Delete profile",
  );
  if (confirmed !== "Delete profile") {
    return;
  }
  const plan = planProfileDelete(settings.profiles, profileId, settings.activeProfile);
  // Settings first: while the profile is gone from settings nothing can resolve
  // to it, even if a secret or an assignment is still being removed below.
  await writeProfileSettings(plan.profiles, plan.active);
  await provider.clearProfileKey(profileId);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeProfileAssignments(overrides, profileId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  await onKeyChanged?.();
  const remaining = resolveActiveProfile(profileSettings());
  vscode.window.showInformationMessage(formatProfileDeletedMessage(profileId, remaining));
}
