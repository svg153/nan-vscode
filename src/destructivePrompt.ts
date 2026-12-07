/**
 * Modal confirmation for destructive actions (#595).
 *
 * "Clear API key" and the trash icon in the usage picker used to act on a
 * single click: a mis-click destroyed a secret the user has to re-paste, or the
 * whole local usage history. Both now ask first, name what will be destroyed,
 * and treat cancel as a no-op. The prompt text and the confirm/cancel decision
 * live here so both paths are testable without a host.
 */

/** Label of the button that performs the destructive action. */
export const CONFIRM_CLEAR_KEY_LABEL = "Clear key";
export const CONFIRM_CLEAR_HISTORY_LABEL = "Clear history";

export interface DestructivePrompt {
  /** Modal title: the question being asked. */
  title: string;
  /** Plain-text detail: exactly what is destroyed and what is not recoverable. */
  detail: string;
  /** Label of the destructive button; any other answer is a no-op. */
  confirmLabel: string;
}

/** Minimal message surface, so the decision is testable without a host. */
export interface ConfirmHost {
  showWarningMessage(
    message: string,
    options: { modal: true; detail: string },
    confirmLabel: string,
  ): Thenable<string | undefined>;
}

/**
 * Prompt for clearing a stored key. The profile id is quoted but never the key
 * itself, and the detail says the value cannot be recovered.
 */
export function describeClearKeyPrompt(profileId?: string): DestructivePrompt {
  const profile = profileId?.trim();
  return profile
    ? {
        title: `Clear the API key for profile "${profile}"?`,
        detail:
          "The key is deleted from VS Code SecretStorage and cannot be recovered. " +
          "Requests that resolve to this profile will fail until you paste a key again.",
        confirmLabel: CONFIRM_CLEAR_KEY_LABEL,
      }
    : {
        title: "Clear the shared NaN Builders API key?",
        detail:
          "The key is deleted from VS Code SecretStorage and cannot be recovered. " +
          "You will need to paste it again before NaN Builders can list models or answer chat.",
        confirmLabel: CONFIRM_CLEAR_KEY_LABEL,
      };
}

/** Prompt for erasing the local usage history, naming every span it removes. */
export function describeClearHistoryPrompt(): DestructivePrompt {
  return {
    title: "Clear local NaN Builders usage history?",
    detail:
      "This erases this session's totals, the per-model usage breakdown and the 30-day local " +
      "history from VS Code storage. Conversations you already exported are not affected.",
    confirmLabel: CONFIRM_CLEAR_HISTORY_LABEL,
  };
}

/**
 * True only when the user picked the destructive button. Dismissing the modal
 * is a no-op, which is what a destructive action should default to.
 */
export async function confirmDestructive(
  host: ConfirmHost,
  prompt: DestructivePrompt,
): Promise<boolean> {
  const choice = await host.showWarningMessage(
    prompt.title,
    { modal: true, detail: prompt.detail },
    prompt.confirmLabel,
  );
  return choice === prompt.confirmLabel;
}
