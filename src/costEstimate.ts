/**
 * Estimated cost per request and per rolling day (#554).
 *
 * The extension has no published USD price table, and inventing one would make
 * the number worse than no number. So the estimate is driven by optional
 * per-1M-token prices the user configures; when a model has none, the UI reports
 * "cost unknown" instead of a fabricated figure.
 *
 * Kept free of `vscode` imports so the arithmetic is unit tested without a host.
 */

/** Price per one million tokens, in USD. */
export interface ModelPrice {
  readonly inputPer1M: number;
  readonly outputPer1M: number;
}

export interface TokenCounts {
  readonly promptTokens: number;
  readonly completionTokens: number;
}

export const COST_UNKNOWN = "cost unknown";

function usablePrice(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

/** A configured price, or undefined when either half is missing or invalid. */
export function resolvePrice(input: unknown, output: unknown): ModelPrice | undefined {
  if (!usablePrice(input) || !usablePrice(output)) {
    return undefined;
  }
  if (input === 0 && output === 0) {
    return undefined;
  }
  return { inputPer1M: input, outputPer1M: output };
}

/** Estimated cost in USD, or undefined when no price is known. */
export function estimateCost(counts: TokenCounts, price: ModelPrice | undefined): number | undefined {
  if (!price) {
    return undefined;
  }
  const promptTokens = Math.max(0, counts.promptTokens);
  const completionTokens = Math.max(0, counts.completionTokens);
  return (promptTokens / 1_000_000) * price.inputPer1M + (completionTokens / 1_000_000) * price.outputPer1M;
}

/**
 * "$0.0042" style with enough precision to show a single turn: four decimals
 * below a cent, two above. Tiny non-zero values never round to "$0.0000".
 */
export function formatCost(usd: number | undefined): string {
  if (usd === undefined || !Number.isFinite(usd)) {
    return COST_UNKNOWN;
  }
  if (usd === 0) {
    return "$0.00";
  }
  if (usd < 0.01) {
    const tiny = usd.toFixed(4);
    if (tiny === "0.0000") {
      return "<$0.0001";
    }
    // 0.00995 rounds to "0.0100" in this branch while 0.01 prints "$0.01":
    // the same amount must not render two ways, so promote to the cent branch
    // (#621).
    if (tiny === "0.0100") {
      return "$0.01";
    }
    return `$${tiny}`;
  }
  return `$${usd.toFixed(2)}`;
}

/** One line for the usage picker: estimate plus the configured price. */
export function describeCost(counts: TokenCounts, price: ModelPrice | undefined): string {
  const cost = estimateCost(counts, price);
  if (cost === undefined) {
    return `${COST_UNKNOWN} (set nanBuilders.costPer1MInput and costPer1MOutput to estimate)`;
  }
  return `~${formatCost(cost)} estimated at $${price?.inputPer1M}/1M in, $${price?.outputPer1M}/1M out`;
}
