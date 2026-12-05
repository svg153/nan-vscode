/**
 * Pure decision logic for the Show Usage command (issue #239): how the
 * account-usage picker rows are built from an AccountUsageSnapshot (or its
 * absence), how credits render, which picker button means which action, and
 * the low-credits warning text. No `vscode` imports.
 */
import { accountModelRows, windowCredits, type AccountUsageError, type AccountUsageSnapshot } from "./accountUsage";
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
import type { CommandPickItem } from "./commandPickItem";

export const USAGE_LINK_ICON = "$(link-external)";

/** Label a usage link row carries in the picker. */
export function usageLinkLabel(link: UsageLink): string {
  return `${USAGE_LINK_ICON} ${link.label}`;
}

/** The "Open" section: dashboard/docs links rendered as picker rows. */
export function usageLinkItems(): CommandPickItem[] {
  return usageLinks().map((link) => ({
    label: usageLinkLabel(link),
    description: link.description,
    detail: link.url,
  }));
}

/** The link row selected in the picker, if any. */
export function usageLinkForLabel(label: string | undefined): UsageLink | undefined {
  return usageLinks().find((entry) => usageLinkLabel(entry) === label);
}

export interface UsagePickerSections {
  accountItems: readonly CommandPickItem[];
  quotaItems: readonly CommandPickItem[];
  historyItems: readonly CommandPickItem[];
}

/** Full picker list: account rows, billing posture, local history, links. */
export function buildUsagePickerItems(sections: UsagePickerSections): CommandPickItem[] {
  return [
    ...sections.accountItems,
    { label: "Billing posture (local session)", separator: true },
    ...sections.quotaItems,
    { label: "Recent local daily history", separator: true },
    ...sections.historyItems,
    { label: "Open", separator: true },
    ...usageLinkItems(),
  ];
}

/** Account-usage rows: header, all-time totals, credits, per-model rows, cutoffs. */
export function buildAccountItems(
  snapshot: AccountUsageSnapshot | undefined,
  lastError: AccountUsageError | undefined,
): CommandPickItem[] {
  const errorRow: CommandPickItem[] = lastError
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
  const header: CommandPickItem = {
    label: "$(pulse) Account usage",
    description: `${snapshot.startDate} → ${snapshot.endDate}`,
    detail:
      `Window totals: ${report.totals.totalTokens.toLocaleString()} tokens ` +
      `(${report.totals.promptTokens.toLocaleString()} prompt + ${report.totals.completionTokens.toLocaleString()} completion` +
      `${report.totals.cachedTokens ? `, ${report.totals.cachedTokens.toLocaleString()} cached` : ""})` +
      ` · ${report.totals.apiRequests.toLocaleString()} API requests · fetched ${snapshot.fetchedAt}`,
  };
  const allTime: CommandPickItem = {
    label: "All-time totals",
    description: `${report.allTime.totalTokens.toLocaleString()} tokens`,
    detail: `${report.allTime.apiRequests.toLocaleString()} API requests · cached at ${report.allTime.cachedAt}`,
  };
  const rows = accountModelRows(report).map((row): CommandPickItem => {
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
  const creditRows = buildCreditsItems(report.credits);
  const windowCredit = windowCredits(report);
  const windowRow: CommandPickItem[] =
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
  const cutoff: CommandPickItem = {
    label: "Daily API-request counts start",
    description: API_REQUESTS_CUTOFF_DATE,
    detail: "Earlier days in the window report 0 requests.",
  };
  const creditsCutoff: CommandPickItem = {
    label: "Credits billing starts",
    description: CREDITS_CUTOFF_DATE,
    detail: `Per-model credits are reported from this date; cached input tokens from ${CACHED_TOKENS_CUTOFF_DATE}.`,
  };
  return [header, allTime, ...creditRows, ...windowRow, ...rows, cutoff, creditsCutoff, ...errorRow];
}

/** Plan-credit rows; empty on accounts not billed in credits. */
export function buildCreditsItems(credits: UsageCredits | undefined): CommandPickItem[] {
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
  const items: CommandPickItem[] = [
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

/** Which flow a picker button triggers, keyed by its ThemeIcon id. */
export function usageButtonAction(iconId: string): "refresh" | "clear" | "manage" | "dashboard" | undefined {
  if (iconId === "refresh") {
    return "refresh";
  }
  if (iconId === "trash") {
    return "clear";
  }
  if (iconId === "gear") {
    return "manage";
  }
  if (iconId === "globe") {
    return "dashboard";
  }
  return undefined;
}

export const USAGE_HISTORY_CLEARED_MESSAGE = "NaN Builders local usage history cleared.";
export const USAGE_HISTORY_CLEAR_FAILED_MESSAGE =
  "Could not clear NaN Builders local usage history from VS Code storage.";

/** The command shown on the low-credits warning that opens the usage picker. */
export const SHOW_USAGE_ACTION = "Show Usage";

/** Warning text for a remaining-credits threshold crossing. */
export function formatLowCreditsWarning(remaining: RemainingCredits): string {
  const percent = formatPercent(Math.round(remaining.percent * 10) / 10);
  return (
    `NaN Builders: only ${percent}% of your plan credits remain ` +
    `(${formatCredits(remaining.remaining)} of ${formatCredits(remaining.allowance)}). ` +
    `Agent requests fail once the allowance is used up.`
  );
}
