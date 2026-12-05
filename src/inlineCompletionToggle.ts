import * as vscode from "vscode";

import {
  COMPLETION_PAUSED_KEY,
  SET_COMPLETION_MODEL_COMMAND,
  decideInlineCompletionToggle,
} from "./completionToggle";
import { currentCompletionModel } from "./modelCommands";

/**
 * "Toggle Inline Completions" (#212): pauses or resumes ghost-text completions
 * without clearing `nanBuilders.completionModel`, so resuming never reopens the
 * model picker. The paused flag lives in `globalState` and survives window
 * reloads; `syncInlineCompletions` registers or disposes the provider, so a
 * paused extension sends no completion requests.
 *
 * Extracted from the activation shell to keep `extension.ts` thin (#221, #253).
 */
export async function toggleInlineCompletions(
  globalState: vscode.Memento,
  syncInlineCompletions: () => void,
): Promise<void> {
  const paused = globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;
  const decision = decideInlineCompletionToggle(paused, currentCompletionModel());
  if (decision.kind === "no-model") {
    const choice = await vscode.window.showWarningMessage(decision.message, "Set Inline Completion Model");
    if (choice === "Set Inline Completion Model") {
      await vscode.commands.executeCommand(SET_COMPLETION_MODEL_COMMAND);
    }
    return;
  }
  await globalState.update(COMPLETION_PAUSED_KEY, decision.kind === "paused");
  syncInlineCompletions();
  vscode.window.showInformationMessage(decision.message);
}