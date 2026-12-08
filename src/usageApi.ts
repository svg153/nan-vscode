// Client for NaN's documented account-wide usage endpoint: GET /v1/usage.
// Contract: helmcode/nan OpenAPI (operation getUsage).
// - Window may span at most 90 inclusive days; a wider window is rejected with 400
//   (never clamped server-side, so this client clamps before sending).
// - limit is 1..500 (server clamps out-of-range, non-numeric falls back to 100).
// - totals and totals.by_model cover the full requested window even when the page
//   is partial; rows are paged via next_cursor.
// - Rate limit: 30 requests per minute per member; a 429 carries Retry-After.

import { sanitizeUpstreamText } from "./text";
import { parseRetryAfter } from "./providerErrors";
import type { HttpEndpointAuthorizer } from "./httpEndpointGuard";
import {
  MAX_ERROR_RESPONSE_BYTES,
  MAX_JSON_RESPONSE_BYTES,
  ResponseTooLargeError,
  readBoundedJson,
} from "./responseBody";
import { errorMessage, isAbortError } from "./errors";

export const MAX_USAGE_WINDOW_DAYS = 90;
export const USAGE_LIMIT_MIN = 1;
export const USAGE_LIMIT_MAX = 500;
export const USAGE_LIMIT_DEFAULT = 100;
export const RATE_LIMIT_REQUESTS_PER_MINUTE = 30;
/** Daily api_requests counts are only available from this date onward (older days report 0). */
export const API_REQUESTS_CUTOFF_DATE = "2026-09-02";
/** Credits are only billed and reported from this date onward (older rows report 0). */
export const CREDITS_CUTOFF_DATE = "2026-11-10";
/** Per-model cached input tokens are only reported from this date onward. */
export const CACHED_TOKENS_CUTOFF_DATE = "2026-11-11";

export type UsageApiErrorKind =
  | "unauthorized"
  | "bad_request"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "timeout"
  | "response_too_large"
  | "server"
  | "malformed"
  | "network";

export class UsageApiError extends Error {
  readonly kind: UsageApiErrorKind;
  readonly retryAfterSeconds?: number;
  readonly status?: number;

