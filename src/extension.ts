import * as vscode from "vscode";
import { AccountUsageService } from "./accountUsage";
import { DEFAULT_API_BASE_URL, PROVIDER_VENDOR, SECRET_API_KEY } from "./constants";
import { configureDiagnosticFile, diagnostic } from "./diagnostics";
import { copyDiagnostics, detectHostVendorConflict, showDiagnostics } from "./diagnosticsCommands";
import { errorMessage, isAbortError } from "./errors";
import { profileSettings } from "./extensionSettings";
import { FAILOVER_SETTING, FAILOVER_WARNING, failoverWarningPending } from "./failover";
import { HttpEndpointGuard } from "./httpEndpointGuard";
import { NanInlineCompletionProvider } from "./inlineCompletionProvider";
import { CompletionStatusBar } from "./completionStatusBar";
import { COMPLETION_PAUSED_KEY, resolveInlineRegistration } from "./completionToggle";
import { toggleInlineCompletions } from "./inlineCompletionToggle";
import { setCompletionModel, setModelReasoningEffort, showAvailableModels } from "./modelCommands";
import { DEFAULT_MAX_PARALLEL_REQUESTS, SlotQueueRegistry, resolveMaxParallelRequests } from "./openai/slotQueue";
import { switchActiveProfile } from "./profileCommands";
import { manageProvider, testConnection } from "./providerCommands";
import { NanChatModelProvider } from "./provider";
import { readConfiguredCredential } from "./profiles";
import { showUsagePicker, warnLowCredits } from "./usageCommands";
import { LowCreditWatcher } from "./usagePresentation";
import { UsageTracker } from "./usageTracker";
import { SHOW_DIAGNOSTICS_ACTION, announceVendorConflictOnce, vendorConflictDiagnosticDetails } from "./vendorConflict";

/** Global-state key recording that the own-accounts failover warning was shown. */
const FAILOVER_WARNING_ACK = "nanBuilders.failoverWarningAcknowledged";


