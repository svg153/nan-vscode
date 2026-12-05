import * as vscode from "vscode";
import {
  ADD_PROFILE_FIRST_MESSAGE,
  NO_ASSIGNABLE_MODELS_MESSAGE,
  NO_MODEL_ASSIGNMENTS_MESSAGE,
  buildAssignmentEffortItems,
  buildAssignmentModelItems,
  buildAssignmentProfileItems,
  buildRemoveAssignmentItems,
  formatModelAssignedMessage,
  formatModelUnassignedMessage,
  listModelAssignments,
  resolveAssignableModelIds,
} from "./profileAssignmentsLogic";
import { assignModelToProfile, removeModelAssignment, resolveActiveProfile } from "./profiles";
import { effortOverrides, profileSettings } from "./extensionSettings";
import { getKnownModel } from "./modelCatalog";
import type { NanChatModelProvider } from "./provider";
import { toQuickPickItems } from "./vscodePickItems";

/** Models worth offering for an assignment, live discovery first. */
async function assignableModelIds(provider: NanChatModelProvider): Promise<string[]> {
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
    return resolveAssignableModelIds(models.map((model) => model.id), provider.trackedModelIds());
  } finally {
    cancellation.dispose();
  }
}

async function pickAssignmentModel(
  provider: NanChatModelProvider,
  title: string,
): Promise<{ id: string; ladder: readonly string[] } | undefined> {
  const ids = await assignableModelIds(provider);
  if (ids.length === 0) {
    vscode.window.showInformationMessage(NO_ASSIGNABLE_MODELS_MESSAGE);
    return undefined;
  }
  const items = buildAssignmentModelItems(ids, effortOverrides(), profileSettings().profiles);
  const picked = await vscode.window.showQuickPick(toQuickPickItems(items), {
    title,
    placeHolder: "Choose a model",
  });
  if (!picked) {
    return undefined;
  }
  return { id: picked.id, ladder: getKnownModel(picked.id)?.reasoningEffortValues ?? [] };
}

/**
 * `profile::model` assignment: the model's requests then use that profile's
 * key. The entry lives in `nanBuilders.reasoningEffortByModel`, whose value is
 * the reasoning effort for that model under that profile (`auto` = routing only).
 */
export async function assignModelProfile(provider: NanChatModelProvider): Promise<void> {
  const settings = profileSettings();
  if (settings.profiles.length === 0) {
    vscode.window.showInformationMessage(ADD_PROFILE_FIRST_MESSAGE);
    return;
  }
  const activeProfile = resolveActiveProfile(settings);
  const profileItems = buildAssignmentProfileItems(settings.profiles, activeProfile);
  const profilePick = await vscode.window.showQuickPick(toQuickPickItems(profileItems), {
    title: "NaN Builders: profile serving one model",
    placeHolder: "Choose the profile whose API key the model uses",
  });
  if (!profilePick) {
    return;
  }
  const model = await pickAssignmentModel(provider, `Model served by profile "${profilePick.label}"`);
  if (!model) {
    return;
  }
  const effortItems = buildAssignmentEffortItems(model.id, profilePick.label, model.ladder);
  const effortPick = await vscode.window.showQuickPick(toQuickPickItems(effortItems), {
    title: `${model.id} on profile "${profilePick.label}"`,
    placeHolder: "Reasoning effort stored with the assignment",
  });
  if (!effortPick) {
    return;
  }
  const next = assignModelToProfile(effortOverrides(), profilePick.label, model.id, effortPick.label);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(formatModelAssignedMessage(model.id, profilePick.label));
}

/** Removes one `profile::model` entry, falling the model back to the active profile. */
export async function clearModelAssignment(provider: NanChatModelProvider): Promise<void> {
  const overrides = effortOverrides();
  const entries = listModelAssignments(overrides);
  if (entries.length === 0) {
    vscode.window.showInformationMessage(NO_MODEL_ASSIGNMENTS_MESSAGE);
    return;
  }
  const items = buildRemoveAssignmentItems(entries);
  const picked = await vscode.window.showQuickPick(toQuickPickItems(items), {
    title: "NaN Builders: remove a model assignment",
    placeHolder: "The model falls back to the active profile",
  });
  if (!picked) {
    return;
  }
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeModelAssignment(overrides, picked.modelId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(formatModelUnassignedMessage(picked.modelId, picked.profileId));
}