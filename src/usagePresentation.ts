import { accountModelRows, windowCredits, windowCreditsPartial, type AccountUsageError, type AccountUsageSnapshot } from "./accountUsage";
import { NAN_API_KEYS_URL, NAN_BILLING_URL, NAN_MODELS_DOCS_URL, NAN_TOKEN_PRICING_URL, UNCONFIGURED_STATUS_TEXT } from "./constants";
import type { QuotaSummaryItem } from "./quotaCatalog";
import { sanitizeUpstreamText } from "./text";
import {
  API_REQUESTS_CUTOFF_DATE,
  CACHED_TOKENS_CUTOFF_DATE,
  CREDITS_CUTOFF_DATE,
  type UsageCredits,
} from "./usageApi";
import type { DailyUsage } from "./usageHistory";

export interface TooltipInput {
  readonly snapshot?: AccountUsageSnapshot;
  readonly error?: AccountUsageError;
  /** Profile whose key serves unassigned models; an id only, never a key. */
  readonly activeProfile?: string;
  readonly requests: number;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly lastModel?: string;
  readonly quotaItems: readonly QuotaSummaryItem[];
  readonly history: readonly DailyUsage[];
}

/** Rows shown in the local-history preview. */
export const HISTORY_PREVIEW_ROWS = 20;

/**
 * Heading for the local-history block. The stored window is 30 days, but the
 * preview is capped at HISTORY_PREVIEW_ROWS entries and rows are per date AND
 * model, so 20 rows can cover far less than 30 days. Saying so is the point:
 * the old heading claimed the whole window while silently dropping rows (#613).
 */
export function historyHeading(availableRows: number): string {
  if (availableRows <= HISTORY_PREVIEW_ROWS) {
    return "Local history (last 30 days):";
  }
  return `Local history (last 30 days, newest ${HISTORY_PREVIEW_ROWS} of ${availableRows} entries):`;
}

export function compact(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return "?";
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  }
  if (value >= 1_000) {
    const text = (value / 1_000).toFixed(value >= 10_000 ? 0 : 1);
    // The K branch rounds up at the boundary: 999_999 becomes "1000.0K", which
    // is larger than the "1.0M" it is next to. Promote instead (#613).
    if (text === "1000.0" || text === "1000") {
      return `${(value / 1_000_000).toFixed(1)}M`;
    }
    return `${text}K`;
  }
  return String(value);
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) {
    return "?";
  }
  const clamped = Math.max(0, Math.min(100, value));
  if (clamped === 100) {
    return "100";
  }
  const text = Number.isInteger(clamped) ? clamped.toFixed(0) : clamped.toFixed(1);
  // 99.96 rounds to "100.0", which would show "full" before it is reached (#613).
  return text === "100.0" ? "99.9" : text;
}

/** Credits are billed with one decimal, so keep that precision without trailing zeros. */
export function formatCredits(value: number): string {
  const rounded = Number.isInteger(value) ? String(value) : value.toFixed(1);
  const [whole, fraction] = rounded.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction}` : grouped;
}

const DAY_MS = 86_400_000;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Human-readable credit-pack expiry. NaN sends `pack_expires_at` as YYYY-MM-DD
 * (or a full ISO timestamp); values that do not parse are returned verbatim so
 * no date is fabricated.
 */
export function describePackExpiry(expiresAt: string, now: Date = new Date()): string {
  const date = expiresAt.slice(0, 10);
  const target = Date.parse(`${date}T00:00:00Z`);
  if (!ISO_DATE.test(date) || Number.isNaN(target)) {
    return expiresAt;
  }
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round((target - today) / DAY_MS);
  if (days < 0) {
    return `expired on ${date}`;
  }
  if (days === 0) {
    return `expires today (${date})`;
  }
  if (days === 1) {
    return `expires tomorrow (${date})`;
  }
  return `expires ${date} (in ${days} days)`;
}

export interface UsageLink {
  readonly label: string;
  readonly description: string;
  readonly url: string;
}

/** External actions offered from Show Usage, in display order. */
export function usageLinks(): readonly UsageLink[] {
  return [
    {
      label: "Open API keys",
      description: "NaN Cloud Settings -> API Keys",
      url: NAN_API_KEYS_URL,
    },
    {
      label: "Open model docs",
      description: "Model catalogue, limits and per-1M-token prices",
      url: NAN_MODELS_DOCS_URL,
    },
    {
      label: "Open billing & credit packs",
      description: "Plan allowance, credit packs and invoices",
      url: NAN_BILLING_URL,
    },
    {
      label: "Open credits per 1M tokens",
      description: "What each model costs from the shared credits pool",
      url: NAN_TOKEN_PRICING_URL,
    },
  ];
}

/**
 * Plan credits for the current billing period. The field is additive and only
 * present on credit-billed accounts, so it yields no lines when absent.
 */
function creditsLines(credits: UsageCredits | undefined): string[] {
  if (!credits) {
    return [];
  }
  const lines: string[] = [];
  if (credits.frozen) {
    lines.push(
      "- $(warning) Plan credits are frozen: credit-billed requests are refused until the subscription is active again.\n",
    );
  }
  const parts: string[] = [];
  if (credits.allowance !== undefined) {
    parts.push(`allowance ${formatCredits(credits.allowance)}`);
  }
  if (credits.used !== undefined) {
    parts.push(`used ${formatCredits(credits.used)}`);
  }
  if (credits.remaining !== undefined) {
    parts.push(`remaining **${formatCredits(credits.remaining)}**`);
  }
  const range =
    credits.periodStart && credits.periodEnd
      ? `${escapeMarkdown(credits.periodStart)} → ${escapeMarkdown(credits.periodEnd)}`
      : credits.periodEnd
        ? `renews ${escapeMarkdown(credits.periodEnd)}`
        : undefined;
  if (range) {
    parts.push(range);
  }
  if (parts.length) {
    lines.push(`- Plan credits: ${parts.join(" · ")}\n`);
  }
  if (credits.packCredits) {
    const expires = credits.packExpiresAt ? ` · ${escapeMarkdown(describePackExpiry(credits.packExpiresAt))}` : "";
    lines.push(`- Credit pack: ${formatCredits(credits.packCredits)} credits${expires}\n`);
  }
  return lines;
}

export function escapeMarkdown(text: string): string {
  return sanitizeUpstreamText(text, Number.MAX_SAFE_INTEGER).replace(/([\\`*_[\]()])/g, "\\$1");
}

