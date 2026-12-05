import * as vscode from "vscode";
import type { CommandPickItem } from "./commandPickItem";

/**
 * Renders neutral command picker rows as VS Code QuickPickItems. Separator
 * rows become `QuickPickItemKind.Separator`; every other row passes through
 * unchanged so payload extras (`action`, `id`, `profileId`, ...) survive to
 * the selected item.
 */
export function toQuickPickItems<T extends CommandPickItem>(items: readonly T[]): (vscode.QuickPickItem & T)[] {
  return items.map((item) =>
    item.separator
      ? ({ kind: vscode.QuickPickItemKind.Separator, label: item.label } as vscode.QuickPickItem & T)
      : (item as unknown as vscode.QuickPickItem & T),
  );
}
