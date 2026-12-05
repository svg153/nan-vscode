import * as vscode from "vscode";
import { NAN_DASHBOARD_URL, NAN_DOCS_URL, SECRET_API_KEY } from "./constants";
import { diagnostic } from "./diagnostics";
import { errorMessage, isAbortError } from "./errors";
import { effortOverrides, profileSettings } from "./extensionSettings";
import { HttpEndpointConsentDeniedError } from "./httpEndpointGuard";
import { COMPLETION_PAUSED_KEY } from "./completionToggle";
import { currentCompletionModel, setCompletionModel } from "./modelCommands";
import { manageProfiles } from "./profileCommands";
import { assignModelProfile, clearModelAssignment } from "./profileAssignments";
import { ModelDiscoveryError, type NanChatModelProvider } from "./provider";
import { formatConnectionOk, formatConnectionWarning } from "./providerDiagnostics";
import { parseProfileModelAssignment, profileSecretName, readConfiguredCredential, resolveActiveProfile } from "./profiles";

type ProviderAction =
  | "set"
  | "validate"
  | "clear"
  | "completionModel"
  | "toggleCompletions"
  | "profiles"
  | "assign"
  | "unassign"
  | "dashboard"
  | "docs";

/** The credential Manage Provider acts on: the active profile, else the shared key. */
function credentialScope(activeProfile: string | undefined): string {
  return activeProfile ? `profile "${activeProfile}"` : "shared key";
}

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
  const completionPaused = context.globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;

  const items: Array<vscode.QuickPickItem & { action?: ProviderAction }> = [
    {
      label: "$(key) Set or replace API key",
      description: existing ? `A key is configured for the ${scope}` : `No key configured for the ${scope}`,
      action: "set",
    },
    {
      label: "$(check) Validate API key and refresh models",
      description: existing ? `Check the ${scope} against /v1/models` : "Configure a key first",
      action: "validate",
    },
  ];

  if (existing) {
    items.push({
      label: "$(trash) Clear API key",
      description: `Remove the ${scope} from VS Code SecretStorage`,
      action: "clear",
    });
  }

  items.push(
    { kind: vscode.QuickPickItemKind.Separator, label: "Inline completions" },
    {
      label: "$(edit) Set inline completion model",
      description: completionModel ? `Current: ${completionModel}` : "Off",
      action: "completionModel",
    },
    {
      label: completionPaused
        ? "$(play) Resume inline completions"
        : "$(pause) Pause inline completions",
      description: completionModel
        ? completionPaused
          ? "Paused; the model is kept"
          : "Keeps the model for a quick resume"
        : "Off",
      action: "toggleCompletions",
    },
    { kind: vscode.QuickPickItemKind.Separator, label: "Profiles" },
    {
      label: "$(account) Manage profiles",
      description: settings.profiles.length
        ? `${settings.profiles.length} configured · active: ${activeProfile ?? "none"}`
        : "No profiles configured; models use the shared key",
      action: "profiles",
    },
    {
      label: "$(symbol-namespace) Assign a model to a profile",
      description: settings.profiles.length
        ? "Route one model with a profile::model entry"
        : "Add a profile first",
      action: "assign",
    },
    ...(assignments.length > 0
      ? [
          {
            label: "$(close) Remove a model assignment",
            description: `${assignments.length} profile::model assignment(s) configured`,
            action: "unassign" as ProviderAction,
          },
        ]
      : []),
    { kind: vscode.QuickPickItemKind.Separator, label: "Links" },
    {
      label: "$(link-external) Open NaN Builders dashboard",
      action: "dashboard",
    },
    {
      label: "$(book) Open NaN Builders documentation",
      action: "docs",
    },
  );

  const choice = await vscode.window.showQuickPick(items, {
    title: "NaN Builders",
    placeHolder: "Manage the VS Code language model provider",
  });
  if (!choice?.action) {
    return;
  }

  switch (choice.action) {
    case "set": {
      const value = await vscode.window.showInputBox({
        title: activeProfile ? `NaN Builders API Key for profile "${activeProfile}"` : "NaN Builders API Key",
        prompt: activeProfile
          ? `Paste the API key for profile "${activeProfile}". It is stored in VS Code SecretStorage under ${profileSecretName(activeProfile)}.`
          : "Paste your API key. It is stored in VS Code SecretStorage.",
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
        vscode.window.showInformationMessage(
          `NaN Builders API key saved for the ${scope}. ${count} model IDs are currently available to this API key.`,
        );
        await onKeyChanged?.();
      } catch (error) {
        if (error instanceof HttpEndpointConsentDeniedError) {
          vscode.window.showInformationMessage(
            `The API key was saved for the ${scope}, but it was not validated because HTTP endpoint access was declined.`,
          );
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
        vscode.window.showInformationMessage(
          `NaN Builders API key is valid for the ${scope}. ${count} model IDs are currently available to this API key.`,
        );
      } catch (error) {
        if (error instanceof HttpEndpointConsentDeniedError) {
          vscode.window.showInformationMessage("Validation was canceled because HTTP endpoint access was declined.");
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
      vscode.window.showInformationMessage(
        `NaN Builders API key removed from VS Code SecretStorage (${scope}).`,
      );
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
    vscode.window.showWarningMessage(
      credential.profileId
        ? `NaN Builders profile "${credential.profileId}" has no API key. Run 'NaN Builders: Manage Provider' → Profiles to set it, then test the connection again.`
        : "No NaN Builders API key is configured. Run 'NaN Builders: Manage Provider' to add one, then test the connection again.",
    );
    return;
  }

  try {
    const modelIds = await provider.probeConfiguredKey();
    diagnostic("testConnection.complete", { modelCount: modelIds.length });
    if (modelIds.length === 0) {
      vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), provider.discoveryError()));
      return;
    }
    vscode.window.showInformationMessage(`NaN Builders: ${formatConnectionOk(modelIds)}`);
  } catch (error) {
    if (error instanceof HttpEndpointConsentDeniedError) {
      vscode.window.showWarningMessage(
        "NaN Builders could not test the connection because access to the HTTP endpoint was declined.",
      );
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