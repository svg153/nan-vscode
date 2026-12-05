import * as vscode from "vscode";
import { NAN_DASHBOARD_URL } from "./constants";
import type { AccountUsageService } from "./accountUsage";
import {
  buildAccountItems,
  buildUsagePickerItems,
  formatLowCreditsWarning,
  SHOW_USAGE_ACTION,
  USAGE_HISTORY_CLEARED_MESSAGE,
  USAGE_HISTORY_CLEAR_FAILED_MESSAGE,
  usageButtonAction,
  usageLinkForLabel,
} from "./usageCommandLogic";
import type { UsageTracker } from "./usageTracker";
import type { RemainingCredits } from "./usagePresentation";
import { toQuickPickItems } from "./vscodePickItems";

export { SHOW_USAGE_ACTION };

/** Picker rows assembled from the account service and the local tracker. */
function buildQuickPickItems(account: AccountUsageService, usage: UsageTracker): vscode.QuickPickItem[] {
  return toQuickPickItems(
    buildUsagePickerItems({
      accountItems: buildAccountItems(account.snapshot, account.lastError),
      quotaItems: usage.quotaItems(),
      historyItems: usage.historyItems(),
    }),
  );
}

/** One warning per threshold crossing; "Show Usage" opens the account-usage QuickPick. */
export async function warnLowCredits(remaining: RemainingCredits): Promise<void> {
  const choice = await vscode.window.showWarningMessage(formatLowCreditsWarning(remaining), SHOW_USAGE_ACTION);
  if (choice === SHOW_USAGE_ACTION) {
    await vscode.commands.executeCommand("nanBuilders.showUsage");
  }
}

/**
 * "Show Usage": account-wide credit usage, billing posture, local daily history,
 * and quick links to the NaN Builders dashboard and docs.
 */
export function showUsagePicker(
  account: AccountUsageService,
  usage: UsageTracker,
  refreshAccountUsage: (options?: { force?: boolean; manual?: boolean }) => Promise<void>,
  onManageProvider: () => Promise<void>,
): void {
  const picker = vscode.window.createQuickPick<vscode.QuickPickItem>();
  picker.title = "NaN Builders usage";
  picker.placeholder = "Account-wide credit usage, billing posture, and this extension's local history.";
  picker.matchOnDescription = true;
  picker.matchOnDetail = true;
  picker.items = buildQuickPickItems(account, usage);
  picker.buttons = [
    { iconPath: new vscode.ThemeIcon("refresh"), tooltip: "Refresh account usage" },
    { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Clear local usage history" },
    { iconPath: new vscode.ThemeIcon("gear"), tooltip: "Manage provider (API key)" },
    { iconPath: new vscode.ThemeIcon("globe"), tooltip: "Open NaN Builders dashboard" },
  ];
  picker.onDidTriggerButton(async (button) => {
    const icon = button.iconPath instanceof vscode.ThemeIcon ? button.iconPath.id : "";
    const action = usageButtonAction(icon);
    if (action === "refresh") {
      picker.busy = true;
      try {
        await refreshAccountUsage({ force: true, manual: true });
      } finally {
        picker.items = buildQuickPickItems(account, usage);
        picker.busy = false;
      }
      return;
    }
    if (action === "clear") {
      if (await usage.clearHistory()) {
        picker.items = buildQuickPickItems(account, usage);
        vscode.window.showInformationMessage(USAGE_HISTORY_CLEARED_MESSAGE);
      } else {
        vscode.window.showErrorMessage(USAGE_HISTORY_CLEAR_FAILED_MESSAGE);
      }
      return;
    }
    if (action === "manage") {
      picker.hide();
      await onManageProvider();
      return;
    }
    if (action === "dashboard") {
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DASHBOARD_URL));
    }
  });
  picker.onDidAccept(async () => {
    const link = usageLinkForLabel(picker.selectedItems[0]?.label);
    if (!link) {
      return;
    }
    picker.hide();
    await vscode.env.openExternal(vscode.Uri.parse(link.url));
  });
  picker.onDidHide(() => picker.dispose());
  picker.show();
}