  constructor(
    kind: UsageApiErrorKind,
    message: string,
    options: { retryAfterSeconds?: number; status?: number; cause?: unknown } = {},
  ) {
    super(message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = "UsageApiError";
    this.kind = kind;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.status = options.status;
  }
}

export interface UsageRow {
  readonly date: string;
  readonly model: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly apiRequests: number;
  /** Credits billed that day on that model, reported from CREDITS_CUTOFF_DATE onward. */
  readonly credits?: number;
  /** Input tokens served from the prompt cache, reported from CACHED_TOKENS_CUTOFF_DATE onward. */
  readonly cachedTokens?: number;
}

export interface UsageModelTotals {
  readonly model: string;
  readonly promptTokens: number;
  /** Cached input tokens in the window; part of promptTokens, not an extra bucket. */
  readonly cachedTokens?: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly apiRequests: number;
  /** Credits billed on this model in the window. */
  readonly credits?: number;
}

export interface UsageTotals {
  readonly promptTokens: number;
  /** Cached input tokens in the window; part of promptTokens, not an extra bucket. */
  readonly cachedTokens?: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly apiRequests: number;
  readonly credits?: number;
  readonly byModel: readonly UsageModelTotals[];
}

/** Plan credits for the current billing period; absent when the account is not billed in credits. */
export interface UsageCredits {
  readonly periodStart?: string;
  readonly periodEnd?: string;
  readonly allowance?: number;
  readonly used?: number;
  readonly remaining?: number;
  readonly packCredits?: number;
  readonly packExpiresAt?: string;
  /** True while the subscription is inactive: credit-billed requests are refused until it is restored. */
  readonly frozen?: boolean;
}

export interface UsageAllTime {
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly totalTokens: number;
  readonly apiRequests: number;
  readonly cachedAt: string;
}

export interface UsageReport {
  readonly object: "usage.report";
  /** Effective window actually served by the API, after any server-side clamping. */
  readonly startDate: string;
  readonly endDate: string;
  readonly rows: readonly UsageRow[];
  /** Full-window totals, independent of pagination. */
  readonly totals: UsageTotals;
  /** Plan credits for the current billing period, whatever window was requested. */
  readonly credits?: UsageCredits;
  readonly allTime: UsageAllTime;
  readonly hasMore: boolean;
  readonly nextCursor?: string;
}

export interface UsagePageOptions {
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly startDate?: string;
  readonly endDate?: string;
  readonly cursor?: string;
  readonly limit?: number;
  readonly userAgent?: string;
  readonly signal?: AbortSignal;
  readonly fetchImpl?: typeof fetch;
  readonly endpointAuthorizer?: HttpEndpointAuthorizer;
}

export interface UsageReportOptions extends UsagePageOptions {
  /** Safety cap on followed pages (each page is one rate-limited request). */
  readonly maxPages?: number;
  /**
   * Called before every page request, so a caller's per-request budget is spent
   * once per HTTP call rather than once per refresh (#609).
   */
  readonly beforePage?: () => void;
}

/** Clamp a requested window client-side: never past today, never wider than 90 inclusive days. */
export function clampUsageWindow(
  startDate: string,
  endDate: string,
  today: string,
): { startDate: string; endDate: string } {
  const end = endDate < today ? endDate : today;
  const start = startDate < end ? startDate : end;
  const days = inclusiveDays(start, end);
  if (days <= MAX_USAGE_WINDOW_DAYS) {
    return { startDate: start, endDate: end };
  }
  // Keep the most recent MAX_USAGE_WINDOW_DAYS inclusive days (end is already ≤ today).
  const clampedStart = shiftUtcDate(end, -(MAX_USAGE_WINDOW_DAYS - 1));
  return { startDate: clampedStart > start ? clampedStart : start, endDate: end };
}

/** Clamp limit into 1..500; anything non-numeric or missing falls back to the 100 default. */
export function clampUsageLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return USAGE_LIMIT_DEFAULT;
  }
  const rounded = Math.trunc(value);
  if (rounded < USAGE_LIMIT_MIN) return USAGE_LIMIT_MIN;
  if (rounded > USAGE_LIMIT_MAX) return USAGE_LIMIT_MAX;
  return rounded;
}

/** Fetch one page of GET /v1/usage. Throws UsageApiError for every non-2xx or malformed body. */
export async function fetchUsagePage(options: UsagePageOptions): Promise<UsageReport> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const baseUrl = options.baseUrl;
  const url = buildUsageUrl(options, baseUrl);
  const authScheme = "Bearer";
  let response: Response;
  try {
    await options.endpointAuthorizer?.authorize(baseUrl, options.signal);
    response = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `${authScheme} ${options.apiKey}`,
        Accept: "application/json",
        ...(options.userAgent ? { "User-Agent": options.userAgent } : {}),
      },
      signal: options.signal,
    });
  } catch (error) {
    if (isAbortError(error)) {
      throw error;
    }
    throw new UsageApiError("network", `Could not reach the NaN usage endpoint: ${errorMessage(error)}`, {
      cause: error,
    });
  }

  if (!response.ok) {
    throw await httpError(response);
  }

  let payload: unknown;
  try {
    payload = await readBoundedJson(response, MAX_JSON_RESPONSE_BYTES);
  } catch (error) {
    if (error instanceof ResponseTooLargeError) {
      throw new UsageApiError("response_too_large", "NaN Builders returned a usage response that is too large.", {
        status: response.status,
        cause: error,
      });
    }
    throw new UsageApiError("malformed", "NaN Builders returned a usage response that is not valid JSON.", {
      status: response.status,
      cause: error,
    });
  }
  return parseUsageReport(payload);
}

/**
 * Fetch the full requested window, following next_cursor until exhausted.
 * Totals/all_time come from the first page because they already cover the whole window;
 * only rows are merged across pages.
 */
