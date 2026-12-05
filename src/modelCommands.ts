import * as vscode from "vscode";
import { buildAvailableModelPickItems } from "./availableModelPicker";
import { buildCompletionModelPickItems, completionModelFromPick } from "./completionModelPicker";
import { resumeOnModelSelection } from "./completionToggle";
import { diagnostic } from "./diagnostics";
import { getKnownModel, resolveReasoningEffort } from "./modelCatalog";
import {
  buildEffortLevelItems,
  buildEffortModelItems,
  completionChangedMessage,
  completionUnchangedMessage,
  decideEffortWrite,
  effortLevelPickerTitle,
  effortOverrideKey,
  effortRoutedFollowup,
  formatCopiedModelMessage,
  formatNoKeyModelsMessage,
  NO_MODELS_DISCOVERED_MESSAGE,
  NO_SELECTABLE_EFFORT_MODELS_MESSAGE,
  NO_USABLE_CHAT_MODELS_MESSAGE,
  selectEffortModels,
  toAvailableModelOptions,
} from "./modelCommandLogic";
import { formatConnectionWarning } from "./providerDiagnostics";
import { effortOverride, resolveModelRoute } from "./profiles";
import { profileSettings } from "./extensionSettings";
import type { NanChatModelProvider } from "./provider";
import { MANAGE_PROVIDER_ACTION } from "./vendorConflict";
import { toQuickPickItems } from "./vscodePickItems";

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
  const selectable = selectEffortModels(
    models.map((model) => ({
      id: model.id,
      name: model.name,
      ladder: getKnownModel(model.id)?.reasoningEffortValues ?? [],
    })),
  );
  if (selectable.length === 0) {
    vscode.window.showInformationMessage(NO_SELECTABLE_EFFORT_MODELS_MESSAGE);
    return;
  }
  const modelPick = await vscode.window.showQuickPick(toQuickPickItems(buildEffortModelItems(selectable)), {
    title: "NaN Builders: Set Model Reasoning Effort",
    placeHolder: "Choose a model",
  });
  if (!modelPick) {
    return;
  }
  const selected = selectable.find((candidate) => candidate.id === modelPick.id)!;
  const entry = { id: selected.id, ladder: selected.ladder };
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const overrides = configuration.get<Record<string, unknown>>("reasoningEffortByModel", {});
  // The write targets the entry that actually governs the request: the
  // `profile::model` assignment when the model is routed to a profile, else the
  // plain model id.
  const route = resolveModelRoute(profileSettings(), overrides, entry.id);
  const routedTo = route.source === "assignment" ? route.profileId : undefined;
  const overrideKey = effortOverrideKey(entry.id, routedTo);
  const perModel = effortOverride(overrides, entry.id, route.profileId);
  const current = resolveReasoningEffort({
    perModelOverride: perModel,
    globalDefault: configuration.get<string>("defaultReasoningEffort", "auto"),
    ladder: entry.ladder,
  });
  const levelPick = await vscode.window.showQuickPick(
    toQuickPickItems(buildEffortLevelItems(entry.ladder, current, perModel)),
    {
      title: effortLevelPickerTitle(modelPick.label, routedTo),
      placeHolder: "Choose a level (values outside the model ladder are remapped to the closest one)",
    },
  );
  if (!levelPick) {
    return;
  }
  const { next, message } = decideEffortWrite({
    overrides,
    overrideKey,
    routedTo,
    modelLabel: modelPick.label,
    pickedLabel: levelPick.label,
  });
  await configuration.update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(routedTo ? `${message} ${effortRoutedFollowup(routedTo)}` : message);
}

/**
 * "Set Inline Completion Model": picks a discovered model, or clears
 * `nanBuilders.completionModel` to turn the feature off. The existing setting
 * listener registers or disposes the inline provider.
 */
export async function setCompletionModel(
  provider: NanChatModelProvider,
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
    vscode.window.showWarningMessage(NO_MODELS_DISCOVERED_MESSAGE);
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
    vscode.window.showInformationMessage(completionUnchangedMessage(next));
    return;
  }
  if (resumeOnModelSelection(next)) {
    // Clear the pause before the settings write so the config listener reads
    // the cleared flag and registers the provider (#235).
    onModelSelected?.();
  }
  await configuration.update("completionModel", next, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(completionChangedMessage(next));
}

/** Configured inline completion model, or "" when the feature is off. */
export function currentCompletionModel(): string {
  return vscode.workspace.getConfiguration("nanBuilders").get<string>("completionModel", "").trim();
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
      formatNoKeyModelsMessage(credential.profileId),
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
    vscode.window.showWarningMessage(NO_USABLE_CHAT_MODELS_MESSAGE);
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
  vscode.window.showInformationMessage(formatCopiedModelMessage(pick.model));
}