import * as vscode from "vscode";
import {
  AUTO_EFFORT,
  assignModelToProfile,
  assignedProfileForModel,
  parseProfileModelAssignment,
  removeModelAssignment,
  resolveActiveProfile,
} from "./profiles";
import { effortOverrides, profileSettings } from "./extensionSettings";
import { getKnownModel } from "./modelCatalog";
import type { NanChatModelProvider } from "./provider";

/** Models worth offering for an assignment, live discovery first. */
async function assignableModelIds(provider: NanChatModelProvider): Promise<string[]> {
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
    const ids = models.map((model) => model.id);
    return ids.length > 0 ? ids : provider.trackedModelIds();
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
    vscode.window.showInformationMessage("No NaN Builders models are available to assign yet.");
    return undefined;
  }
  const overrides = effortOverrides();
  const profiles = profileSettings().profiles;
  const picked = await vscode.window.showQuickPick(
    ids.map((id) => {
      const assigned = assignedProfileForModel(overrides, id, profiles);
      return {
        id,
        label: id,
        description: assigned ? `profile "${assigned}"` : undefined,
        detail: assigned ? "Already assigned; picking it keeps the model on one profile." : undefined,
      };
    }),
    { title, placeHolder: "Choose a model" },
  );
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
    vscode.window.showInformationMessage(
      "Add a profile first: NaN Builders: Manage Provider → Profiles → Add profile.",
    );
    return;
  }
  const activeProfile = resolveActiveProfile(settings);
  const profilePick = await vscode.window.showQuickPick(
    settings.profiles.map((profileId) => ({
      label: profileId,
      description: profileId === activeProfile ? "active profile" : undefined,
    })),
    { title: "NaN Builders: profile serving one model", placeHolder: "Choose the profile whose API key the model uses" },
  );
  if (!profilePick) {
    return;
  }
  const model = await pickAssignmentModel(provider, `Model served by profile "${profilePick.label}"`);
  if (!model) {
    return;
  }
  const effortPick = await vscode.window.showQuickPick(
    [
      {
        label: AUTO_EFFORT,
        description: "routing only",
        detail: "Keep the model's normal reasoning effort resolution.",
      },
      ...model.ladder.map((level) => ({
        label: level,
        description: "effort for this profile",
        detail: `${model.id} on profile "${profilePick.label}" runs at ${level}.`,
      })),
    ],
    {
      title: `${model.id} on profile "${profilePick.label}"`,
      placeHolder: "Reasoning effort stored with the assignment",
    },
  );
  if (!effortPick) {
    return;
  }
  const next = assignModelToProfile(effortOverrides(), profilePick.label, model.id, effortPick.label);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(
    `NaN Builders: ${model.id} now uses profile "${profilePick.label}".`,
  );
}

/** Removes one `profile::model` entry, falling the model back to the active profile. */
export async function clearModelAssignment(provider: NanChatModelProvider): Promise<void> {
  const overrides = effortOverrides();
  const entries = Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment): assignment is { profileId: string; modelId: string } => assignment !== undefined);
  if (entries.length === 0) {
    vscode.window.showInformationMessage("No NaN Builders model assignments are configured.");
    return;
  }
  const picked = await vscode.window.showQuickPick(
    entries.map((assignment) => ({
      label: assignment.modelId,
      description: `profile "${assignment.profileId}"`,
      modelId: assignment.modelId,
      profileId: assignment.profileId,
    })),
    { title: "NaN Builders: remove a model assignment", placeHolder: "The model falls back to the active profile" },
  );
  if (!picked) {
    return;
  }
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeModelAssignment(overrides, picked.modelId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(
    `NaN Builders: ${picked.modelId} is no longer assigned to profile "${picked.profileId}".`,
  );
}