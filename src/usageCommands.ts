import * as vscode from "vscode";
import { NAN_DASHBOARD_URL } from "./constants";
import { accountModelRows, windowCredits, type AccountUsageService } from "./accountUsage";
import { compactTokens } from "./quotaCatalog";
import { API_REQUESTS_CUTOFF_DATE, CACHED_TOKENS_CUTOFF_DATE, CREDITS_CUTOFF_DATE, type UsageCredits } from "./usageApi";
import {
  describePackExpiry,
  formatCredits,
  formatPercent,
  usageLinks,
  type RemainingCredits,
  type UsageLink,
} from "./usagePresentation";
import type { UsageTracker } from "./usageTracker";

const USAGE_LINK_ICON = "$(link-external)";

function usageLinkLabel(link: UsageLink): string {
  return `${USAGE_LINK_ICON} ${link.label}`;
}

function usageLinkItems(): vscode.QuickPickItem[] {
  return usageLinks().map((link) => ({
    label: usageLinkLabel(link),
    description: link.description,
    detail: link.url,
  }));
}

function buildQuickPickItems(
  account: AccountUsageService,
  usage: UsageTracker,
): vscode.QuickPickItem[] {
  return [
    ...accountItems(account),
    { kind: vscode.QuickPickItemKind.Separator, label: "Billing posture (local session)" },
    ...usage.quotaItems(),
    { kind: vscode.QuickPickItemKind.Separator, label: "Recent local daily history" },
    ...usage.historyItems(),
    { kind: vscode.QuickPickItemKind.Separator, label: "Open" },
    ...usageLinkItems(),
  ];
}

function accountItems(account: AccountUsageService): vscode.QuickPickItem[] {
  const snapshot = account.snapshot;
  const lastError = account.lastError;
  const errorRow: vscode.QuickPickItem[] = lastError
    ? [
        {
          label: "$(warning) Last refresh failed",
          detail: lastError.retryAfterSeconds !== undefined
            ? `${lastError.message} (retry after ${lastError.retryAfterSeconds}s)`
            : lastError.message,
        },
      ]
    : [];
  if (!snapshot) {
    return [
      {
        label: lastError ? "$(warning) Account usage unavailable" : "$(pulse) Account usage",
        detail: lastError
          ? lastError.message
          : "Not loaded yet. Configure an API key (gear button) or press refresh.",
      },
      ...errorRow.slice(1),
    ];
  }
  const report = snapshot.report;
  const header: vscode.QuickPickItem = {
    label: "$(pulse) Account usage",
    description: `${snapshot.startDate} → ${snapshot.endDate}`,
    detail:
      `Window totals: ${report.totals.totalTokens.toLocaleString()} tokens ` +
      `(${report.totals.promptTokens.toLocaleString()} prompt + ${report.totals.completionTokens.toLocaleString()} completion` +
      `${report.totals.cachedTokens ? `, ${report.totals.cachedTokens.toLocaleString()} cached` : ""})` +
      ` · ${report.totals.apiRequests.toLocaleString()} API requests · fetched ${snapshot.fetchedAt}`,
  };
  const allTime: vscode.QuickPickItem = {
    label: "All-time totals",
    description: `${report.allTime.totalTokens.toLocaleString()} tokens`,
    detail: `${report.allTime.apiRequests.toLocaleString()} API requests · cached at ${report.allTime.cachedAt}`,
  };
  const rows = accountModelRows(report).map((row): vscode.QuickPickItem => {
    const usage = `${compactTokens(row.totalTokens)} tokens`;
    const credits = row.credits !== undefined ? ` · ${formatCredits(row.credits)} credits` : "";
    const percent = row.percent !== undefined ? ` · ${formatPercent(row.percent)}% of plan credits` : "";
    const note = row.note ? ` · ${row.note}` : "";
    return {
      label: `  ${row.model}`,
      description: `${usage}${credits}${percent}${note}`,
      detail:
        `${row.promptTokens.toLocaleString()} prompt + ${row.completionTokens.toLocaleString()} completion` +
        `${row.cachedTokens ? ` (${row.cachedTokens.toLocaleString()} cached)` : ""}` +
        ` · ${row.apiRequests.toLocaleString()} API requests this window`,
    };
  });
  const creditRows = creditsItems(report.credits);
  const windowCredit = windowCredits(report);
  const windowRow: vscode.QuickPickItem[] =
    windowCredit === undefined
      ? []
      : [
          {
            label: "$(credit-card) Window credits (calendar month)",
            description: `${formatCredits(windowCredit)} credits`,
            detail:
              `Approximate sum of the per-model rows in ${snapshot.startDate} to ${snapshot.endDate}; ` +
              `the billing-period used total can differ by tenths.`,
          },
        ];
  const cutoff: vscode.QuickPickItem = {
    label: "Daily API-request counts start",
    description: API_REQUESTS_CUTOFF_DATE,
    detail: "Earlier days in the window report 0 requests.",
  };
  const creditsCutoff: vscode.QuickPickItem = {
    label: "Credits billing starts",
    description: CREDITS_CUTOFF_DATE,
    detail: `Per-model credits are reported from this date; cached input tokens from ${CACHED_TOKENS_CUTOFF_DATE}.`,
  };
  return [header, allTime, ...creditRows, ...windowRow, ...rows, cutoff, creditsCutoff, ...errorRow];
}