export async function fetchUsageReport(options: UsageReportOptions): Promise<UsageReport> {
  const maxPages = Math.max(1, options.maxPages ?? 3);
  let cursor = options.cursor;
  // Cursors already followed. A server that echoes the cursor it just served
  // would otherwise be asked for that page again, doubling the rows it holds
  // (#609). Rows themselves are concatenated as before: (date, model) is not a
  // guaranteed unique key, so dropping a repeated row could under-report usage.
  const seenCursors = new Set<string>();

  options.beforePage?.();
  const first = await fetchUsagePage({ ...options, cursor });
  let merged = first;
  if (!first.hasMore || !first.nextCursor) {
    return { ...merged, hasMore: false, nextCursor: undefined };
  }
  cursor = first.nextCursor;

  for (let page = 1; page < maxPages; page += 1) {
    if (seenCursors.has(cursor)) {
      // The server repeated a cursor it already served, so asking again cannot
      // make progress. Stop instead of fetching the same page until the cap.
      return { ...merged, hasMore: false, nextCursor: undefined };
    }
    seenCursors.add(cursor);
    options.beforePage?.();
      // oxlint-disable-next-line eslint/no-await-in-loop
      const current = await fetchUsagePage({ ...options, cursor });
    merged = {
      ...merged,
      rows: [...merged.rows, ...current.rows],
      hasMore: current.hasMore,
      nextCursor: current.nextCursor,
    };
    if (!current.hasMore || !current.nextCursor) {
      return { ...merged, hasMore: false, nextCursor: undefined };
    }
    cursor = current.nextCursor;
  }

  // Safety cap reached with rows still available: report hasMore so the caller knows.
  return { ...merged, hasMore: true, nextCursor: cursor };
}

/** Validate and normalize an untrusted GET /v1/usage payload. Throws UsageApiError("malformed"). */
export function parseUsageReport(payload: unknown): UsageReport {
  const root = asObject(payload, "usage response");
  if (root.object !== "usage.report") {
    throw malformed('usage response "object" is not "usage.report"');
  }
  const startDate = asDate(root.start_date, "start_date");
  const endDate = asDate(root.end_date, "end_date");
  if (!Array.isArray(root.data)) {
    throw malformed('usage response "data" is not an array');
  }
  // One malformed row must not blank the whole panel: skip it and keep the
  // rest, the same way corrupted persisted history is handled (#617). A
  // response whose `data` is not an array is still rejected above, because that
  // is a shape error rather than one bad entry.
  const rows: UsageRow[] = [];
  for (const [index, value] of root.data.entries()) {
    try {
      rows.push(parseRow(value, index));
    } catch {
      // Dropped row: the totals are full-window and unaffected.
    }
  }
  const totals = parseTotals(root.totals, "totals");
  const allTime = parseAllTime(root.all_time);
  const hasMore = root.has_more;
  if (typeof hasMore !== "boolean") {
    throw malformed('usage response "has_more" is not a boolean');
  }
  const nextCursor = root.next_cursor;
  if (nextCursor !== null && typeof nextCursor !== "string") {
    throw malformed('usage response "next_cursor" is not a string or null');
  }
  if (hasMore && (typeof nextCursor !== "string" || !nextCursor.trim())) {
    throw malformed('usage response "next_cursor" is required when "has_more" is true');
  }
  return {
    object: "usage.report",
    startDate,
    endDate,
    rows,
    totals,
    credits: parseCredits(root.credits),
    allTime,
    hasMore,
    nextCursor: nextCursor === null ? undefined : nextCursor,
  };
}

/**
 * Client-side guard for the documented 30 requests/minute/member budget.
 * Consumes one slot per request; throws rate_limited before the network call when exhausted.
 */
export class UsageRateLimiter {
  private readonly hits: number[] = [];

  constructor(
    private readonly limit = RATE_LIMIT_REQUESTS_PER_MINUTE,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
  ) {}

