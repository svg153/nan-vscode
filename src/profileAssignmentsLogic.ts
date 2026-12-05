/**
 * Pure decision logic for the `profile::model` assignment commands
 * (issue #239): which models are offered, how the three picker steps render,
 * which assignments exist, and the confirmation messages. No `vscode` imports.
 */
import { AUTO_EFFORT, assignedProfileForModel, parseProfileModelAssignment } from "./profiles";
import type { CommandPickItem } from "./commandPickItem";

export const NO_ASSIGNABLE_MODELS_MESSAGE = "No NaN Builders models are available to assign yet.";
export const ADD_PROFILE_FIRST_MESSAGE =
  "Add a profile first: NaN Builders: Manage Provider → Profiles → Add profile.";
export const NO_MODEL_ASSIGNMENTS_MESSAGE = "No NaN Builders model assignments are configured.";

/** Live discovery first; fall back to the locally tracked ids when empty. */
export function resolveAssignableModelIds(discovered: readonly string[], tracked: readonly string[]): string[] {
  return discovered.length > 0 ? [...discovered] : [...tracked];
}

export interface AssignmentModelPickItem extends CommandPickItem {
  id: string;
}

/** Model rows annotated with the profile they already belong to, if any. */
export function buildAssignmentModelItems(
  ids: readonly string[],
  overrides: Record<string, unknown>,
  profiles: readonly string[],
): AssignmentModelPickItem[] {
  return ids.map((id) => {
    const assigned = assignedProfileForModel(overrides, id, profiles);
    return {
      id,
      label: id,
      description: assigned ? `profile "${assigned}"` : undefined,
      detail: assigned ? "Already assigned; picking it keeps the model on one profile." : undefined,
    };
  });
}

/** Profile rows for the first step of the assign flow. */
export function buildAssignmentProfileItems(
  profiles: readonly string[],
  activeProfile: string | undefined,
): CommandPickItem[] {
  return profiles.map((profileId) => ({
    label: profileId,
    description: profileId === activeProfile ? "active profile" : undefined,
  }));
}

/** Effort rows for the assignment entry: auto (routing only) plus the ladder. */
export function buildAssignmentEffortItems(
  modelId: string,
  profileId: string,
  ladder: readonly string[],
): CommandPickItem[] {
  return [
    {
      label: AUTO_EFFORT,
      description: "routing only",
      detail: "Keep the model's normal reasoning effort resolution.",
    },
    ...ladder.map((level) => ({
      label: level,
      description: "effort for this profile",
      detail: `${modelId} on profile "${profileId}" runs at ${level}.`,
    })),
  ];
}

/** Every `profile::model` entry currently stored in the overrides record. */
export function listModelAssignments(
  overrides: Record<string, unknown>,
): { profileId: string; modelId: string }[] {
  return Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment): assignment is { profileId: string; modelId: string } => assignment !== undefined);
}

export interface RemoveAssignmentPickItem extends CommandPickItem {
  modelId: string;
  profileId: string;
}

/** Removal rows built from the existing assignments. */
export function buildRemoveAssignmentItems(
  entries: readonly { profileId: string; modelId: string }[],
): RemoveAssignmentPickItem[] {
  return entries.map((assignment) => ({
    label: assignment.modelId,
    description: `profile "${assignment.profileId}"`,
    modelId: assignment.modelId,
    profileId: assignment.profileId,
  }));
}

export function formatModelAssignedMessage(modelId: string, profileId: string): string {
  return `NaN Builders: ${modelId} now uses profile "${profileId}".`;
}

export function formatModelUnassignedMessage(modelId: string, profileId: string): string {
  return `NaN Builders: ${modelId} is no longer assigned to profile "${profileId}".`;
}
