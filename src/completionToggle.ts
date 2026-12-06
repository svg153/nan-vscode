/**
 * Pure decision helpers for the "Toggle Inline Completions" command.
 *
 * Inline completions are driven entirely by the `nanBuilders.completionModel`
 * setting: a configured model registers the inline provider, an empty value
 * disposes it. Toggling therefore means pausing (clearing the setting while
 * remembering the model) or resuming (restoring the remembered model, or
 * falling back to the picker when nothing was remembered).
 */

export type CompletionToggleAction =
  | { kind: "pause"; model: string }
  | { kind: "resume"; model: string }
  | { kind: "pick" };

/** Decides what "Toggle Inline Completions" should do next. */
export function nextCompletionToggle(
  currentModel: string,
  lastModel: string | undefined,
): CompletionToggleAction {
  const current = currentModel.trim();
  if (current) {
    return { kind: "pause", model: current };
  }
  const last = (lastModel ?? "").trim();
  if (last) {
    return { kind: "resume", model: last };
  }
  return { kind: "pick" };
}

/** User-facing message for each toggle outcome ("" when the caller shows a picker). */
export function completionToggleMessage(action: CompletionToggleAction): string {
  switch (action.kind) {
    case "pause":
      return `NaN Builders: inline completions paused (was ${action.model}). Press the shortcut again to resume.`;
    case "resume":
      return `NaN Builders: inline completions resumed with ${action.model}.`;
    default:
      return "";
  }
}