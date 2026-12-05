/**
 * Pure decision logic for the model commands (issue #239): which models can
 * have their reasoning effort configured, what the level picker offers, which
 * override entry a pick writes, and the resulting user-facing messages.
 * No `vscode` imports, so every branch is testable directly.
 */
import type { AvailableModelOption } from "./availableModelPicker";
import { toDisplayMetadata, type ModelMetadata } from "./modelCatalog";
import { AUTO_EFFORT } from "./profiles";
import type { CommandPickItem } from "./commandPickItem";

export const RESET_EFFORT_LABEL = "Reset to auto";

/** Informational message when no discovered model documents effort levels. */
export const NO_SELECTABLE_EFFORT_MODELS_MESSAGE =
  "No NaN Builders models with selectable reasoning effort are available (configure an API key first).";

export interface EffortModelEntry {
  id: string;
  name: string;
  ladder: readonly string[];
}

/** Keeps only models whose catalog entry documents real effort levels. */
export function selectEffortModels(models: readonly EffortModelEntry[]): EffortModelEntry[] {
  return models.filter((entry) => entry.ladder.length > 0);
}

export interface EffortModelPickItem extends CommandPickItem {
  id: string;
}

/** Model rows for the first picker step. */
export function buildEffortModelItems(entries: readonly EffortModelEntry[]): EffortModelPickItem[] {
  return entries.map(({ id, name, ladder }) => ({
    id,
    label: name,
    description: ladder.join(" < "),
  }));
}

/** Level rows: the model's ladder (current one annotated) plus the reset row. */
export function buildEffortLevelItems(
  ladder: readonly string[],
  current: string,
  perModel: string | undefined,
): CommandPickItem[] {
  return [
    ...ladder.map((level) => ({
      label: level,
      description: level === current ? "$(checkmark) current" : undefined,
      detail: level === current ? (perModel ? "per-model override" : "effective default") : undefined,
    })),
    {
      label: RESET_EFFORT_LABEL,
      description: perModel ? "clears the per-model override" : "no override set",
      detail: "Use the global default / model default.",
    },
  ];
}

/** Title of the level picker, naming the routed profile when there is one. */
export function effortLevelPickerTitle(modelLabel: string, routedTo: string | undefined): string {
  return `${modelLabel}: reasoning effort${routedTo ? ` (profile "${routedTo}")` : ""}`;
}

/**
 * The override key that governs the request: the `profile::model` assignment
 * when the model is routed to a profile, else the plain model id.
 */
export function effortOverrideKey(modelId: string, routedTo: string | undefined): string {
  return routedTo ? `${routedTo}::${modelId}` : modelId;
}

export interface EffortWritePlan {
  next: Record<string, unknown>;
  message: string;
}

/**
 * Computes the next `reasoningEffortByModel` record and the confirmation
 * message for a level pick. A routed model keeps its `profile::model` entry
 * (routing is not an effort), so "Reset to auto" resets it instead of removing.
 */
export function decideEffortWrite(params: {
  overrides: Record<string, unknown>;
  overrideKey: string;
  routedTo: string | undefined;
  modelLabel: string;
  pickedLabel: string;
}): EffortWritePlan {
  const next: Record<string, unknown> = { ...params.overrides };
  if (params.pickedLabel === RESET_EFFORT_LABEL) {
    if (params.routedTo) {
      next[params.overrideKey] = AUTO_EFFORT;
    } else {
      delete next[params.overrideKey];
    }
  } else {
    next[params.overrideKey] = params.pickedLabel;
  }
  const message =
    params.pickedLabel === RESET_EFFORT_LABEL
      ? `NaN Builders: ${params.modelLabel} reasoning effort reset to auto.`
      : `NaN Builders: ${params.modelLabel} reasoning effort set to ${params.pickedLabel}.`;
  return { next, message };
}

/** Appended routing reminder when the effort was changed on a routed model. */
export function effortRoutedFollowup(routedTo: string): string {
  return `The model still uses profile "${routedTo}".`;
}

/** Warning when discovery produced no models for the completion picker. */
export const NO_MODELS_DISCOVERED_MESSAGE =
  "NaN Builders cannot set an inline completion model yet: no usable models were discovered for the configured API key. Run 'NaN Builders: Manage Provider' to add or validate a key, then try again.";

/** Informational message when the completion model selection did not change. */
export function completionUnchangedMessage(next: string | undefined): string {
  return next
    ? `NaN Builders: inline completions already use ${next}.`
    : "NaN Builders: inline completions are already disabled.";
}

/** Informational message after the completion model setting was written. */
export function completionChangedMessage(next: string | undefined): string {
  return next
    ? `NaN Builders: inline completions now use ${next}.`
    : "NaN Builders: inline completions disabled.";
}

/** Warning from Show Available Models when the credential has no key. */
export function formatNoKeyModelsMessage(profileId: string | undefined): string {
  return profileId
    ? `NaN Builders profile "${profileId}" has no API key. Add one to list the models it can use.`
    : "No NaN Builders API key is configured. Add one to list the models your key can use.";
}

/** Warning when the curated model list rendered no rows. */
export const NO_USABLE_CHAT_MODELS_MESSAGE =
  "NaN Builders found no usable chat models for the configured API key. Run 'NaN Builders: Test Connection' to diagnose the key and endpoint.";

/** Informational message after a model id was copied to the clipboard. */
export function formatCopiedModelMessage(modelId: string): string {
  return `NaN Builders: copied ${modelId} to the clipboard.`;
}

/** Merges discovered host models with catalog metadata for the picker. */
export function toAvailableModelOptions(
  models: readonly { id: string }[],
  metadata: readonly ModelMetadata[],
): AvailableModelOption[] {
  const byId = new Map(metadata.map((model) => [model.id, model]));
  return models.map((model) => {
    const info = byId.get(model.id) ?? toDisplayMetadata(model.id);
    return {
      id: model.id,
      name: info.name,
      contextWindow: info.contextWindow,
      maxOutputTokens: info.maxOutputTokens,
      imageInput: info.imageInput,
      toolCalling: info.toolCalling,
      largerModel: info.largerModel,
    };
  });
}