  consume(): void {
    const current = this.now();
    this.prune(current);
    if (this.hits.length >= this.limit) {
      const oldest = this.hits[0];
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - current) / 1_000));
      throw new UsageApiError(
        "rate_limited",
        `NaN Builders allows ${this.limit} usage queries per minute. Retry in ${retryAfterSeconds}s.`,
        { retryAfterSeconds },
      );
    }
    this.hits.push(current);
  }

  private prune(current: number): void {
    while (this.hits.length > 0 && this.hits[0] <= current - this.windowMs) {
      this.hits.shift();
    }
  }
}

function buildUsageUrl(options: UsagePageOptions, baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const params = new URLSearchParams();
  if (options.startDate) params.set("start_date", options.startDate);
  if (options.endDate) params.set("end_date", options.endDate);
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.limit !== undefined) params.set("limit", String(clampUsageLimit(options.limit)));
  const query = params.toString();
  return query ? `${base}/usage?${query}` : `${base}/usage`;
}

async function httpError(response: Response): Promise<UsageApiError> {
  const status = response.status;
  const statusText = sanitizeErrorText(response.statusText);
  const retryAfterSeconds = parseRetryAfter(response.headers.get("Retry-After"));
  const message = await serverMessage(response);
  if (status === 401 || status === 403) {
    return new UsageApiError(
      "unauthorized",
      "NaN Builders rejected the API key for the usage endpoint. Update it with 'NaN Builders: Manage Provider'.",
      { status },
    );
  }
  if (status === 429) {
    const wait = retryAfterSeconds !== undefined ? ` Retry in ${retryAfterSeconds}s.` : "";
    return new UsageApiError(
      "rate_limited",
      `NaN Builders rate limited usage queries (30 requests per minute).${wait}`,
      { status, retryAfterSeconds },
    );
  }
  if (status === 400) {
    return new UsageApiError("bad_request", message || "NaN Builders rejected the usage query parameters.", {
      status,
    });
  }
  if (status === 404) {
    return new UsageApiError(
      "not_found",
      message || "This member has no usage identity to report against yet.",
      { status },
    );
  }
  if (status === 409) {
    return new UsageApiError("conflict", message || "This API key alias cannot query usage.", { status });
  }
  if (status >= 500) {
    return new UsageApiError("server", `NaN Builders usage endpoint failed: HTTP ${status} ${statusText}`, {
      status,
    });
  }
  return new UsageApiError("network", `Unexpected NaN Builders usage response: HTTP ${status} ${statusText}`, {
    status,
  });
}

async function serverMessage(response: Response): Promise<string> {
  try {
    const payload = (await readBoundedJson(response, MAX_ERROR_RESPONSE_BYTES)) as {
      error?: { message?: unknown };
    };
    const message = payload?.error?.message;
    return typeof message === "string" && message.trim() ? sanitizeErrorText(message) : "";
  } catch {
    return "";
  }
}

function sanitizeErrorText(text: string): string {
  return sanitizeUpstreamText(text, 200);
}

export { parseRetryAfter };

function parseRow(value: unknown, index: number): UsageRow {
  const row = asObject(value, `usage row ${index}`);
  return {
    date: asDate(row.date, `data[${index}].date`),
    model: asString(row.model, `data[${index}].model`),
    promptTokens: asCount(row.prompt_tokens, `data[${index}].prompt_tokens`),
    completionTokens: asCount(row.completion_tokens, `data[${index}].completion_tokens`),
    totalTokens: asCount(row.total_tokens, `data[${index}].total_tokens`),
    apiRequests: asCount(row.api_requests, `data[${index}].api_requests`),
    credits: asOptionalAmount(row.credits, `data[${index}].credits`),
    cachedTokens: asOptionalCount(row.cached_tokens, `data[${index}].cached_tokens`),
  };
}

function parseCredits(value: unknown): UsageCredits | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  const credits = asObject(value, "credits");
  return {
    periodStart: asOptionalString(credits.period_start, "credits.period_start"),
    periodEnd: asOptionalString(credits.period_end, "credits.period_end"),
    allowance: asOptionalAmount(credits.allowance, "credits.allowance"),
    used: asOptionalAmount(credits.used, "credits.used"),
    remaining: asOptionalAmount(credits.remaining, "credits.remaining"),
    packCredits: asOptionalAmount(credits.pack_credits, "credits.pack_credits"),
    packExpiresAt: asOptionalString(credits.pack_expires_at, "credits.pack_expires_at"),
    frozen: asOptionalBoolean(credits.frozen, "credits.frozen"),
  };
}

