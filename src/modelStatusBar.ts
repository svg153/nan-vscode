import * as vscode from "vscode";
import { getKnownModel } from "./modelCatalog";
import type { OpenAIUsage } from "./openai/types";
import { compact, formatPercent } from "./usagePresentation";

export interface ModelStatusInput {
  /** Id of the model that served the most recent request, when known. */
  readonly model?: string;
  /** Prompt + completion tokens reported by the latest usage payload. */
  readonly usedTokens?: number;
  /** Context window of the model, when the catalog knows it. */
  readonly contextWindow?: number;
}

/**
 * Context window from the curated catalog. `undefined` for models the catalog
 * does not list, so the bar degrades to the bare model id instead of
 * inventing a budget. The chat provider API does not expose a live
 * per-conversation token count, so "context used" is the token total of the
 * latest API usage report, not the whole conversation.
 */
export function modelContextWindow(model: string): number | undefined {
  return getKnownModel(model.trim())?.contextWindow;
}

/**
 * Pure formatter for the model status bar item.
 *
 * - Active model + known usage: `$(sparkle) qwen3.6 · 12K/262K ctx (4.7%)`
 * - Model without usage/window data: `$(sparkle) qwen3.6`
 * - No model yet: `$(sparkle) NaN`
 */
export function formatModelStatusBar(input: ModelStatusInput): string {
  const model = input.model?.trim();
  if (!model) {
    return "$(sparkle) NaN";
  }
  const used = input.usedTokens;
  const contextWindow = input.contextWindow;
  if (
    typeof used === "number" &&
    Number.isFinite(used) &&
    used > 0 &&
    typeof contextWindow === "number" &&
    Number.isFinite(contextWindow) &&
    contextWindow > 0
  ) {
    const percent = formatPercent(Math.min(100, (used / contextWindow) * 100));
    return `$(sparkle) ${model} \u00b7 ${compact(used)}/${compact(contextWindow)} ctx (${percent}%)`;
  }
  return `$(sparkle) ${model}`;
}

/**
 * Status bar item showing the active model and the context tokens consumed by
 * its latest request (#472). Distinct from the credits item in UsageTracker:
 * this one tracks model + context budget, not billing. Seeded at activation
 * with the configured completion model (#488), then refreshed in place after
 * each request or settings change — never recreated, so model switches need no
 * window restart. Without an initial model it stays hidden until a request
 * reveals the active one.
 */
export class ModelStatusBar implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private model: string | undefined;
  private usedTokens: number | undefined;

  /** `initialModel` seeds the bar at activation and may be empty. */
  constructor(initialModel?: string) {
    // Right alignment, priority 49: immediately left of the credits item (50).
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 49);
    this.item.command = "nanBuilders.showUsage";
    this.model = initialModel?.trim() || undefined;
    if (this.model) {
      this.render();
    } else {
      this.item.hide();
    }
  }

  /** Reflect the model and usage of the most recent request; empty id hides the bar. */
  update(modelId: string, usage?: OpenAIUsage): void {
    this.model = modelId.trim() || undefined;
    const used = (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
    this.usedTokens = used > 0 ? used : undefined;
    this.render();
  }

  private render(): void {
    if (!this.model) {
      this.item.hide();
      return;
    }
    const contextWindow = modelContextWindow(this.model);
    this.item.text = formatModelStatusBar({
      model: this.model,
      usedTokens: this.usedTokens,
      contextWindow,
    });
    this.item.tooltip =
      this.usedTokens !== undefined && contextWindow !== undefined
        ? `Model ${this.model}: ${this.usedTokens} tokens reported by the last request of a ${contextWindow}-token context window.`
        : `Model ${this.model}`;
    this.item.show();
  }

  dispose(): void {
    this.item.dispose();
  }
}
