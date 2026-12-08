/**
 * Sanitisation for the `usage` object a gateway attaches to a streamed chunk
 * (#607 follow-up).
 *
 * The chunk itself is cast from untrusted JSON, and the usage triple used to be
 * forwarded verbatim: a server that sent `"prompt_tokens": "1234"` (a string) or
 * `null` made the in-session counters concatenate strings or go `NaN`, which the
 * Quota panel then printed as `NaN tokens` -- while the persisted history, which
 * validates each count, showed a different number.
 *
 * Only finite, non-negative, safe integers survive. Anything else is dropped,
 * and a usage object with no usable count is dropped entirely so no caller has
 * to defend against it.
 */

import type { OpenAIUsage } from "./types";

const COUNT_KEYS = ["prompt_tokens", "completion_tokens", "total_tokens"] as const;
const FLAG_KEYS = ["estimated", "billed", "nan_truncation"] as const;

/** Floor a finite, non-negative number into a safe integer, else undefined. */
function usableCount(value: unknown): number | undefined {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.min(Math.floor(value), Number.MAX_SAFE_INTEGER);
}

/**
 * Normalised usage, or undefined when the payload carried no usable count.
 * `true` flags are preserved; a non-boolean flag is dropped.
 */
export function sanitizeUsage(value: unknown): OpenAIUsage | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const source = value as Record<string, unknown>;
  const usage: OpenAIUsage = {};
  let counted = false;
  for (const key of COUNT_KEYS) {
    const count = usableCount(source[key]);
    if (count !== undefined) {
      usage[key] = count;
      counted = true;
    }
  }
  if (!counted) {
    return undefined;
  }
  for (const key of FLAG_KEYS) {
    if (source[key] === true) {
      usage[key] = true;
    }
  }
  return usage;
}

/** A finite, non-negative integer or 0, for counter accumulation. */
export function safeCount(value: unknown): number {
  return usableCount(value) ?? 0;
}
