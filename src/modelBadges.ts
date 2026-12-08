/**
 * Compact capability badges for model pickers (#555).
 *
 * The discovery payload and the curated catalog already carry context window,
 * tool calling, image input and output limits, but the pickers showed them only
 * in the expanded `detail` line, so choosing between two models required opening
 * each row. These badges put the same facts on the collapsed `description`,
 * which is what a user scans.
 *
 * Kept free of `vscode` imports and free of icons so the strings stay testable
 * and locale-independent.
 */

export interface ModelCapabilities {
  readonly contextWindow?: number;
  readonly toolCalling?: boolean;
  readonly imageInput?: boolean;
  readonly largerModel?: boolean;
}

/**
 * Badges in a stable order: context, tools, vision, cost tier. Unknown facts
 * contribute nothing, so a model without metadata never shows an invented
 * capability.
 */
export function capabilityBadges(capabilities: ModelCapabilities): string[] {
  const badges: string[] = [];
  const contextWindow = capabilities.contextWindow;
  if (typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0) {
    badges.push(`${compactTokens(contextWindow)} ctx`);
  }
  if (capabilities.toolCalling === true) {
    badges.push("tools");
  }
  if (capabilities.imageInput === true) {
    badges.push("vision");
  }
  if (capabilities.largerModel === true) {
    badges.push("costlier");
  }
  return badges;
}

/**
 * `272144` -> `272.1K`; windows below 1 000 keep their exact value, and
 * anything that would round to 1000K is promoted to `1M` (#621).
 */
export function compactTokens(tokens: number): string {
  // `Math.max(0, Math.round(NaN))` is NaN, which fell through every branch and
  // rendered "NaNM" (#621).
  const value = Number.isFinite(tokens) ? Math.max(0, Math.round(tokens)) : 0;
  if (value < 1000) {
    return String(value);
  }
  if (value < 1_000_000) {
    // 999_950 rounds to 1000K, a four-digit magnitude next to "1M" values; the
    // sibling formatter promotes here too (#613, #621).
    if (value >= 999_950) {
      return "1M";
    }
    const thousands = Math.round(value / 100) / 10;
    return `${Number.isInteger(thousands) ? thousands : thousands.toFixed(1)}K`;
  }
  const millions = Math.round(value / 100_000) / 10;
  return `${Number.isInteger(millions) ? millions : millions.toFixed(1)}M`;
}
