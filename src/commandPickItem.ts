/**
 * Neutral QuickPick row model shared by the command logic modules.
 *
 * Kept free of `vscode` imports so the row-building decisions can be unit
 * tested without a VS Code host. The `separator` flag is rendered into a
 * `vscode.QuickPickItemKind.Separator` by the thin wrapper; every other field
 * maps one-to-one onto a VS Code QuickPickItem.
 */
export interface CommandPickItem {
  label: string;
  description?: string;
  detail?: string;
  /** When true the wrapper turns this row into a section separator. */
  separator?: boolean;
}
