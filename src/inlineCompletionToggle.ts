/**
 * Inline (ghost-text) completion toggle (#226).
 *
 * Turning completions off used to mean clearing `nanBuilders.completionModel`,
 * which throws away the model choice: turning them back on meant re-picking a
 * model from the catalog. A separate boolean keeps the choice intact.
 */

/** Boolean setting that pauses inline completions without clearing the model. */
export const INLINE_ENABLED_SETTING = "inlineCompletionsEnabled";
/** On by default, so an existing `completionModel` keeps producing suggestions. */
export const DEFAULT_INLINE_ENABLED = true;

/**
 * Non-boolean values fall back to the default: a malformed setting must not
 * silently disable a feature the user already configured.
 */
export function resolveInlineEnabled(value: unknown): boolean {
  return typeof value === "boolean" ? value : DEFAULT_INLINE_ENABLED;
}

export interface InlineToggleState {
  /** Whether completions should run after the toggle. */
  enabled: boolean;
  /** Notification text for the new state. */
  message: string;
}

/**
 * Next state for `nanBuilders.toggleInlineCompletions`. The message names the
 * blocker when the model setting is empty, because turning a feature "on" that
 * still cannot produce suggestions would be misleading. The model id is not
 * interpolated: it reaches a notification surface that renders codicons.
 */
export function toggleInlineCompletions(current: boolean, modelConfigured: boolean): InlineToggleState {
  const enabled = !current;
  if (!enabled) {
    return {
      enabled,
      message:
        "NaN Builders inline completions are off. The completion model setting is kept, " +
        "so running this command again resumes them without picking a model.",
    };
  }
  return {
    enabled,
    message: modelConfigured
      ? "NaN Builders inline completions are on."
      : "NaN Builders inline completions are on, but no completion model is set. " +
        "Run 'NaN Builders: Set Completion Model' to choose one.",
  };
}
