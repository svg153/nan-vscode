/**
 * Toggle state for "NaN Builders: Toggle Inline Completions" (#212).
 *
 * Pausing keeps `nanBuilders.completionModel` untouched so resuming works
 * without re-picking the model. Kept free of `vscode` imports so the state
 * logic and provider gating can be unit tested without a VS Code host.
 */

/** `globalState` key remembering whether inline completions are paused. */
export const COMPLETION_PAUSED_KEY = "nanBuilders.inlineCompletionsPaused";

/** Command offered when the toggle runs without a completion model configured. */
export const SET_COMPLETION_MODEL_COMMAND = "nanBuilders.setCompletionModel";

export type ToggleDecisionKind = "paused" | "resumed" | "no-model";

export interface ToggleDecision {
  kind: ToggleDecisionKind;
  /** User-facing message describing the outcome of the toggle. */
  message: string;
}

/**
 * Decides what `toggleInlineCompletions` does: with a configured model it
 * flips the paused flag; without one it warns and points to the model picker
 * instead of persisting anything.
 */
export function decideInlineCompletionToggle(paused: boolean, completionModel: string): ToggleDecision {
  const model = completionModel.trim();
  if (!model) {
    return {
      kind: "no-model",
      message:
        "NaN Builders: no inline completion model is configured. Set one first with 'NaN Builders: Set Inline Completion Model'.",
    };
  }
  if (paused) {
    return {
      kind: "resumed",
      message: `NaN Builders: inline completions resumed with ${model}.`,
    };
  }
  return {
    kind: "paused",
    message: `NaN Builders: inline completions paused; the model stays set to ${model}.`,
  };
}

/**
 * Whether the inline provider should be registered. Pausing or clearing the
 * model both unregister it, so a paused extension sends no completion
 * requests and keeps the model setting for a later resume.
 */
export function resolveInlineRegistration(completionModel: string, paused: boolean): "register" | "unregister" {
  return completionModel.trim() && !paused ? "register" : "unregister";
}

/**
 * Whether selecting a completion model should clear the paused flag: choosing
 * a model (even re-selecting the current one) is intent to have completions
 * on, so a stale pause must not silently swallow the selection.
 */
export function resumeOnModelSelection(nextCompletionModel: string): boolean {
  return nextCompletionModel.trim() !== "";
}