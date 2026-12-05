/**
 * Pure state derivation for the inline-completion status bar item (#209).
 *
 * Free of `vscode` imports so unit tests can cover the off/excluded/active
 * decision with the same exclusion helpers the provider uses at request time.
 */

import { isCompletionExcluded } from "./completionExclusions";

export type CompletionStatus = "off" | "excluded" | "paused" | "active";

export interface CompletionStatusInput {
  /** `nanBuilders.completionModel` setting value (may be empty or whitespace). */
  model: string;
  /** VS Code language id of the active document. */
  languageId: string;
  /** File path of the active document. */
  filePath: string;
  /** `globalState` pause flag; a paused completion reports "paused" (#235). */
  paused?: boolean;
  /** Configured language ids; `undefined` applies the defaults. */
  excludedLanguages?: readonly string[];
  /** Configured globs; `undefined` applies the defaults. */
  excludedGlobs?: readonly string[];
}

/**
 * Derive the completion status for the active editor: no configured model is
 * "off"; an active pause reports "paused" (#235); otherwise the same
 * language/glob exclusions the provider applies at request time decide
 * between "excluded" and "active".
 */
export function deriveCompletionStatus(input: CompletionStatusInput): CompletionStatus {
  const model = input.model.trim();
  if (!model) {
    return "off";
  }
  if (input.paused === true) {
    return "paused";
  }
  if (
    isCompletionExcluded({
      languageId: input.languageId,
      filePath: input.filePath,
      excludedLanguages: input.excludedLanguages,
      excludedGlobs: input.excludedGlobs,
    })
  ) {
    return "excluded";
  }
  return "active";
}

export interface CompletionStatusPresentation {
  /** Compact status bar text, codicon prefix included. */
  text: string;
  /** Tooltip explaining the state and what clicking does. */
  tooltip: string;
}

/** Status bar presentation for a derived state; the item opens the model picker on click. */
export function completionStatusPresentation(status: CompletionStatus, model: string): CompletionStatusPresentation {
  const trimmed = model.trim();
  switch (status) {
    case "off":
      return {
        text: "$(circle-slash) NaN completions off",
        tooltip: "NaN Builders inline completions are off. Click to choose an inline completion model.",
      };
    case "excluded":
      return {
        text: "$(eye-closed) NaN completions excluded",
        tooltip:
          "Inline completions are excluded for this file (language or path rule). Click to change the completion model.",
      };
    case "paused":
      return {
        text: "$(debug-pause) NaN completions paused",
        tooltip:
          "Inline completions are paused. Click to choose a completion model, or run 'NaN Builders: Toggle Inline Completions' to resume.",
      };
    case "active":
      return {
        text: `$(check) NaN ${trimmed}`,
        tooltip: `Inline completions active with ${trimmed}. Click to change the completion model.`,
      };
  }
}