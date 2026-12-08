import * as vscode from "vscode";
import { accountHeadline, type AccountUsageService } from "./accountUsage";
import { diagnostic } from "./diagnostics";
import { describeCost, resolvePrice, type TokenCounts } from "./costEstimate";
import type { OpenAIUsage } from "./openai/types";
import { safeCount } from "./openai/usageCounts";
import { quotaSummaryItems, type QuotaSummaryItem } from "./quotaCatalog";
import { addUsage, formatHistory, normalizeHistory, type DailyUsage } from "./usageHistory";
import { buildTooltipMarkdown, HISTORY_PREVIEW_ROWS, historyHeading, lowCreditsActive, statusBarText } from "./usagePresentation";
import { normalizeProfileIds } from "./profiles";
import { PUBLIC_COMMANDS } from "./constants";
import { activeProfileName, statusBarProfileLabel } from "./profilePicker";

const HISTORY_KEY = "nanBuilders.localUsageHistory";
/** One Memento write per burst of requests instead of one per request (#522). */
const PERSIST_DEBOUNCE_MS = 400;

export class UsageTracker implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private promptTokens = 0;
  private completionTokens = 0;
  private requests = 0;
  private lastModel: string | undefined;
  private readonly modelUsage = new Map<
    string,
    { requests: number; tokens: number; promptTokens: number; completionTokens: number }
  >();
  private history: DailyUsage[];
  private persistQueue = Promise.resolve(true);
  private persistTimer?: ReturnType<typeof setTimeout>;
  private persistDirty = false;
  /** False only while no API key is stored, so the bar can say "not set up" (#548). */
  private configured = true;

  constructor(
    private readonly storage: vscode.Memento,
    private readonly account?: AccountUsageService,
  ) {
    this.history = normalizeHistory(storage.get<unknown>(HISTORY_KEY));
    void this.persist();
    diagnostic("statusBar.create.begin");
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.item.command = PUBLIC_COMMANDS.showUsage;
    this.refreshVisibility();
    diagnostic("statusBar.create.complete");
  }

  async record(modelId: string, usage: OpenAIUsage | undefined): Promise<void> {
    this.requests += 1;
    this.lastModel = modelId;
    this.promptTokens += usage?.prompt_tokens ?? 0;
    this.completionTokens += usage?.completion_tokens ?? 0;
    const model = this.modelUsage.get(modelId) ?? {
      requests: 0,
      tokens: 0,
      promptTokens: 0,
      completionTokens: 0,
    };
    model.requests += 1;
    // Defence in depth: the stream sanitises usage, but a direct caller (tests,
    // future paths) must not be able to push a counter to NaN (#607).
    const prompt = safeCount(usage?.prompt_tokens);
    const completion = safeCount(usage?.completion_tokens);
    model.tokens += prompt + completion;
    model.promptTokens += prompt;
    model.completionTokens += completion;
    this.modelUsage.set(modelId, model);
    this.history = addUsage(this.history, modelId, usage);
    this.render();
    await this.schedulePersist();
  }

  async clearHistory(): Promise<boolean> {
    this.history = [];
    this.modelUsage.clear();
    this.requests = 0;
    this.promptTokens = 0;
    this.completionTokens = 0;
    this.lastModel = undefined;
    this.cancelScheduledPersist();
    const saved = await this.persist();
    this.render();
    return saved;
  }

  /** Re-render after the account-wide usage snapshot changed (refresh succeeded or failed). */
  accountUpdated(): void {
    this.render();
  }

  quotaItems(): QuotaSummaryItem[] {
    return quotaSummaryItems(this.modelUsage);
  }

  /**
   * Estimated cost per model, using the optional user-configured prices (#554).
   * A model without a configured price reports "cost unknown" rather than a
   * fabricated number.
   */
  costItems(): Array<{ label: string; description: string }> {
    const configuration = vscode.workspace.getConfiguration("nanBuilders");
    const price = resolvePrice(
      configuration.get<number | undefined>("costPer1MInput", undefined),
      configuration.get<number | undefined>("costPer1MOutput", undefined),
    );
    const items: Array<{ label: string; description: string }> = [];
    for (const [modelId, model] of this.modelUsage) {
      const counts: TokenCounts = {
        promptTokens: model.promptTokens,
        completionTokens: model.completionTokens,
      };
      items.push({ label: modelId, description: describeCost(counts, price) });
    }
    return items;
  }

  historyItems(): vscode.QuickPickItem[] {
    if (this.history.length === 0) return [{ label: "No local daily usage history yet" }];
    return this.history.slice(0, 20).map((row) => ({
      label: `${row.date} · ${row.modelId}`,
      description: `${row.requests} request(s) · prompt ${row.promptTokens.toLocaleString()} + completion ${row.completionTokens.toLocaleString()}`,
      detail: "Observed by this VS Code extension and stored locally; not account-wide usage.",
    }));
  }

  refreshVisibility(): void {
    const enabled = vscode.workspace.getConfiguration("nanBuilders").get<boolean>("showStatusBar", true);
    diagnostic("statusBar.visibility", { enabled });
    if (enabled) {
      this.item.show();
      this.render();
    } else {
      this.item.hide();
    }
  }

  summary(): string {
    const total = this.promptTokens + this.completionTokens;
    const model = this.lastModel ? `\nLast model: ${this.lastModel}` : "";
    return [
      "NaN Builders local VS Code session usage",
      `Requests: ${this.requests}`,
      `Prompt tokens: ${this.promptTokens.toLocaleString()}`,
      `Completion tokens: ${this.completionTokens.toLocaleString()}`,
      `Total tokens: ${total.toLocaleString()}`,
      model,
      "",
      ...this.quotaItems().map((item) => `${item.label}: ${item.description}`),
      "",
      "Local usage is only what this VS Code extension observed this session; it is not account-wide usage or your credit balance.",
      historyHeading(this.history.length),
      formatHistory(this.history.slice(0, HISTORY_PREVIEW_ROWS)),
      "",
      "This is local session usage only, not your account-wide NaN credits.",
    ].join("\n");
  }

  /**
   * Writes the pending history now. `record` only schedules a write, so tests
   * and shutdown paths call this to observe the persisted state (#522).
   */
  flush(): Promise<boolean> {
    this.cancelScheduledPersist();
    return this.persist();
  }

  dispose(): void {
    diagnostic("statusBar.dispose");
    // Best effort: `dispose` is synchronous, so hand the last snapshot to the
    // queue instead of dropping pending usage on deactivate.
    if (this.persistTimer !== undefined) {
      this.cancelScheduledPersist();
      void this.persist();
    }
    this.item.dispose();
  }

  /**
   * Records whether an API key is stored. Callers refresh this after every
   * credential change so the bar stops drawing a bare `NaN` before setup (#548).
   */
  setConfigured(configured: boolean): void {
    if (this.configured === configured) {
      return;
    }
    this.configured = configured;
    this.render();
  }

  private render(): void {
    const headline = this.accountHeadlinePercent();
    const localTotal = this.promptTokens + this.completionTokens;
    const frozen = this.accountCreditsFrozen();
    const low = this.lowCredits();
    const profiles = this.profiles();
    this.item.text = statusBarText(
      headline,
      localTotal,
      frozen,
      low,
      statusBarProfileLabel(profiles, this.activeProfileSetting()),
      this.configured,
    );
    this.item.backgroundColor = low ? new vscode.ThemeColor("statusBarItem.warningBackground") : undefined;
    this.item.tooltip = this.buildTooltip(activeProfileName(profiles, this.activeProfileSetting()));
  }

  private profiles(): readonly string[] {
    return normalizeProfileIds(vscode.workspace.getConfiguration("nanBuilders").get<unknown>("profiles", []));
  }

  private activeProfileSetting(): string {
    return vscode.workspace.getConfiguration("nanBuilders").get<string>("activeProfile", "");
  }

  private lowCredits(): boolean {
    const threshold = vscode.workspace
      .getConfiguration("nanBuilders")
      .get<number>("lowCreditWarningPercent", 10);
    return lowCreditsActive(this.account?.snapshot?.report.credits, threshold);
  }

  private accountHeadlinePercent(): number | undefined {
    const snapshot = this.account?.snapshot;
    return snapshot ? accountHeadline(snapshot.report)?.percent : undefined;
  }

  private accountCreditsFrozen(): boolean {
    return this.account?.snapshot?.report.credits?.frozen === true;
  }

  private buildTooltip(activeProfile: string | undefined): vscode.MarkdownString {
    const md = new vscode.MarkdownString();
    md.supportThemeIcons = true;
    md.appendMarkdown(
      buildTooltipMarkdown({
        snapshot: this.account?.snapshot,
        error: this.account?.lastError,
        activeProfile,
        requests: this.requests,
        promptTokens: this.promptTokens,
        completionTokens: this.completionTokens,
        lastModel: this.lastModel,
        quotaItems: this.quotaItems(),
        history: this.history,
      }),
    );
    return md;
  }

  private schedulePersist(): Promise<boolean> {
    if (this.persistTimer !== undefined) {
      this.persistDirty = true;
      return Promise.resolve(true);
    }
    // Leading write: the first request of a burst is persisted before `record`
    // resolves, so callers (and the insiders integration test) can read the
    // history immediately; the rest of the burst costs at most one more write.
    const written = this.persist();
    this.persistTimer = setTimeout(() => {
      this.persistTimer = undefined;
      if (this.persistDirty) {
        this.persistDirty = false;
        void this.schedulePersist();
      }
    }, PERSIST_DEBOUNCE_MS);
    (this.persistTimer as { unref?: () => void }).unref?.();
    return written;
  }

  private cancelScheduledPersist(): void {
    this.persistDirty = false;
    if (this.persistTimer !== undefined) {
      clearTimeout(this.persistTimer);
      this.persistTimer = undefined;
    }
  }

  private persist(): Promise<boolean> {
    const snapshot = this.history.map((row) => ({ ...row }));
    this.persistQueue = this.persistQueue.then(async () => {
      try {
        await this.storage.update(HISTORY_KEY, snapshot);
        return true;
      } catch (error) {
        diagnostic("usageHistory.persist.error", { errorName: error instanceof Error ? error.name : typeof error });
        return false;
      }
    });
    return this.persistQueue;
  }
}