/** Plan-credit rows for the account QuickPick; empty on accounts not billed in credits. */
function creditsItems(credits: UsageCredits | undefined): vscode.QuickPickItem[] {
  if (!credits || (credits.allowance === undefined && credits.used === undefined)) {
    return [];
  }
  const summary = [
    credits.allowance === undefined ? undefined : `${formatCredits(credits.allowance)} allowance`,
    credits.packCredits ? `${formatCredits(credits.packCredits)} pack` : undefined,
  ].filter((part): part is string => part !== undefined);
  const detail = [
    credits.used === undefined ? undefined : `${formatCredits(credits.used)} used`,
    credits.remaining === undefined ? undefined : `${formatCredits(credits.remaining)} remaining`,
    credits.periodStart && credits.periodEnd
      ? `${credits.periodStart} → ${credits.periodEnd}`
      : credits.periodEnd
        ? `renews ${credits.periodEnd}`
        : undefined,
  ].filter((part): part is string => part !== undefined);
  const items: vscode.QuickPickItem[] = [
    {
      label: credits.frozen ? "$(warning) Plan credits (frozen)" : "$(credit-card) Plan credits",
      description: summary.join(" + "),
      detail: credits.frozen
        ? `${detail.join(" · ")} · credit-billed requests are refused until the subscription is active again`
        : detail.join(" · "),
    },
  ];
  if (credits.packCredits && credits.packExpiresAt) {
    items.push({
      label: "Credit pack expiry",
      description: describePackExpiry(credits.packExpiresAt),
      detail: "Pack credits are consumed after the plan allowance runs out.",
    });
  }
  return items;
}

export const SHOW_USAGE_ACTION = "Show Usage";

/** One warning per threshold crossing; "Show Usage" opens the account-usage QuickPick. */
export async function warnLowCredits(remaining: RemainingCredits): Promise<void> {
  const percent = formatPercent(Math.round(remaining.percent * 10) / 10);
  const choice = await vscode.window.showWarningMessage(
    `NaN Builders: only ${percent}% of your plan credits remain ` +
      `(${formatCredits(remaining.remaining)} of ${formatCredits(remaining.allowance)}). ` +
      `Agent requests fail once the allowance is used up.`,
    SHOW_USAGE_ACTION,
  );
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
    if (icon === "refresh") {
      picker.busy = true;
      try {
        await refreshAccountUsage({ force: true, manual: true });
      } finally {
        picker.items = buildQuickPickItems(account, usage);
        picker.busy = false;
      }
      return;
    }
    if (icon === "trash") {
      if (await usage.clearHistory()) {
        picker.items = buildQuickPickItems(account, usage);
        vscode.window.showInformationMessage("NaN Builders local usage history cleared.");
      } else {
        vscode.window.showErrorMessage("Could not clear NaN Builders local usage history from VS Code storage.");
      }
      return;
    }
    if (icon === "gear") {
      picker.hide();
      await onManageProvider();
      return;
    }
    if (icon === "globe") {
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DASHBOARD_URL));
    }
  });
  picker.onDidAccept(async () => {
    const selected = picker.selectedItems[0]?.label;
    const link = usageLinks().find((entry) => usageLinkLabel(entry) === selected);
    if (!link) {
      return;
    }
    picker.hide();
    await vscode.env.openExternal(vscode.Uri.parse(link.url));
  });
  picker.onDidHide(() => picker.dispose());
  picker.show();
}