/**
 * Status-bar label: the share of plan credits used this period when a snapshot
 * exists, otherwise the compact local session total, otherwise the documented
 * initial state. A frozen credit pool always wins: requests are being refused,
 * so the percentage is no longer the actionable information.
 *
 * `profileName` is appended only when the caller decided it is worth showing
 * (more than one profile configured), so the single-profile and shared-key
 * cases keep the shortest label.
 *
 * `configured` is false only when no API key is stored; the bar then says so
 * instead of drawing a bare `NaN` that looks like a bug (#548).
 */
export function statusBarText(
  headlinePercent: number | undefined,
  localTotal: number,
  frozen = false,
  lowCredits = false,
  profileName?: string,
  configured = true,
): string {
  const profile = profileName?.trim();
  const suffix = profile ? ` \u00b7 ${profile}` : "";
  if (!configured) {
    return `${UNCONFIGURED_STATUS_TEXT}${suffix}`;
  }
  if (headlinePercent !== undefined && frozen) {
    return `$(warning) NaN frozen${suffix}`;
  }
  if (headlinePercent !== undefined) {
    return `${lowCredits ? "$(warning)" : "$(graph)"} NaN ${formatPercent(headlinePercent)}%${suffix}`;
  }
  // Distinct icon from the model bar, which owns $(sparkle) (#552).
  return localTotal > 0 ? `$(graph) NaN ${compact(localTotal)}${suffix}` : `$(graph) NaN${suffix}`;
}

/** Plan credits still available, with the exact (unrounded) share of the allowance. */
export interface RemainingCredits {
  readonly remaining: number;
  readonly allowance: number;
  readonly percent: number;
}

/**
 * Remaining plan credits, or undefined when the account reports no remaining
 * amount or the allowance is unknown/invalid. Both cases mean "do not warn":
 * a missing value is unavailable data, not zero credits.
 */
export function remainingCredits(credits: UsageCredits | undefined): RemainingCredits | undefined {
  const remaining = credits?.remaining;
  const allowance = credits?.allowance;
  if (remaining === undefined || !Number.isFinite(remaining)) {
    return undefined;
  }
  if (allowance === undefined || !Number.isFinite(allowance) || allowance <= 0) {
    return undefined;
  }
  return { remaining, allowance, percent: (remaining / allowance) * 100 };
}

/** True while remaining plan credits are at or below an enabled threshold (0 disables). */
export function lowCreditsActive(credits: UsageCredits | undefined, thresholdPercent: number): boolean {
  if (!Number.isFinite(thresholdPercent) || thresholdPercent <= 0) {
    return false;
  }
  const level = remainingCredits(credits);
  return level !== undefined && level.percent <= thresholdPercent;
}

export interface LowCreditDecision {
  /** True only on the refresh that crosses into the low-credit band. */
  readonly warn: boolean;
  /** True whenever remaining credits are at or below an enabled threshold. */
  readonly low: boolean;
  readonly remaining?: RemainingCredits;
}

/**
 * Warns at most once per threshold crossing. A successful refresh below the
 * threshold sets `warn` once; later refreshes at the same level stay quiet, and
 * recovering above the threshold re-arms the warning for the next drop.
 * Unavailable credit data neither warns nor re-arms.
 */
export class LowCreditWatcher {
  private belowThreshold = false;

  update(credits: UsageCredits | undefined, thresholdPercent: number): LowCreditDecision {
    if (!Number.isFinite(thresholdPercent) || thresholdPercent <= 0) {
      return { warn: false, low: false, remaining: remainingCredits(credits) };
    }
    const level = remainingCredits(credits);
    if (!level) {
      return { warn: false, low: false };
    }
    const low = level.percent <= thresholdPercent;
    const crossing = low && !this.belowThreshold;
    this.belowThreshold = low;
    return { warn: crossing, low, remaining: level };
  }
}

