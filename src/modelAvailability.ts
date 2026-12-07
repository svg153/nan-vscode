/**
 * One classifier for "nothing usable came back" (#597).
 *
 * Three surfaces reported an empty model list as a success or blamed the wrong
 * cause: the key-save toast said "N model IDs are available" for N = 0, Refresh
 * Models said "refreshed: 0 models available", and the reasoning-effort picker
 * told every empty catalog to "configure an API key first" even when the key
 * was fine and discovery had failed. The decisions live here so each input
 * combination is covered by a test instead of by three ad-hoc `if`s.
 */

import { COMMAND_TITLES, PUBLIC_COMMANDS } from "./constants";

export interface ModelAvailabilityContext {
  /** A key is stored for the active profile (or the shared key). */
  readonly keyPresent: boolean;
  /** Discovery produced a recorded failure on this attempt. */
  readonly discoveryFailed: boolean;
  /** Chat model ids the gateway returned, before this extension filtered them. */
  readonly discoveredCount: number;
  /** Ids that survived filtering and are offered to the user. */
  readonly offeredCount: number;
}

/** Actionable guidance for an empty model list, or undefined when models exist. */
export interface ModelAvailabilityGuidance {
  /** True when nothing can be offered, so the caller must not report success. */
  readonly blocked: boolean;
  readonly message: string;
  /** A `PUBLIC_COMMANDS` id the message points at, so the action always exists. */
  readonly action?: string;
}

/**
 * Guidance for the current model availability, or `undefined` when at least
 * one model is offered and the caller should report the normal success path.
 *
 * The order matters: a missing key explains everything, a recorded failure
 * outranks "zero models returned" because the request never succeeded, and a
 * filter that discards every id is a configuration problem, not a key problem.
 */
export function describeModelAvailability(
  context: ModelAvailabilityContext,
): ModelAvailabilityGuidance | undefined {
  if (context.offeredCount > 0) {
    return undefined;
  }
  if (!context.keyPresent) {
    return {
      blocked: true,
      message:
        "No NaN Builders API key is configured, so no models can be listed. " +
        "Add a key with 'NaN Builders: Manage Provider'.",
      action: PUBLIC_COMMANDS.manage,
    };
  }
  if (context.discoveryFailed) {
    return {
      blocked: true,
      message:
        "Model discovery failed, so the available models are unknown. " +
        "Run 'NaN Builders: Test Connection' to see the recorded reason.",
      action: PUBLIC_COMMANDS.testConnection,
    };
  }
  if (context.discoveredCount === 0) {
    return {
      blocked: true,
      message:
        "The key was accepted but the gateway returned no chat models. " +
        "Check the account on the dashboard, then run 'NaN Builders: Refresh Models'.",
      action: PUBLIC_COMMANDS.showModels,
    };
  }
  return {
    blocked: true,
    message:
      `All ${context.discoveredCount} discovered model(s) were filtered out, so nothing is offered. ` +
      "Check 'nanBuilders.discoveryMode' and 'nanBuilders.includeUnknownModels'.",
    action: PUBLIC_COMMANDS.showDiagnostics,
  };
}

/**
 * Button label for a guidance action: the command's contributed title, so the
 * button names exactly what will run. Falls back to a neutral label for an id
 * that is not public, instead of printing a raw id at the user (#599).
 */
export function modelAvailabilityActionLabel(action: string): string {
  const entry = (Object.entries(PUBLIC_COMMANDS) as [keyof typeof PUBLIC_COMMANDS, string][]).find(
    ([, id]) => id === action,
  );
  return entry ? `NaN Builders: ${COMMAND_TITLES[entry[0]]}` : "NaN Builders: Fix it";
}