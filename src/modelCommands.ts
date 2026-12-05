import * as vscode from "vscode";
import { buildAvailableModelPickItems, type AvailableModelOption } from "./availableModelPicker";
import { buildCompletionModelPickItems, completionModelFromPick } from "./completionModelPicker";
import {
  COMPLETION_PAUSED_KEY,
  SET_COMPLETION_MODEL_COMMAND,
  decideInlineCompletionToggle,
  resumeOnModelSelection,
} from "./completionToggle";
import { diagnostic } from "./diagnostics";
import { getKnownModel, resolveReasoningEffort, toDisplayMetadata, type ModelMetadata } from "./modelCatalog";
import { formatConnectionWarning } from "./providerDiagnostics";
import { AUTO_EFFORT, effortOverride, resolveModelRoute } from "./profiles";
import { profileSettings } from "./extensionSettings";
import type { NanChatModelProvider } from "./provider";
import { MANAGE_PROVIDER_ACTION } from "./vendorConflict";

/**
 * Per-model reasoning effort selector: picks a model that documents effort
 * levels, then one of that model's real levels (or resets it to auto).
 * Overrides land in `nanBuilders.reasoningEffortByModel`.
 */
export async function setModelReasoningEffort(provider: NanChatModelProvider): Promise<void> {
  const cancellation = new vscode.CancellationTokenSource();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await provider.provideLanguageModelChatInformation({ silent: false }, cancellation.token);
  } finally {
    cancellation.dispose();
  }
  const selectable = models
    .map((model) => ({ model, ladder: getKnownModel(model.id)?.reasoningEffortValues ?? [] }))
    .filter((entry) => entry.ladder.length > 0);
  if (selectable.length === 0) {
    vscode.window.showInformationMessage("No NaN Builders models with selectable reasoning effort are available (configure an API key first).");
    return;
  }
  const modelPick = await vscode.window.showQuickPick(
    selectable.map(({ model, ladder }) => ({
      id: model.id,
      label: model.name,
      description: ladder.join(" < "),
    })),
    { title: "NaN Builders: Set Model Reasoning Effort", placeHolder: "Choose a model" },
  );
  if (!modelPick) {
    return;
  }
  const selected = selectable.find((candidate) => candidate.model.id === modelPick.id)!;
  const entry = { id: selected.model.id, ladder: selected.ladder };
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const overrides = configuration.get<Record<string, unknown>>("reasoningEffortByModel", {});
  // The write targets the entry that actually governs the request: the
  // `profile::model` assignment when the model is routed to a profile, else the
  // plain model id.
  const route = resolveModelRoute(profileSettings(), overrides, entry.id);
  const overrideKey =
    route.source === "assignment" && route.profileId ? `${route.profileId}::${entry.id}` : entry.id;
  const routedTo = route.source === "assignment" ? route.profileId : undefined;
  const perModel = effortOverride(overrides, entry.id, route.profileId);
  const current = resolveReasoningEffort({
    perModelOverride: perModel,
    globalDefault: configuration.get<string>("defaultReasoningEffort", "auto"),
    ladder: entry.ladder,
  });
  const levelPick = await vscode.window.showQuickPick(
    [
      ...entry.ladder.map((level) => ({
        label: level,
        description: level === current ? "$(checkmark) current" : undefined,
        detail: level === current ? (perModel ? "per-model override" : "effective default") : undefined,
      })),
      { label: "Reset to auto", description: perModel ? "clears the per-model override" : "no override set", detail: "Use the global default / model default." },
    ],
    {
      title: `${modelPick.label}: reasoning effort${routedTo ? ` (profile "${routedTo}")` : ""}`,
      placeHolder: "Choose a level (values outside the model ladder are remapped to the closest one)",
    },
  );
  if (!levelPick) {
    return;
  }
  const next: Record<string, unknown> = { ...overrides };
  if (levelPick.label === "Reset to auto") {
    // A routed model keeps its `profile::model` entry (routing is not an
    // effort), so the entry is reset to `auto` instead of being removed.
    if (routedTo) {
      next[overrideKey] = AUTO_EFFORT;
    } else {
      delete next[overrideKey];
    }
  } else {
    next[overrideKey] = levelPick.label;
  }
  await configuration.update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  const message =
    levelPick.label === "Reset to auto"
      ? `NaN Builders: ${modelPick.label} reasoning effort reset to auto.`
      : `NaN Builders: ${modelPick.label} reasoning effort set to ${levelPick.label}.`;
  vscode.window.showInformationMessage(
    routedTo ? `${message} The model still uses profile "${routedTo}".` : message,
  );
}

/**
 * "Set Inline Completion Model": picks a discovered model, or clears
 * `nanBuilders.completionModel` to turn the feature off. The existing setting
 * listener registers or disposes the inline provider.
 */