export function buildTooltipMarkdown(input: TooltipInput): string {
  const lines: string[] = [];
  const { snapshot, error } = input;

  // The active profile is the first thing the tooltip answers, because it
  // names which account's credits the rest of the report describes.
  if (input.activeProfile) {
    lines.push(`$(account) **Active profile**: ${escapeMarkdown(input.activeProfile)}\n\n---\n\n`);
  }

  if (snapshot) {
    const report = snapshot.report;
    lines.push(`$(pulse) **Account usage** — ${snapshot.startDate} → ${snapshot.endDate}\n\n`);
    lines.push(
      `- Window totals: **${report.totals.totalTokens.toLocaleString()} tokens** ` +
        `(${report.totals.promptTokens.toLocaleString()} prompt + ${report.totals.completionTokens.toLocaleString()} completion)` +
        `${report.totals.cachedTokens ? `, ${report.totals.cachedTokens.toLocaleString()} of the prompt cached` : ""}` +
        ` · ${report.totals.apiRequests.toLocaleString()} API requests\n`,
    );
    lines.push(
      `- All-time: ${report.allTime.totalTokens.toLocaleString()} tokens · ` +
        `${report.allTime.apiRequests.toLocaleString()} API requests (cached at ${escapeMarkdown(report.allTime.cachedAt)})\n`,
    );
    lines.push(...creditsLines(report.credits));
    const windowCredit = windowCredits(report);
    if (windowCredit !== undefined) {
      const partial = windowCreditsPartial(report)
        ? " (partial: some model rows report no credit data)"
        : "";
      lines.push(
        `- Window credits: **${formatCredits(windowCredit)}**${partial} — approximate calendar-month sum of the per-model ` +
          `rows; the billing-period used total can differ by tenths.\n`,
      );
    }
    for (const row of accountModelRows(report)) {
      const credits = row.credits !== undefined ? ` · ${formatCredits(row.credits)} credits` : "";
      const suffix =
        row.percent !== undefined
          ? `${credits} · **${formatPercent(row.percent)}%** of plan credits`
          : row.note
            ? `${credits} · ${escapeMarkdown(row.note)}`
            : credits;
      const cached = row.cachedTokens ? ` · ${row.cachedTokens.toLocaleString()} cached` : "";
      lines.push(`- ${escapeMarkdown(row.model)}: ${row.totalTokens.toLocaleString()} tokens${cached}${suffix}\n`);
    }
    lines.push(`- Daily API-request counts are reported from ${API_REQUESTS_CUTOFF_DATE} onward; earlier days count 0.\n`);
    lines.push(`- Credits are billed and reported from ${CREDITS_CUTOFF_DATE} onward; earlier days bill 0.\n`);
    lines.push(`- Cached input tokens are reported from ${CACHED_TOKENS_CUTOFF_DATE} onward.\n`);
    lines.push(`- Last refresh: ${snapshot.fetchedAt}\n`);
    if (error) {
      lines.push(
        `- $(warning) Last refresh failed: ${escapeMarkdown(error.message)}` +
          `${error.retryAfterSeconds !== undefined ? ` (retry after ${error.retryAfterSeconds}s)` : ""}\n`,
      );
    }
    lines.push("\n---\n\n");
  } else if (error) {
    lines.push(
      `$(warning) **Account usage unavailable**: ${escapeMarkdown(error.message)}` +
        `${error.retryAfterSeconds !== undefined ? ` (retry after ${error.retryAfterSeconds}s)` : ""}\n\n---\n\n`,
    );
  } else {
    lines.push("$(pulse) **Account usage**: not loaded yet.\n\n---\n\n");
  }

  lines.push("**Local session usage** (observed by this VS Code extension only)\n\n");
  const localTotal = input.promptTokens + input.completionTokens;
  lines.push(
    `- Requests: ${input.requests} · prompt ${input.promptTokens.toLocaleString()} + ` +
      `completion ${input.completionTokens.toLocaleString()} = ${localTotal.toLocaleString()} tokens\n`,
  );
  if (input.lastModel) {
    lines.push(`- Last model: ${escapeMarkdown(input.lastModel)}\n`);
  }
  for (const item of input.quotaItems) {
    lines.push(`- ${escapeMarkdown(item.label)}: ${escapeMarkdown(item.description)}\n`);
  }
  lines.push(`\n${historyHeading(input.history.length)}\n\n`);
  for (const row of input.history.slice(0, HISTORY_PREVIEW_ROWS)) {
    lines.push(
      `- ${row.date} · ${escapeMarkdown(row.modelId)} · ${row.requests} request(s) · ` +
        `prompt ${row.promptTokens.toLocaleString()} + completion ${row.completionTokens.toLocaleString()}\n`,
    );
  }
  if (input.history.length === 0) {
    lines.push("No local usage history yet.\n");
  }
  return lines.join("");
}
