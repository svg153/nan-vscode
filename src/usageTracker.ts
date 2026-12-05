import * as vscode from "vscode";
import { accountHeadline, type AccountUsageService } from "./accountUsage";
import { diagnostic } from "./diagnostics";
import type { OpenAIUsage } from "./openai/types";
import { quotaSummaryItems, type QuotaSummaryItem } from "./quotaCatalog";
import { addUsage, formatHistory, hasClearableUsageState, normalizeHistory, type DailyUsage } from "./usageHistory";
import { buildTooltipMarkdown, lowCreditsActive, statusBarText } from "./usagePresentation";
import { normalizeProfileIds } from "./profiles";
import { activeProfileName, statusBarProfileLabel } from "./profilePicker";

const HISTORY_KEY = "nanBuilders.localUsageHistory";

export class UsageTracker implements vscode.Disposable {
  private readonly item: vscode.StatusBarItem;
  private promptTokens = 0;
  private completionTokens = 0;
  private requests = 0;
  private lastModel: string | undefined;
  private readonly modelUsage = new Map<string, { requests: number; tokens: number }>();
  private history: DailyUsage[];
  private persistQueue = Promise.resolve(true);

  constructor(
    private readonly storage: vscode.Memento,
    private readonly account?: AccountUsageService,
  ) {
    this.history = normalizeHistory(storage.get<unknown>(HISTORY_KEY));
    void this.persist();
    diagnostic("statusBar.create.begin");
    this.item = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
    this.item.command = "nanBuilders.showUsage";
    this.refreshVisibility();
    diagnostic("statusBar.create.complete");
  }

  async record(modelId: string, usage: OpenAIUsage | undefined): Promise<void> {
    this.requests += 1;
    this.lastModel = modelId;
    this.promptTokens += usage?.prompt_tokens ?? 0;
    this.completionTokens += usage?.completion_tokens ?? 0;
    const model = this.modelUsage.get(modelId) ?? { requests: 0, tokens: 0 };
    model.requests += 1;
    model.tokens += (usage?.prompt_tokens ?? 0) + (usage?.completion_tokens ?? 0);
    this.modelUsage.set(modelId, model);
    this.history = addUsage(this.history, modelId, usage);
    this.render();
    await this.persist();
  }

  /** True when there is locally stored usage worth clearing (#208, #234). */
  hasHistory(): boolean {
    return hasClearableUsageState({
      historyRows: this.history.length,
      modelUsageEntries: this.modelUsage.size,
      requests: this.requests,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      lastModel: this.lastModel,
    });
  }

  async clearHistory(): Promise<boolean> {
    // Snapshot so a failed persist can roll the in-memory state back; otherwise
    // storage keeps the old rows while hasHistory() reports "nothing to clear".
    const snapshot = {
      history: this.history,
      modelUsage: new Map(this.modelUsage),
      requests: this.requests,
      promptTokens: this.promptTokens,
      completionTokens: this.completionTokens,
      lastModel: this.lastModel,
    };
    this.history = [];
    this.modelUsage.clear();
    this.requests = 0;
    this.promptTokens = 0;
    this.completionTokens = 0;
    this.lastModel = undefined;
    const saved = await this.persist();
    if (!saved) {
      this.history = snapshot.history;
      this.modelUsage.clear();
      for (const [modelId, entry] of snapshot.modelUsage) this.modelUsage.set(modelId, entry);
      this.requests = snapshot.requests;
      this.promptTokens = snapshot.promptTokens;
      this.completionTokens = snapshot.completionTokens;
      this.lastModel = snapshot.lastModel;
    }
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
      "Local history (last 30 days):",
      formatHistory(this.history.slice(0, 20)),
      "",
      "This is local session usage only, not your account-wide NaN credits.",
    ].join("\n");
  }

  dispose(): void {
    diagnostic("statusBar.dispose");
    this.item.dispose();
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
