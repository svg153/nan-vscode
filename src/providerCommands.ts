import * as vscode from "vscode";
import { NAN_DASHBOARD_URL, NAN_DOCS_URL, SECRET_API_KEY } from "./constants";
import { diagnostic } from "./diagnostics";
import { errorMessage, isAbortError } from "./errors";
import { effortOverrides, profileSettings } from "./extensionSettings";
import { COMPLETION_PAUSED_KEY } from "./completionToggle";
import { HttpEndpointConsentDeniedError } from "./httpEndpointGuard";
import { currentCompletionModel, setCompletionModel } from "./modelCommands";
import { manageProfiles } from "./profileCommands";
import { assignModelProfile, clearModelAssignment } from "./profileAssignments";
import { ModelDiscoveryError, type NanChatModelProvider } from "./provider";
import { formatConnectionOk, formatConnectionWarning } from "./providerDiagnostics";
import { parseProfileModelAssignment, profileSecretName, readConfiguredCredential, resolveActiveProfile } from "./profiles";
import { toQuickPickItems } from "./vscodePickItems";
import {
  buildProviderMenu,
  credentialScope,
  formatConnectionOkMessage,
  formatKeyRemovedMessage,
  formatKeySaveConsentMessage,
  formatKeySavedMessage,
  formatKeyValidMessage,
  formatMissingKeyTestConnectionMessage,
  keyInputPrompts,
  TEST_CONNECTION_CONSENT_DENIED_MESSAGE,
  VALIDATION_CONSENT_DENIED_MESSAGE,
} from "./providerCommandLogic";

export async function manageProvider(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
  onToggleCompletions?: () => Promise<void>,
  onCompletionModelSet?: () => void,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const credential = await readConfiguredCredential(settings, (name) => context.secrets.get(name), SECRET_API_KEY);
  const existing = credential.apiKey;
  const scope = credentialScope(activeProfile);
  const assignments = Object.keys(effortOverrides()).filter((key) => parseProfileModelAssignment(key) !== undefined);
  const completionModel = currentCompletionModel();
  const inlinePaused = context.globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;

  const items = buildProviderMenu({
    existingKey: !!existing,
    scope,
    profiles: settings.profiles,
    activeProfile,
    assignmentCount: assignments.length,
    completionModel,
    inlinePaused,
  });

  const choice = await vscode.window.showQuickPick(toQuickPickItems(items), {
    title: "NaN Builders",
    placeHolder: "Manage the VS Code language model provider",
  });
  if (!choice?.action) {
    return;
  }

  switch (choice.action) {
    case "set": {
      const input = keyInputPrompts(activeProfile, activeProfile ? profileSecretName(activeProfile) : "");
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
      if (activeProfile) {
        await provider.setProfileKey(activeProfile, value.trim());
      } else {
        await provider.setApiKey(value.trim());
      }
      try {
        const count = await provider.validateConfiguredKey();
        vscode.window.showInformationMessage(formatKeySavedMessage(scope, count));
        await onKeyChanged?.();
      } catch (error) {
        if (error instanceof HttpEndpointConsentDeniedError) {
          vscode.window.showInformationMessage(formatKeySaveConsentMessage(scope));
        } else if (!isAbortError(error)) {
          vscode.window.showErrorMessage(errorMessage(error));
        }
      }
      return;
    }
    case "validate": {
      try {
        const count = await provider.validateConfiguredKey();
        provider.refresh();
        vscode.window.showInformationMessage(formatKeyValidMessage(scope, count));
      } catch (error) {
        if (error instanceof HttpEndpointConsentDeniedError) {
          vscode.window.showInformationMessage(VALIDATION_CONSENT_DENIED_MESSAGE);
        } else if (!isAbortError(error)) {
          vscode.window.showErrorMessage(errorMessage(error));
        }
      }
      return;
    }
    case "clear":
      if (activeProfile) {
        await provider.clearProfileKey(activeProfile);
      } else {
        await provider.clearApiKey();
      }
      vscode.window.showInformationMessage(formatKeyRemovedMessage(scope));
      return;
    case "completionModel":
      await setCompletionModel(provider, onCompletionModelSet);
      return;
    case "toggleCompletions":
      if (onToggleCompletions) {
        await onToggleCompletions();
      }
      return;
    case "profiles":
      await manageProfiles(context, provider, onKeyChanged);
      return;
    case "assign":
      await assignModelProfile(provider);
      return;
    case "unassign":
      await clearModelAssignment(provider);
      return;
    case "dashboard":
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DASHBOARD_URL));
      return;
    case "docs":
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DOCS_URL));
      return;
  }
}

/**
 * "Test Connection": silent, read-only model discovery for the stored key.
 * A missing key, no reachable models, or a gateway error each produce an
 * actionable warning; gateway text is sanitized before it is displayed.
 */
export async function testConnection(provider: NanChatModelProvider): Promise<void> {
  const credential = await provider.configuredCredential();
  if (!credential.apiKey) {
    vscode.window.showWarningMessage(formatMissingKeyTestConnectionMessage(credential.profileId));
    return;
  }

  try {
    const modelIds = await provider.probeConfiguredKey();
    diagnostic("testConnection.complete", { modelCount: modelIds.length });
    if (modelIds.length === 0) {
      vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), provider.discoveryError()));
      return;
    }
    vscode.window.showInformationMessage(formatConnectionOkMessage(formatConnectionOk(modelIds)));
  } catch (error) {
    if (error instanceof HttpEndpointConsentDeniedError) {
      vscode.window.showWarningMessage(TEST_CONNECTION_CONSENT_DENIED_MESSAGE);
      return;
    }
    if (isAbortError(error)) {
      return;
    }
    diagnostic("testConnection.error", { errorName: error instanceof Error ? error.name : typeof error });
    vscode.window.showWarningMessage(
      formatConnectionWarning(
        provider.getBaseUrl(),
        error instanceof ModelDiscoveryError
          ? error
          : error instanceof Error
            ? error.message
            : String(error),
      ),
    );
  }
}