function parseTotals(value: unknown, field: string): UsageTotals {
  const totals = asObject(value, field);
  const byModelRaw = totals.by_model;
  if (!Array.isArray(byModelRaw)) {
    throw malformed(`usage response "${field}.by_model" is not an array`);
  }
  return {
    promptTokens: asCount(totals.prompt_tokens, `${field}.prompt_tokens`),
    cachedTokens: asOptionalCount(totals.cached_tokens, `${field}.cached_tokens`),
    completionTokens: asCount(totals.completion_tokens, `${field}.completion_tokens`),
    totalTokens: asCount(totals.total_tokens, `${field}.total_tokens`),
    apiRequests: asCount(totals.api_requests, `${field}.api_requests`),
    credits: asOptionalAmount(totals.credits, `${field}.credits`),
    byModel: byModelRaw.map((entry, index) => {
      const model = asObject(entry, `${field}.by_model[${index}]`);
      return {
        model: asString(model.model, `${field}.by_model[${index}].model`),
        promptTokens: asCount(model.prompt_tokens, `${field}.by_model[${index}].prompt_tokens`),
        cachedTokens: asOptionalCount(model.cached_tokens, `${field}.by_model[${index}].cached_tokens`),
        completionTokens: asCount(model.completion_tokens, `${field}.by_model[${index}].completion_tokens`),
        totalTokens: asCount(model.total_tokens, `${field}.by_model[${index}].total_tokens`),
        apiRequests: asCount(model.api_requests, `${field}.by_model[${index}].api_requests`),
        credits: asOptionalAmount(model.credits, `${field}.by_model[${index}].credits`),
      };
    }),
  };
}

function parseAllTime(value: unknown): UsageAllTime {
  const allTime = asObject(value, "all_time");
  return {
    promptTokens: asCount(allTime.prompt_tokens, "all_time.prompt_tokens"),
    completionTokens: asCount(allTime.completion_tokens, "all_time.completion_tokens"),
    totalTokens: asCount(allTime.total_tokens, "all_time.total_tokens"),
    apiRequests: asCount(allTime.api_requests, "all_time.api_requests"),
    cachedAt: asString(allTime.cached_at, "all_time.cached_at"),
  };
}

function asObject(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw malformed(`${what} is not an object`);
  }
  return value as Record<string, unknown>;
}

function asString(value: unknown, field: string): string {
  if (typeof value !== "string" || !value) {
    throw malformed(`${field} is not a string`);
  }
  return value;
}

function asDate(value: unknown, field: string): string {
  const text = asString(value, field);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || !Number.isFinite(Date.parse(`${text}T00:00:00Z`))) {
    throw malformed(`${field} is not a YYYY-MM-DD date`);
  }
  return text;
}

function asCount(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw malformed(`${field} is not a non-negative integer`);
  }
  return value;
}

/** Field added after the original contract: absent on older responses, so it is optional. */
function asOptionalAmount(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    throw malformed(`${field} is not a non-negative number`);
  }
  return value;
}

/** Optional token count; must still be a non-negative integer when present. */
function asOptionalCount(value: unknown, field: string): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return asCount(value, field);
}

function asOptionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  return asString(value, field);
}

/** Field added after the original contract: absent on older responses, so it is optional. */
function asOptionalBoolean(value: unknown, field: string): boolean | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "boolean") {
    throw malformed(`${field} is not a boolean`);
  }
  return value;
}

function malformed(detail: string): UsageApiError {
  return new UsageApiError("malformed", `NaN Builders returned a malformed usage response (${detail}).`);
}

function inclusiveDays(start: string, end: string): number {
  return Math.round((Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86_400_000) + 1;
}

function shiftUtcDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
