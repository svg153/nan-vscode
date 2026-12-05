import * as vscode from "vscode";
import { PROVIDER_VENDOR } from "./constants";
import {
  DIAGNOSTICS_COPIED_MESSAGE,
  formatHostModelReadFailure,
  formatReportBuildFailure,
  formatSecretListReadFailure,
  runCopyDiagnostics,
  runShowDiagnostics,
  shouldDetectVendorConflict,
} from "./diagnosticsCommandLogic";
import { diagnostic } from "./diagnostics";
import { errorMessage } from "./errors";
import { effortOverrides, profileSettings } from "./extensionSettings";
import { parseProfileModelAssignment, resolveActiveProfile } from "./profiles";
import {
  collectDiagnostics,
  formatClipboardReport,
  selectHostModels,
  type DiagnosticsInput,
} from "./providerDiagnostics";
import { detectVendorConflict, type VendorConflict } from "./vendorConflict";
import type { NanChatModelProvider } from "./provider";

/**
 * Model ids this extension publishes right now. `silent` never prompts for a
 * key, so with no key configured this is an empty list (nothing published yet).
 * `undefined` means the provider could not answer; detection then skips.
 */
async function publishedModelIds(provider: NanChatModelProvider): Promise<string[] | undefined> {
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
    return models.map((model) => model.id);
  } catch (error) {
    diagnostic("provider.vendorConflict.checkFailed", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return undefined;
  } finally {
    cancellation.dispose();
  }
}

/**
 * Compares the host's `nan-builders` models with the ids this extension
 * publishes. Never throws: a failing `selectChatModels` is diagnostics-only.
 * When the caller already selected the host models, pass them to avoid a
 * second selection.
 */
export async function detectHostVendorConflict(
  provider: NanChatModelProvider,
  hostModels?: Awaited<ReturnType<typeof selectHostModels>>,
): Promise<VendorConflict | undefined> {
  const ownIds = await publishedModelIds(provider);
  if (!shouldDetectVendorConflict(ownIds)) {
    return undefined;
  }
  let observed: Awaited<ReturnType<typeof selectHostModels>>;
  try {
    observed = hostModels ?? (await selectHostModels(vscode.lm, PROVIDER_VENDOR));
  } catch (error) {
    diagnostic("provider.vendorConflict.checkFailed", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return undefined;
  }
  return detectVendorConflict(
    observed.map((model) => model.id),
    ownIds ?? [],
  );
}

/**
 * Shared snapshot behind "Show Diagnostics" and "Copy Diagnostics Report".
 * Selecting host models can run provider discovery, which updates the native
 * endpoint, stored key, cache, and discovery error, so it is selected first and
 * the returned input reflects the state those models were produced from. Only
 * secret *names* are read here: key values never enter the snapshot.
 */
async function diagnosticsInput(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<DiagnosticsInput> {
  let hostModels: Awaited<ReturnType<typeof selectHostModels>>;
  try {
    hostModels = await selectHostModels(vscode.lm, PROVIDER_VENDOR);
  } catch (error) {
    throw new Error(formatHostModelReadFailure(errorMessage(error)));
  }

  let secretKeys: readonly string[];
  try {
    secretKeys = await context.secrets.keys();
  } catch (error) {
    throw new Error(formatSecretListReadFailure(errorMessage(error)));
  }

  const settings = profileSettings();
  const vendorConflict = await detectHostVendorConflict(provider, hostModels);
  return {
    extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
    vscodeVersion: vscode.version,
    baseUrl: provider.getBaseUrl(),
    configuration: vscode.workspace.getConfiguration("nanBuilders"),
    hostModels,
    secretKeys,
    trackedModels: provider.trackedModelIds(),
    lastDiscoveryError: provider.discoveryError(),
    vendorConflict,
    profiles: settings.profiles,
    activeProfile: resolveActiveProfile(settings),
    profileAssignments: Object.keys(effortOverrides())
      .map((key) => parseProfileModelAssignment(key))
      .filter((assignment): assignment is { profileId: string; modelId: string } => assignment !== undefined),
    failover: provider.failoverState(),
  };
}

/** Report text shared by both diagnostics commands; errors are user-facing. */
async function diagnosticsReport(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<string> {
  const input = await diagnosticsInput(context, provider);
  try {
    return collectDiagnostics(input);
  } catch (error) {
    throw new Error(formatReportBuildFailure(errorMessage(error)));
  }
}

/**
 * "Show Diagnostics": a pasteable Markdown dump of versions, endpoint, the
 * models this VS Code host actually exposes, the configured key count, the
 * locally tracked models, and any runtime vendor conflict. Never includes key
 * material.
 */
export async function showDiagnostics(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  channel: vscode.OutputChannel,
): Promise<void> {
  await runShowDiagnostics({
    buildReport: () => diagnosticsReport(context, provider),
    showAsDocument: async (markdown) => {
      const document = await vscode.workspace.openTextDocument({ language: "markdown", content: markdown });
      await vscode.window.showTextDocument(document, { preview: false });
    },
    showInChannel: (markdown) => {
      channel.appendLine(markdown);
      channel.show(true);
    },
    showError: (message) => vscode.window.showErrorMessage(message),
  });
}

/**
 * "Copy Diagnostics Report": the same redacted report as "Show Diagnostics" on
 * the clipboard, ready to paste into a bug report, followed by a confirmation.
 */
export async function copyDiagnostics(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<void> {
  await runCopyDiagnostics({
    buildReport: () => diagnosticsReport(context, provider),
    formatReport: formatClipboardReport,
    copyToClipboard: async (text) => {
      await vscode.env.clipboard.writeText(text);
    },
    showError: (message) => vscode.window.showErrorMessage(message),
    showCopied: () => vscode.window.showInformationMessage(DIAGNOSTICS_COPIED_MESSAGE),
  });
}