export async function setCompletionModel(
  provider: NanChatModelProvider,
  /** Clears a stale pause and resyncs when a non-empty model is selected (#235). */
  onModelSelected?: () => void,
): Promise<void> {
  const cancellation = new vscode.CancellationTokenSource();
  // A failure recorded by an earlier command must not veto a warm cache, so
  // only a failure produced by this discovery call blocks the picker.
  const previousFailure = provider.discoveryError();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
  } finally {
    cancellation.dispose();
  }
  const failure = provider.discoveryError();
  if (failure && failure !== previousFailure) {
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), failure));
    return;
  }
  if (models.length === 0) {
    vscode.window.showWarningMessage(
      "NaN Builders cannot set an inline completion model yet: no usable models were discovered for the configured API key. Run 'NaN Builders: Manage Provider' to add or validate a key, then try again.",
    );
    return;
  }
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const current = currentCompletionModel();
  const pick = await vscode.window.showQuickPick(buildCompletionModelPickItems(models, current), {
    title: "NaN Builders: Set Inline Completion Model",
    placeHolder: "Choose the model used for ghost-text inline completions",
    matchOnDescription: true,
  });
  const next = completionModelFromPick(pick);
  if (next === undefined) {
    return;
  }
  if (next === current) {
    if (resumeOnModelSelection(next)) {
      onModelSelected?.();
    }
    vscode.window.showInformationMessage(
      next
        ? `NaN Builders: inline completions already use ${next}.`
        : "NaN Builders: inline completions are already disabled.",
    );
    return;
  }
  if (resumeOnModelSelection(next)) {
    // Clear the pause before the settings write so the config listener reads
    // the cleared flag and registers the provider.
    onModelSelected?.();
  }
  await configuration.update("completionModel", next, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(
    next
      ? `NaN Builders: inline completions now use ${next}.`
      : "NaN Builders: inline completions disabled.",
  );
}

/** Configured inline completion model, or "" when the feature is off. */
export function currentCompletionModel(): string {
  return vscode.workspace.getConfiguration("nanBuilders").get<string>("completionModel", "").trim();
}

/**
 * "Toggle Inline Completions" (#212): pauses or resumes ghost-text completions
 * without clearing `nanBuilders.completionModel`, so resuming never reopens the
 * model picker. The paused flag lives in `globalState` and survives window
 * reloads; `syncInlineCompletions` registers or disposes the provider, so a
 * paused extension sends no completion requests.
 */
export async function toggleInlineCompletions(
  globalState: vscode.Memento,
  syncInlineCompletions: () => void,
): Promise<void> {
  const paused = globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;
  const decision = decideInlineCompletionToggle(paused, currentCompletionModel());
  if (decision.kind === "no-model") {
    const choice = await vscode.window.showWarningMessage(decision.message, "Set Inline Completion Model");
    if (choice === "Set Inline Completion Model") {
      await vscode.commands.executeCommand(SET_COMPLETION_MODEL_COMMAND);
    }
    return;
  }
  await globalState.update(COMPLETION_PAUSED_KEY, decision.kind === "paused");
  syncInlineCompletions();
  vscode.window.showInformationMessage(decision.message);
}

/**
 * "Show Available Models": lists the chat models the configured key can reach,
 * with context and capability hints, and copies the selected id for
 * `profile::model` routing or `nanBuilders.completionModel`. Discovery goes
 * through the same cached path as the chat and inline-completion pickers, so a
 * warm cache answers without a second `/v1/models` request.
 */
export async function showAvailableModels(provider: NanChatModelProvider): Promise<void> {
  const credential = await provider.configuredCredential();
  if (!credential.apiKey) {
    const choice = await vscode.window.showWarningMessage(
      credential.profileId
        ? `NaN Builders profile "${credential.profileId}" has no API key. Add one to list the models it can use.`
        : "No NaN Builders API key is configured. Add one to list the models your key can use.",
      MANAGE_PROVIDER_ACTION,
    );
    if (choice === MANAGE_PROVIDER_ACTION) {
      await vscode.commands.executeCommand("nanBuilders.manage");
    }
    return;
  }

  const cancellation = new vscode.CancellationTokenSource();
  // A failure recorded by an earlier command must not veto a warm cache, so
  // only a failure produced by this discovery call blocks the picker.
  const previousFailure = provider.discoveryError();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
  } finally {
    cancellation.dispose();
  }
  const failure = provider.discoveryError();
  if (failure && failure !== previousFailure) {
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), failure));
    return;
  }

  const metadata = provider.cachedModelMetadata();
  if (!metadata) {
    // Curated static fallback: live discovery returned no chat model, so this
    // list would advertise access the configured key may not have.
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), undefined));
    return;
  }

  const items = buildAvailableModelPickItems(toAvailableModelOptions(models, metadata));
  if (items.length === 0) {
    vscode.window.showWarningMessage(
      "NaN Builders found no usable chat models for the configured API key. Run 'NaN Builders: Test Connection' to diagnose the key and endpoint.",
    );
    return;
  }

  const pick = await vscode.window.showQuickPick(items, {
    title: "NaN Builders: Available Models",
    placeHolder: "Copy a model id for profile::model routing or nanBuilders.completionModel",
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!pick) {
    return;
  }
  await vscode.env.clipboard.writeText(pick.model);
  diagnostic("showModels.copied", { model: pick.model });
  vscode.window.showInformationMessage(`NaN Builders: copied ${pick.model} to the clipboard.`);
}

function toAvailableModelOptions(
  models: readonly vscode.LanguageModelChatInformation[],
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