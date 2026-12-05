import * as vscode from "vscode";
import { completionStatusPresentation, deriveCompletionStatus } from "./completionStatus";
import { COMPLETION_PAUSED_KEY } from "./completionToggle";

/**
 * Compact status bar item describing inline completion state for the active
 * editor (#209): off (no model), paused (#235), excluded (language/glob
 * match), or active (model id). Clicking opens the existing completion model
 * picker. Respects `nanBuilders.showStatusBar` like the usage item.
 */
export class CompletionStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private readonly globalState?: vscode.Memento;

  constructor(globalState?: vscode.Memento) {
    this.globalState = globalState;
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 49);
    this.item.command = "nanBuilders.setCompletionModel";
    this.refresh();
  }

  /** Recompute the state from settings, the pause flag, and the active editor; hides when not applicable. */
  refresh(): void {
    const configuration = vscode.workspace.getConfiguration("nanBuilders");
    if (!configuration.get<boolean>("showStatusBar", true)) {
      this.item.hide();
      return;
    }
    const editor = vscode.window.activeTextEditor;
    if (!editor) {
      this.item.hide();
      return;
    }
    // The inline provider is registered only for the `file` scheme; untitled,
    // diff, and output documents never receive completions, so the item hides.
    if (editor.document.uri.scheme !== "file") {
      this.item.hide();
      return;
    }
    const model = configuration.get<string>("completionModel", "").trim();
    const paused = this.globalState?.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;
    const status = deriveCompletionStatus({
      model,
      paused,
      languageId: editor.document.languageId,
      filePath: editor.document.uri.fsPath,
      excludedLanguages: configuration.get<string[]>("completionExcludedLanguages"),
      excludedGlobs: configuration.get<string[]>("completionExcludedGlobs"),
    });
    const presentation = completionStatusPresentation(status, model);
    this.item.text = presentation.text;
    this.item.tooltip = presentation.tooltip;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}