export function activate(context: vscode.ExtensionContext): {
  setTestApiKey(key: string): Promise<void>;
  clearTestApiKey(): Promise<void>;
  validateModelsTest(): Promise<number>;
  refreshUsageTest(): Promise<void>;
  setHttpConsentTest(approved: boolean): void;
  readHttpConsentPromptsTest(): string[];
  readTestUsageHistory(): unknown;
  clearTestUsageHistory(): Promise<boolean>;
  provideInlineTest(
    document: vscode.TextDocument,
    position: vscode.Position,
    options?: { cancelDuringStartup?: boolean },
  ): Promise<vscode.InlineCompletionItem[] | undefined>;
  cancelInlineTest(): void;
  getInlineRegistrationTest(): vscode.DocumentSelector | undefined;
} | undefined {
  const diagnosticsEnabled = vscode.workspace
    .getConfiguration("nanBuilders")
    .get<boolean>("diagnostics.enabled", false);
  const diagnosticChannel = diagnosticsEnabled
    ? vscode.window.createOutputChannel("NaN Builders Diagnostics")
    : undefined;
  if (diagnosticChannel) {
    context.subscriptions.push(diagnosticChannel);
  }
  configureDiagnosticFile(context.logUri.fsPath, diagnosticsEnabled, diagnosticChannel);
  let testHttpConsentApproved = false;
  const testHttpConsentPrompts: string[] = [];
  const endpointGuard = new HttpEndpointGuard(async (endpoint) => {
    if (context.extensionMode === vscode.ExtensionMode.Test) {
      testHttpConsentPrompts.push(endpoint);
      return testHttpConsentApproved;
    }

    const choice = await vscode.window.showWarningMessage(
      `NaN Builders will send your API key over unencrypted HTTP to ${endpoint}. Anyone able to observe this network traffic could read the key. Continue only if you trust this endpoint and network.`,
      { modal: true },
      "Send API key over HTTP",
    );
    return choice === "Send API key over HTTP";
  });
  if (diagnosticsEnabled) {
    diagnostic("activate.begin", {
      version: String(context.extension.packageJSON.version ?? "unknown"),
      vscodeVersion: vscode.version,
      extensionMode: context.extensionMode,
      remoteName: vscode.env.remoteName ?? "local",
    });
    const heartbeat = setInterval(() => diagnostic("heartbeat"), 5_000);
    heartbeat.unref();
    context.subscriptions.push({ dispose: () => clearInterval(heartbeat) });
  }

  const account = new AccountUsageService(async () => {
    // Account usage belongs to the credential the models use by default: the
    // active profile key when profiles are configured, else the shared key.
    const credential = await readConfiguredCredential(
      profileSettings(),
      (name) => context.secrets.get(name),
      SECRET_API_KEY,
    );
    if (!credential.apiKey) {
      return undefined;
    }
    return {
      baseUrl: vscode.workspace
        .getConfiguration("nanBuilders")
        .get<string>("apiBaseUrl", DEFAULT_API_BASE_URL)
        .replace(/\/+$/, ""),
      apiKey: credential.apiKey,
    };
  }, endpointGuard);
  const usage = new UsageTracker(context.globalState, account);
  const completionStatus = new CompletionStatusBar(context.globalState);
  diagnostic("activate.usageTracker.created");
  // One set of slots per API key, shared by chat and inline completions so the
  // gateway's per-key concurrency limit holds across both paths.
  const slotQueues = new SlotQueueRegistry(() =>
    resolveMaxParallelRequests(
      vscode.workspace
        .getConfiguration("nanBuilders")
        .get<number>("maxParallelRequests", DEFAULT_MAX_PARALLEL_REQUESTS),
    ),
  );
  const provider = new NanChatModelProvider(context, usage, endpointGuard, slotQueues);
  let inlineStartupGate: (() => Promise<void>) | undefined;
  let inlineTestSource: vscode.CancellationTokenSource | undefined;
  let inlineRegistrationSelector: vscode.DocumentSelector | undefined;
  const inlineSecrets: vscode.SecretStorage =
    context.extensionMode === vscode.ExtensionMode.Test
      ? {
          keys: () => context.secrets.keys(),
          get: async (key) => {
            await inlineStartupGate?.();
            return context.secrets.get(key);
          },
          store: (key, value) => context.secrets.store(key, value),
          delete: (key) => context.secrets.delete(key),
          onDidChange: (listener) => context.secrets.onDidChange(listener),
        }
      : context.secrets;
  const inlineCompletions = new NanInlineCompletionProvider(
    inlineSecrets,
    endpointGuard,
    slotQueues,
    usage,
    () => context.globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true,
  );
  const registerInlineCompletions = (selector: vscode.DocumentSelector): vscode.Disposable => {
    inlineRegistrationSelector = selector;
    return vscode.languages.registerInlineCompletionItemProvider(selector, inlineCompletions);
  };
  let inlineRegistration: vscode.Disposable | undefined;
  const syncInlineCompletions = (): void => {
    const model = vscode.workspace.getConfiguration("nanBuilders").get<string>("completionModel", "").trim();
    const paused = context.globalState.get<boolean>(COMPLETION_PAUSED_KEY, false) === true;
    if (resolveInlineRegistration(model, paused) === "register") {
      if (!inlineRegistration) {
        inlineRegistration = registerInlineCompletions([{ scheme: "file" }]);
      }
    } else if (inlineRegistration) {
      inlineRegistration.dispose();
      inlineRegistration = undefined;
      inlineRegistrationSelector = undefined;
    }
    // The pause flag lives in globalState, which has no change event: refresh
    // the status bar here so toggle and model-selection keep it in sync (#235).
    completionStatus.refresh();
  };
  /**
   * Choosing a completion model is intent to have completions on, so clear a
   * stale paused flag and resync before the success message claims completions
   * are running.
   */
  const resumeInlineCompletions = (): void => {
    void context.globalState.update(COMPLETION_PAUSED_KEY, false);
    syncInlineCompletions();
  };
  const inlineRegistrationCleanup: vscode.Disposable = {
    dispose: () => {
      inlineRegistration?.dispose();
      inlineRegistration = undefined;
      inlineRegistrationSelector = undefined;
    },
  };
  syncInlineCompletions();
  diagnostic("activate.provider.created");

  // At most one low-credit warning per threshold crossing, per extension session.
  const lowCreditWatcher = new LowCreditWatcher();
  const notifyLowCredits = (): void => {
    const threshold = vscode.workspace
      .getConfiguration("nanBuilders")
      .get<number>("lowCreditWarningPercent", 10);
    const decision = lowCreditWatcher.update(account.snapshot?.report.credits, threshold);
    diagnostic("refreshAccountUsage.lowCredits", {
      warn: decision.warn,
      low: decision.low,
      percent: decision.remaining?.percent ?? "unavailable",
    });
    if (decision.warn && decision.remaining) {
      void warnLowCredits(decision.remaining);
    }
  };

  const refreshAccountUsage = async (options: { force?: boolean; manual?: boolean } = {}): Promise<void> => {
    try {
      await account.refresh({ force: options.force ?? false });
      notifyLowCredits();
    } catch (error) {
      if (isAbortError(error)) {
        return;
      }
      // Background failures stay in diagnostics + tooltip; only manual refreshes toast.
      diagnostic("refreshAccountUsage.error", { errorName: error instanceof Error ? error.name : typeof error });
      if (options.manual) {
        vscode.window.showErrorMessage(errorMessage(error));
      }
    } finally {
      usage.accountUpdated();
    }
  };

  // "Show Diagnostics" falls back to this channel when the Markdown document cannot be opened.
  let reportChannel: vscode.OutputChannel | undefined;
  const reportOutputChannel = (): vscode.OutputChannel => {
    if (diagnosticChannel) {
      return diagnosticChannel;
    }
    if (!reportChannel) {
      reportChannel = vscode.window.createOutputChannel("NaN Builders Diagnostics", "markdown");
      context.subscriptions.push(reportChannel);
    }
    return reportChannel;
  };

  // Recorded once so the vendor id in use is visible in diagnostics (#118).
  diagnostic("activate.provider.vendor", { vendor: PROVIDER_VENDOR });
  // Opt-in failover (#144) only ever uses accounts the user owns and pays for:
  // NaN issues one personal, non-transferable key per member, so several keys
  // are not a pooled allowance. The reminder appears once, on first enable.
  const warnFailoverOnce = (): void => {
    const acknowledged = context.globalState.get<boolean>(FAILOVER_WARNING_ACK, false) === true;
    if (!failoverWarningPending(provider.failoverEnabled(), acknowledged)) {
      return;
    }
    // Recorded before showing it so a reload can never repeat the warning.
    void context.globalState.update(FAILOVER_WARNING_ACK, true);
    diagnostic("activate.failover.enabled", { setting: FAILOVER_SETTING });
    void vscode.window.showWarningMessage(FAILOVER_WARNING);
  };
  warnFailoverOnce();
  context.subscriptions.push(
    usage,
    completionStatus,
    provider,
    inlineRegistrationCleanup,
    vscode.window.onDidChangeActiveTextEditor(() => completionStatus.refresh()),
    vscode.workspace.onDidOpenTextDocument(() => completionStatus.refresh()),
    vscode.workspace.onDidRenameFiles(() => completionStatus.refresh()),
    vscode.lm.registerLanguageModelChatProvider(PROVIDER_VENDOR, provider),
    vscode.commands.registerCommand("nanBuilders.manage", () =>
      manageProvider(context, provider, refreshAccountUsage, () =>
        toggleInlineCompletions(context.globalState, syncInlineCompletions), resumeInlineCompletions,
      ),
    ),
    vscode.commands.registerCommand("nanBuilders.refreshModels", async () => {
      provider.refresh();
      vscode.window.showInformationMessage("NaN Builders model list refreshed.");
    }),
    vscode.commands.registerCommand("nanBuilders.testConnection", () => testConnection(provider)),
    vscode.commands.registerCommand("nanBuilders.showModels", () => showAvailableModels(provider)),
    vscode.commands.registerCommand("nanBuilders.showDiagnostics", () =>
      showDiagnostics(context, provider, reportOutputChannel()),
    ),
    vscode.commands.registerCommand("nanBuilders.copyDiagnostics", () => copyDiagnostics(context, provider)),
    vscode.commands.registerCommand("nanBuilders.setReasoningEffort", () => setModelReasoningEffort(provider)),
    vscode.commands.registerCommand("nanBuilders.setCompletionModel", () =>
      setCompletionModel(provider, resumeInlineCompletions),
    ),
    vscode.commands.registerCommand("nanBuilders.toggleInlineCompletions", () =>
      toggleInlineCompletions(context.globalState, syncInlineCompletions),
    ),
    vscode.commands.registerCommand("nanBuilders.switchProfile", () =>
      switchActiveProfile(provider, () => refreshAccountUsage({ force: true })),
    ),
    vscode.commands.registerCommand("nanBuilders.showUsage", () =>
      showUsagePicker(account, usage, refreshAccountUsage, () =>
        manageProvider(context, provider, refreshAccountUsage, () =>
          toggleInlineCompletions(context.globalState, syncInlineCompletions),
          resumeInlineCompletions,
        ),
      ),
    ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("nanBuilders")) {
        provider.refresh();
        usage.refreshVisibility();
        completionStatus.refresh();
      }
      if (event.affectsConfiguration("nanBuilders.completionModel")) {
        syncInlineCompletions();
      }
      if (event.affectsConfiguration("nanBuilders.maxParallelRequests")) {
        slotQueues.refresh();
      }
      if (event.affectsConfiguration("nanBuilders.failoverOnThrottle")) {
        provider.clearCooldowns();
        warnFailoverOnce();
      }
      if (event.affectsConfiguration("nanBuilders.apiBaseUrl")) {
        endpointGuard.resetDenials();
        void refreshAccountUsage({ force: true });
      }
    }),
  );
  diagnostic("activate.complete", { subscriptionCount: context.subscriptions.length });

  // Runtime vendor-collision check (#169): a second extension may register the
  // same immutable `nan-builders` vendor. Non-blocking and best-effort, so an
  // empty, partial, or failing answer never delays activation or throws.
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    void (async () => {
      const conflict = await detectHostVendorConflict(provider);
      if (!conflict) {
        return;
      }
      diagnostic("provider.vendorConflict", vendorConflictDiagnosticDetails(conflict));
      announceVendorConflictOnce({
        conflict,
        state: context.globalState,
        showWarningMessage: (message, ...actions) => vscode.window.showWarningMessage(message, ...actions),
        onAction: (action) => {
          void vscode.commands.executeCommand(
            action === SHOW_DIAGNOSTICS_ACTION ? "nanBuilders.showDiagnostics" : "nanBuilders.manage",
          );
        },
      });
    })();
  }

  // Initial account-wide usage fetch. Skipped in tests: the integration mock has no /v1/usage.
  if (context.extensionMode !== vscode.ExtensionMode.Test) {
    void refreshAccountUsage();
  }

  // Expose only a narrow setup hook to the isolated VS Code integration test.
  return context.extensionMode === vscode.ExtensionMode.Test
    ? {
        setTestApiKey: (key) => provider.setApiKey(key),
        clearTestApiKey: () => provider.clearApiKey(),
        validateModelsTest: () => provider.validateConfiguredKey(),
        refreshUsageTest: () => refreshAccountUsage({ force: true }),
        setHttpConsentTest: (approved) => {
          testHttpConsentApproved = approved;
          endpointGuard.resetDenials();
        },
        readHttpConsentPromptsTest: () => [...testHttpConsentPrompts],
        readTestUsageHistory: () => context.globalState.get("nanBuilders.localUsageHistory"),
        clearTestUsageHistory: () => usage.clearHistory(),
        provideInlineTest: async (document, position, options) => {
          const source = new vscode.CancellationTokenSource();
          inlineTestSource = source;
          if (options?.cancelDuringStartup) {
            // Cancel exactly at the secrets.get boundary: after the provider's
            // entry check, before any request can be built or sent.
            inlineStartupGate = async () => source.cancel();
          }
          try {
            return await inlineCompletions.provideInlineCompletionItems(
              document,
              position,
              { triggerKind: vscode.InlineCompletionTriggerKind.Invoke, selectedCompletionInfo: undefined },
              source.token,
            );
          } finally {
            inlineStartupGate = undefined;
            inlineTestSource = undefined;
            source.dispose();
          }
        },
        cancelInlineTest: () => inlineTestSource?.cancel(),
        getInlineRegistrationTest: () => inlineRegistrationSelector,
      }
    : undefined;
}

export function deactivate(): void {}

