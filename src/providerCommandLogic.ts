/**
 * Pure decision logic for the Manage Provider command (issue #239).
 *
 * Holds every choice the command makes — which menu rows exist for the
 * current state, what the credential scope is called, and which message a
 * key/validate/remove/test action produces — without touching `vscode`.
 * The thin wrapper in providerCommands.ts builds these from real VS Code
 * state and renders the results.
 */
import type { CommandPickItem } from "./commandPickItem";

export type ProviderAction =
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

export interface ProviderMenuItem extends CommandPickItem {
  action?: ProviderAction;
}

/** The credential Manage Provider acts on: the active profile, else the shared key. */
export function credentialScope(activeProfile: string | undefined): string {
  return activeProfile ? `profile "${activeProfile}"` : "shared key";
}

export interface ProviderMenuState {
  /** A key is configured for the active scope. */
  existingKey: boolean;
  /** Credential scope label, from credentialScope(). */
  scope: string;
  /** Configured profile ids. */
  profiles: readonly string[];
  /** Active profile id, if any. */
  activeProfile: string | undefined;
  /** Count of `profile::model` assignment overrides configured. */
  assignmentCount: number;
  /** Configured inline completion model ("" when off). */
  completionModel: string;
  /** Whether inline completions are currently paused (#253). */
  inlinePaused: boolean;
}

/** Builds the Manage Provider menu rows, including conditional rows. */
export function buildProviderMenu(state: ProviderMenuState): ProviderMenuItem[] {
  const items: ProviderMenuItem[] = [
    {
      label: "$(key) Set or replace API key",
      description: state.existingKey ? `A key is configured for the ${state.scope}` : `No key configured for the ${state.scope}`,
      action: "set",
    },
    {
      label: "$(check) Validate API key and refresh models",
      description: state.existingKey ? `Check the ${state.scope} against /v1/models` : "Configure a key first",
      action: "validate",
    },
  ];

  if (state.existingKey) {
    items.push({
      label: "$(trash) Clear API key",
      description: `Remove the ${state.scope} from VS Code SecretStorage`,
      action: "clear",
    });
  }

  items.push(
    { label: "Inline completions", separator: true },
    {
      label: "$(edit) Set inline completion model",
      description: state.completionModel ? `Current: ${state.completionModel}` : "Off",
      action: "completionModel",
    },
    {
      label: state.inlinePaused
        ? "$(play) Resume inline completions"
        : "$(pause) Pause inline completions",
      description: state.completionModel
        ? state.inlinePaused
          ? "Paused; the model is kept"
          : "Keeps the model for a quick resume"
        : "Off",
      action: "toggleCompletions",
    },
    { label: "Profiles", separator: true },
    {
      label: "$(account) Manage profiles",
      description: state.profiles.length
        ? `${state.profiles.length} configured · active: ${state.activeProfile ?? "none"}`
        : "No profiles configured; models use the shared key",
      action: "profiles",
    },
    {
      label: "$(symbol-namespace) Assign a model to a profile",
      description: state.profiles.length ? "Route one model with a profile::model entry" : "Add a profile first",
      action: "assign",
    },
    ...(state.assignmentCount > 0
      ? [
          {
            label: "$(close) Remove a model assignment",
            description: `${state.assignmentCount} profile::model assignment(s) configured`,
            action: "unassign" as ProviderAction,
          },
        ]
      : []),
    { label: "Links", separator: true },
    {
      label: "$(link-external) Open NaN Builders dashboard",
      action: "dashboard",
    },
    {
      label: "$(book) Open NaN Builders documentation",
      action: "docs",
    },
  );
  return items;
}

/** InputBox prompts for the Set/replace key flow, phrased per scope. */
export function keyInputPrompts(activeProfile: string | undefined, secretStorageName: string): { title: string; prompt: string } {
  return {
    title: activeProfile ? `NaN Builders API Key for profile "${activeProfile}"` : "NaN Builders API Key",
    prompt: activeProfile
      ? `Paste the API key for profile "${activeProfile}". It is stored in VS Code SecretStorage under ${secretStorageName}.`
      : "Paste your API key. It is stored in VS Code SecretStorage.",
  };
}

/** Informational message after a key is saved and validated. */
export function formatKeySavedMessage(scope: string, count: number): string {
  return `NaN Builders API key saved for the ${scope}. ${count} model IDs are currently available to this API key.`;
}

/** Informational message when a key is saved but HTTP consent was denied. */
export function formatKeySaveConsentMessage(scope: string): string {
  return `The API key was saved for the ${scope}, but it was not validated because HTTP endpoint access was declined.`;
}

/** Informational message after Validate key succeeds. */
export function formatKeyValidMessage(scope: string, count: number): string {
  return `NaN Builders API key is valid for the ${scope}. ${count} model IDs are currently available to this API key.`;
}

/** Informational message when validation was blocked by HTTP consent. */
export const VALIDATION_CONSENT_DENIED_MESSAGE = "Validation was canceled because HTTP endpoint access was declined.";

/** Informational message after a key is removed from SecretStorage. */
export function formatKeyRemovedMessage(scope: string): string {
  return `NaN Builders API key removed from VS Code SecretStorage (${scope}).`;
}

/** Warning shown by Test Connection when the credential has no key. */
export function formatMissingKeyTestConnectionMessage(profileId: string | undefined): string {
  return profileId
    ? `NaN Builders profile "${profileId}" has no API key. Run 'NaN Builders: Manage Provider' → Profiles to set it, then test the connection again.`
    : "No NaN Builders API key is configured. Run 'NaN Builders: Manage Provider' to add one, then test the connection again.";
}

/** Warning shown by Test Connection when HTTP consent was denied. */
export const TEST_CONNECTION_CONSENT_DENIED_MESSAGE =
  "NaN Builders could not test the connection because access to the HTTP endpoint was declined.";

/** Informational message when the probe reached at least one model. */
export function formatConnectionOkMessage(okMessage: string): string {
  return `NaN Builders: ${okMessage}`;
}
