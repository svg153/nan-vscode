import * as vscode from "vscode";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { NAN_DASHBOARD_URL, NAN_DOCS_URL, PROVIDER_VENDOR, PUBLIC_COMMANDS, RETRY_ACTION, SECRET_API_KEY, DEFAULT_API_BASE_URL, OPEN_WALKTHROUGH_ACTION } from "./constants";
import { configureDiagnosticFile, diagnostic, flushDiagnostics } from "./diagnostics";
import {
  confirmDestructive,
  describeClearHistoryPrompt,
  describeClearKeyPrompt,
} from "./destructivePrompt";
import { classifyValidationError, VALIDATION_PROGRESS_TITLE } from "./keyValidation";
import { describeModelAvailability, modelAvailabilityActionLabel } from "./modelAvailability";
import { collectDiagnosticsBundle, DIAGNOSTICS_BUNDLE_SAVED_MESSAGE } from "./diagnosticsBundle";
import { HttpEndpointConsentDeniedError, HttpEndpointGuard } from "./httpEndpointGuard";
import { NanInlineCompletionProvider } from "./inlineCompletionProvider";
import {
  INLINE_ENABLED_SETTING,
  resolveInlineEnabled,
  toggleInlineCompletions as inlineToggle,
} from "./inlineCompletionToggle";
import { buildCompletionModelPickItems, completionModelFromPick } from "./completionModelPicker";
import { buildAvailableModelPickItems, type AvailableModelOption } from "./availableModelPicker";
import {
  buildExportedConversationPickItems,
  filterExportedConversations,
  type ExportedConversationFile,
  type ExportedConversationPickItem,
} from "./exportedConversationSearch";
import {
  EXPORTED_CONVERSATION_READ_CAP_MAX_KB,
  EXPORTED_CONVERSATION_READ_CAP_MIN_KB,
  indexExportedConversations,
  isExportSearchCancelled,
  readFileBounded,
  resolveExportSearchCapBytes,
} from "./exportedConversationIndex";
import { buildProfilePickItems, profileFromPick } from "./profilePicker";
import { ModelStatusBar } from "./modelStatusBar";
import { NanChatModelProvider, ModelDiscoveryError } from "./provider";
import {
  HTML_EXPORT,
  JSONL_EXPORT,
  MARKDOWN_EXPORT,
  exportConversation,
  type ConversationExportHost,
} from "./conversationExportCommand";
import { collectDiagnostics, DIAGNOSTICS_COPIED_MESSAGE, formatClipboardReport, formatConnectionOk, formatConnectionWarning, selectHostModels, type DiagnosticsInput } from "./providerDiagnostics";
import {
  AUTO_EFFORT,
  MAX_PROFILE_ID_LENGTH,
  assignModelToProfile,
  assignedProfileForModel,
  effortOverride,
  isValidProfileId,
  nextActiveProfile,
  countModelsBoundElsewhere,
  profileSwitchMessage,
  normalizeProfileIds,
  parseProfileModelAssignment,
  profileSecretName,
  readConfiguredCredential,
  removeModelAssignment,
  removeProfileAssignments,
  renameProfileAssignments,
  resolveActiveProfile,
  resolveModelRoute,
  type ProfileSettings,
} from "./profiles";
import {
  DEFAULT_MAX_PARALLEL_REQUESTS,
  SlotQueueRegistry,
  resolveMaxParallelRequests,
} from "./openai/slotQueue";
import { getKnownModel, resolveReasoningEffort, toDisplayMetadata, type ModelMetadata } from "./modelCatalog";
import { AccountUsageService, accountModelRows, windowCredits } from "./accountUsage";
import { compactTokens } from "./quotaCatalog";
import { extractTemplateVariables, normalizePromptTemplates, renderPromptTemplate } from "./promptTemplates";
import { API_REQUESTS_CUTOFF_DATE, CACHED_TOKENS_CUTOFF_DATE, CREDITS_CUTOFF_DATE, type UsageCredits } from "./usageApi";
import {
  describePackExpiry,
  formatCredits,
  formatPercent,
  LowCreditWatcher,
  usageLinks,
  type RemainingCredits,
  type UsageLink,
} from "./usagePresentation";
import { UsageTracker } from "./usageTracker";
import { Profiler, getModelStats, computeTrends } from "./profiler";
import { FAILOVER_SETTING, FAILOVER_WARNING, failoverWarningPending } from "./failover";
import {
  type AuditEvent,
  type AuditFilter,
  formatAuditForDisplay,
  getAuditEvents,
  setAuditPersistence,
} from "./auditEvents";
import {
  MANAGE_PROVIDER_ACTION,
  SHOW_DIAGNOSTICS_ACTION,
  announceVendorConflictOnce,
  detectVendorConflict,
  vendorConflictDiagnosticDetails,
  type VendorConflict,
} from "./vendorConflict";
import { openGettingStarted } from "./walkthrough";

const USAGE_LINK_ICON = "$(link-external)";
/** Global-state key recording that the own-accounts failover warning was shown. */
const FAILOVER_WARNING_ACK = "nanBuilders.failoverWarningAcknowledged";

/** Profile settings as the extension reads them; ids only, never keys. */
function profileSettings(): ProfileSettings {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  return {
    profiles: normalizeProfileIds(configuration.get<unknown>("profiles", [])),
    activeProfile: configuration.get<string>("activeProfile", ""),
  };
}

function effortOverrides(): Record<string, unknown> {
  return vscode.workspace.getConfiguration("nanBuilders").get<Record<string, unknown>>("reasoningEffortByModel", {}) ?? {};
}

/**
 * Writes `profiles` and `activeProfile` together, profile list first: a request
 * resolving between the two writes then sees the new list with a stale active
 * id, which falls back to the first profile instead of a removed one.
 */
async function writeProfileSettings(profiles: readonly string[], activeProfile: string): Promise<void> {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  await configuration.update("profiles", profiles, vscode.ConfigurationTarget.Global);
  await configuration.update("activeProfile", activeProfile, vscode.ConfigurationTarget.Global);
}

function usageLinkLabel(link: UsageLink): string {
  return `${USAGE_LINK_ICON} ${link.label}`;
}

function usageLinkItems(): vscode.QuickPickItem[] {
  return usageLinks().map((link) => ({
    label: usageLinkLabel(link),
    description: link.description,
    detail: link.url,
  }));
}

function buildQuickPickItems(
  account: AccountUsageService,
  usage: UsageTracker,
): vscode.QuickPickItem[] {
  const costs = usage.costItems();
  return [
    ...accountItems(account),
    { kind: vscode.QuickPickItemKind.Separator, label: "Billing posture (local session)" },
    ...usage.quotaItems(),
    ...(costs.length > 0
      ? [
          { kind: vscode.QuickPickItemKind.Separator, label: "Estimated cost (local session)" },
          ...costs,
        ]
      : []),
    { kind: vscode.QuickPickItemKind.Separator, label: "Recent local daily history" },
    ...usage.historyItems(),
    { kind: vscode.QuickPickItemKind.Separator, label: "Open" },
    ...usageLinkItems(),
  ];
}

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
  diagnostic("activate.usageTracker.created");
  // Active model + context budget (#472). Every recorded use (chat and inline
  // completion) flows through this wrapper so the bar refreshes in place after
  // each request without a window restart.
  // Seeded with the configured completion model so the bar is visible from
  // activation instead of waiting for the first request or a settings edit
  // (#488).
  const modelStatusBar = new ModelStatusBar(currentCompletionModel());
  context.subscriptions.push(modelStatusBar);
  const usageWithModelBar: Pick<UsageTracker, "record"> = {
    record: async (modelId, requestUsage) => {
      await usage.record(modelId, requestUsage);
      modelStatusBar.update(modelId, requestUsage);
    },
  };
  // One set of slots per API key, shared by chat and inline completions so the
  // gateway's per-key concurrency limit holds across both paths.
  const slotQueues = new SlotQueueRegistry(() =>
    resolveMaxParallelRequests(
      vscode.workspace
        .getConfiguration("nanBuilders")
        .get<number>("maxParallelRequests", DEFAULT_MAX_PARALLEL_REQUESTS),
    ),
  );
  const profiler = new Profiler(context.globalState);
  const provider = new NanChatModelProvider(context, usageWithModelBar, profiler, endpointGuard, slotQueues);
  // Keep the usage bar honest before setup: without a key there is nothing to
  // report, and a bare `NaN` reads as a bug rather than "configure your key".
  const syncConfigured = async (): Promise<void> => {
    try {
      const credential = await provider.configuredCredential();
      usage.setConfigured(Boolean(credential.apiKey));
    } catch {
      // Credential state is cosmetic here; never let it break activation.
    }
  };
  void syncConfigured();
  context.subscriptions.push(context.secrets.onDidChange(() => void syncConfigured()));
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
    usageWithModelBar,
  );
  const registerInlineCompletions = (selector: vscode.DocumentSelector): vscode.Disposable => {
    inlineRegistrationSelector = selector;
    return vscode.languages.registerInlineCompletionItemProvider(selector, inlineCompletions);
  };
  let inlineRegistration: vscode.Disposable | undefined;
  const syncInlineCompletions = (): void => {
    const model = vscode.workspace.getConfiguration("nanBuilders").get<string>("completionModel", "").trim();
    if (model && !inlineRegistration) {
      inlineRegistration = registerInlineCompletions([{ scheme: "file" }]);
    } else if (!model && inlineRegistration) {
      inlineRegistration.dispose();
      inlineRegistration = undefined;
      inlineRegistrationSelector = undefined;
    }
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

  // "Show Profiling" renders the profiler window as Markdown in this channel.
  let profilingChannel: vscode.OutputChannel | undefined;
  const profilingOutputChannel = (): vscode.OutputChannel => {
    if (!profilingChannel) {
      profilingChannel = vscode.window.createOutputChannel("NaN Builders Profiling", "markdown");
      context.subscriptions.push(profilingChannel);
    }
    return profilingChannel;
  };

  // Recorded once so the vendor id in use is visible in diagnostics (#118).
  diagnostic("activate.provider.vendor", { vendor: PROVIDER_VENDOR });
  // Persist audit events across window reloads (#435): only sanitized labels
  // and timestamps are stored, never secrets.
  const AUDIT_STORAGE_KEY = "nanBuilders.auditEvents";
  setAuditPersistence({
    load: () => context.globalState.get<AuditEvent[]>(AUDIT_STORAGE_KEY, []),
    save: (events) => {
      void context.globalState.update(AUDIT_STORAGE_KEY, events.map((event) => ({ ...event })));
    },
  });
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
    provider,
    inlineRegistrationCleanup,
    vscode.lm.registerLanguageModelChatProvider(PROVIDER_VENDOR, provider),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.manage, () => manageProvider(context, provider, refreshAccountUsage)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.refreshModels, async () => {
      provider.refresh();
      try {
        const modelIds = await vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: "NaN Builders: refreshing the model list",
          },
          () => provider.probeConfiguredKey(),
        );
        const guidance = describeModelAvailability({
          keyPresent: true,
          discoveryFailed: false,
          discoveredCount: modelIds.length,
          offeredCount: modelIds.length,
        });
        // Zero models is a blocked state, not a refresh (#597).
        if (guidance) {
          void vscode.window.showWarningMessage(guidance.message);
          return;
        }
        void vscode.window.showInformationMessage(
          `NaN Builders model list refreshed: ${modelIds.length} model${modelIds.length === 1 ? "" : "s"} available.`,
        );
      } catch (error) {
        void vscode.window.showWarningMessage(
          `NaN Builders could not refresh the model list: ${errorMessage(error)}`,
        );
      }
    }),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.testConnection, () => testConnection(provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showModels, () => showAvailableModels(provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showDiagnostics, () =>
      showDiagnostics(context, provider, reportOutputChannel()),
    ),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.copyDiagnostics, () => copyDiagnostics(context, provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showProfiling, () => showProfiling(profiler, profilingOutputChannel)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.resetProfiler, async () => {
      const confirmation = await vscode.window.showWarningMessage(
        "Clear all recorded NaN Builders profiling data? Persisted latency trends will be reset too.",
        { modal: true },
        "Clear profiling data",
      );
      if (confirmation !== "Clear profiling data") {
        return;
      }
      profiler.clear();
      diagnostic("profiler.cleared");
      vscode.window.showInformationMessage("NaN Builders profiling data cleared.");
    }),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showAuditEvents, () => showAuditEvents()),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.exportDiagnosticsBundle, () =>
      exportDiagnosticsBundle(context, provider),
    ),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.setReasoningEffort, () => setModelReasoningEffort(provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.setCompletionModel, () => setCompletionModel(provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showStatus, () => showStatus(provider)),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.switchProfile, () =>
      switchActiveProfile(provider, () => refreshAccountUsage({ force: true })),
    ),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.searchExportedConversations, () => searchExportedConversations()),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.insertPromptTemplate, () => insertPromptTemplate()),
    vscode.commands.registerCommand(PUBLIC_COMMANDS.showUsage, () => {
      const picker = vscode.window.createQuickPick<vscode.QuickPickItem>();
      picker.title = "NaN Builders usage";
      picker.placeholder = "Account-wide credit usage, billing posture, and this extension's local history.";
      picker.matchOnDescription = true;
      picker.matchOnDetail = true;
      picker.items = buildQuickPickItems(account, usage);
      picker.buttons = [
        { iconPath: new vscode.ThemeIcon("refresh"), tooltip: "Refresh account usage" },
        { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Clear local usage history" },
        { iconPath: new vscode.ThemeIcon("gear"), tooltip: "Manage provider (API key)" },
        { iconPath: new vscode.ThemeIcon("globe"), tooltip: "Open NaN Builders dashboard" },
      ];
      picker.onDidTriggerButton(async (button) => {
        const icon = button.iconPath instanceof vscode.ThemeIcon ? button.iconPath.id : "";
        if (icon === "refresh") {
          picker.busy = true;
          try {
            await refreshAccountUsage({ force: true, manual: true });
          } finally {
            picker.items = buildQuickPickItems(account, usage);
            picker.busy = false;
          }
          return;
        }
        if (icon === "trash") {
          // One stray click used to erase every local total (#595).
          if (!(await confirmDestructive(vscode.window, describeClearHistoryPrompt()))) {
            return;
          }
          if (await usage.clearHistory()) {
            picker.items = buildQuickPickItems(account, usage);
            vscode.window.showInformationMessage("NaN Builders local usage history cleared.");
          } else {
            // The in-memory totals are already gone; the stored copy is what
            // failed to rewrite, so it can reappear after a reload. Name that
            // and offer a retry instead of a dead end (#599).
            const choice = await vscode.window.showErrorMessage(
              "NaN Builders cleared the local usage totals, but could not rewrite them to VS Code storage. " +
                "The stored copy may reappear after a reload.",
              RETRY_ACTION,
            );
            if (choice === RETRY_ACTION) {
              await vscode.commands.executeCommand(PUBLIC_COMMANDS.showUsage);
            }
          }
          return;
        }
        if (icon === "gear") {
          picker.hide();
          await manageProvider(context, provider, refreshAccountUsage);
          return;
        }
        if (icon === "globe") {
          await vscode.env.openExternal(vscode.Uri.parse(NAN_DASHBOARD_URL));
        }
      });
      picker.onDidAccept(async () => {
        const selected = picker.selectedItems[0]?.label;
        const link = usageLinks().find((entry) => usageLinkLabel(entry) === selected);
        if (!link) {
          return;
        }
        picker.hide();
        await vscode.env.openExternal(vscode.Uri.parse(link.url));
      });
      picker.onDidHide(() => picker.dispose());
      picker.show();
    }),
          vscode.commands.registerCommand(PUBLIC_COMMANDS.exportConversation, () =>
            exportConversation(exportHost(provider), MARKDOWN_EXPORT),
          ),
          vscode.commands.registerCommand(PUBLIC_COMMANDS.exportConversationHtml, () =>
            exportConversation(exportHost(provider), HTML_EXPORT),
          ),
          vscode.commands.registerCommand(PUBLIC_COMMANDS.exportConversationJsonl, () =>
            exportConversation(exportHost(provider), JSONL_EXPORT),
          ),
          vscode.commands.registerCommand(PUBLIC_COMMANDS.toggleInlineCompletions, () =>
            toggleInlineCompletions(),
          ),
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (event.affectsConfiguration("nanBuilders")) {
        provider.refresh();
        usage.refreshVisibility();
      }
      if (event.affectsConfiguration("nanBuilders.completionModel")) {
        syncInlineCompletions();
        // Reflect the configured completion model immediately; usage resets
        // because the previous token total belonged to the old model.
        modelStatusBar.update(currentCompletionModel());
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
            action === SHOW_DIAGNOSTICS_ACTION ? PUBLIC_COMMANDS.showDiagnostics : PUBLIC_COMMANDS.manage,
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

/**
 * Per-model reasoning effort selector: picks a model that documents effort
 * levels, then one of that model's real levels (or resets it to auto).
 * Overrides land in `nanBuilders.reasoningEffortByModel`.
 */
async function setModelReasoningEffort(provider: NanChatModelProvider): Promise<void> {
  const cancellation = new vscode.CancellationTokenSource();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await provider.provideLanguageModelChatInformation({ silent: false }, cancellation.token);
  } finally {
    cancellation.dispose();
  }
  const selectable = models
    .map((model) => ({ model, ladder: getKnownModel(model.id)?.reasoningEffortValues ?? [] }))
    .filter((entry) => entry.ladder.length > 0);
  if (selectable.length === 0) {
    // An empty catalog is not necessarily a missing key: discovery may have
    // failed, or every model may lack a documented ladder (#597). Models that
    // exist but expose no ladder get their own message, because that is a model
    // property rather than a configuration problem.
    const guidance =
      models.length === 0
        ? describeModelAvailability({
            keyPresent: (await provider.configuredCredential()).apiKey !== undefined,
            discoveryFailed: provider.discoveryError() !== undefined,
            discoveredCount: 0,
            offeredCount: 0,
          })
        : undefined;
    vscode.window.showInformationMessage(
      guidance?.message ??
        "No NaN Builders models with selectable reasoning effort are available. " +
          "The offered models use their own reasoning policy.",
    );
    return;
  }
  const modelPick = await vscode.window.showQuickPick(
    selectable.map(({ model, ladder }) => ({
      id: model.id,
      label: model.name,
      description: ladder.join(" < "),
    })),
    { title: "NaN Builders: Set Model Reasoning Effort", placeHolder: "Choose a model" },
  );
  if (!modelPick) {
    return;
  }
  const selected = selectable.find((candidate) => candidate.model.id === modelPick.id)!;
  const entry = { id: selected.model.id, ladder: selected.ladder };
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const overrides = configuration.get<Record<string, unknown>>("reasoningEffortByModel", {});
  // The write targets the entry that actually governs the request: the
  // `profile::model` assignment when the model is routed to a profile, else the
  // plain model id.
  const route = resolveModelRoute(profileSettings(), overrides, entry.id);
  const overrideKey =
    route.source === "assignment" && route.profileId ? `${route.profileId}::${entry.id}` : entry.id;
  const routedTo = route.source === "assignment" ? route.profileId : undefined;
  const perModel = effortOverride(overrides, entry.id, route.profileId);
  const current = resolveReasoningEffort({
    perModelOverride: perModel,
    globalDefault: configuration.get<string>("defaultReasoningEffort", "auto"),
    ladder: entry.ladder,
  });
  const levelPick = await vscode.window.showQuickPick(
    [
      ...entry.ladder.map((level) => ({
        label: level,
        description: level === current ? "$(checkmark) current" : undefined,
        detail: level === current ? (perModel ? "per-model override" : "effective default") : undefined,
      })),
      { label: "Reset to auto", description: perModel ? "clears the per-model override" : "no override set", detail: "Use the global default / model default." },
    ],
    {
      title: `${modelPick.label}: reasoning effort${routedTo ? ` (profile "${routedTo}")` : ""}`,
      placeHolder: "Choose a level (values outside the model ladder are remapped to the closest one)",
    },
  );
  if (!levelPick) {
    return;
  }
  const next: Record<string, unknown> = { ...overrides };
  if (levelPick.label === "Reset to auto") {
    // A routed model keeps its `profile::model` entry (routing is not an
    // effort), so the entry is reset to `auto` instead of being removed.
    if (routedTo) {
      next[overrideKey] = AUTO_EFFORT;
    } else {
      delete next[overrideKey];
    }
  } else {
    next[overrideKey] = levelPick.label;
  }
  await configuration.update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  const message =
    levelPick.label === "Reset to auto"
      ? `NaN Builders: ${modelPick.label} reasoning effort reset to auto.`
      : `NaN Builders: ${modelPick.label} reasoning effort set to ${levelPick.label}.`;
  vscode.window.showInformationMessage(
    routedTo ? `${message} The model still uses profile "${routedTo}".` : message,
  );
}

/**
 * "Set Inline Completion Model": picks a discovered model, or clears
 * `nanBuilders.completionModel` to turn the feature off. The existing setting
 * listener registers or disposes the inline provider.
 */
async function setCompletionModel(provider: NanChatModelProvider): Promise<void> {
  const cancellation = new vscode.CancellationTokenSource();
  // A failure recorded by an earlier command must not veto a warm cache, so
  // only a failure produced by this discovery call blocks the picker.
  const previousFailure = provider.discoveryError();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "NaN Builders: discovering the models this key can use",
      },
      () => provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token),
    );
  } finally {
    cancellation.dispose();
  }
  const failure = provider.discoveryError();
  if (failure && failure !== previousFailure) {
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), failure));
    return;
  }
  if (models.length === 0) {
    vscode.window.showWarningMessage(
      "NaN Builders cannot set an inline completion model yet: no usable models were discovered for the configured API key. Run 'NaN Builders: Manage Provider' to add or validate a key, then try again.",
    );
    return;
  }
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const current = currentCompletionModel();
  const pick = await vscode.window.showQuickPick(buildCompletionModelPickItems(models, current), {
    title: "NaN Builders: Set Inline Completion Model",
    placeHolder: "Choose the model used for ghost-text inline completions",
    matchOnDescription: true,
  });
  const next = completionModelFromPick(pick);
  if (next === undefined) {
    return;
  }
  if (next === current) {
    vscode.window.showInformationMessage(
      next
        ? `NaN Builders: inline completions already use ${next}.`
        : "NaN Builders: inline completions are already disabled.",
    );
    return;
  }
  await configuration.update("completionModel", next, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(
    next
      ? `NaN Builders: inline completions now use ${next}.`
      : "NaN Builders: inline completions disabled.",
  );
}

/** Configured inline completion model, or "" when the feature is off. */
function currentCompletionModel(): string {
  return vscode.workspace.getConfiguration("nanBuilders").get<string>("completionModel", "").trim();
}

/** Predicates the shared validation classifier needs (#596). */
const VALIDATION_PREDICATES = {
  isConsentDenied: (error: unknown) => error instanceof HttpEndpointConsentDeniedError,
  isCancelled: (error: unknown) => isAbortError(error),
  message: (error: unknown) => errorMessage(error),
};

/**
 * Runs key validation behind a cancellable progress notification. Without it
 * the Manage Provider picker looked frozen for the whole connect timeout, up
 * to an hour with a raised `nanBuilders.connectTimeoutSeconds` (#596).
 */
function withKeyValidationProgress<T>(
  task: (token: vscode.CancellationToken) => Thenable<T>,
): Thenable<T> {
  return vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: VALIDATION_PROGRESS_TITLE,
      cancellable: true,
    },
    (_progress, token) => task(token),
  );
}

/**
 * "Show Provider Status": compact snapshot of the current configuration with
 * quick actions, so the status is one shortcut away from the diagnostics report.
 */
async function showStatus(provider: NanChatModelProvider): Promise<void> {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const completionModel = currentCompletionModel();
  const profile = configuration.get<string>("activeProfile", "").trim();
  const summary =
    `endpoint ${provider.getBaseUrl()}, profile ${profile || "default"}, ` +
    `inline completions ${completionModel ? `on (${completionModel})` : "off"}, ` +
    `status bar ${configuration.get<boolean>("showStatusBar", true) ? "visible" : "hidden"}.`;
  const choice = await vscode.window.showInformationMessage(
    `NaN Builders: ${summary}`,
    "Manage Provider",
    "Test Connection",
    "Show Diagnostics",
  );
  if (choice === "Manage Provider") {
    await vscode.commands.executeCommand(PUBLIC_COMMANDS.manage);
  } else if (choice === "Test Connection") {
    await vscode.commands.executeCommand(PUBLIC_COMMANDS.testConnection);
  } else if (choice === "Show Diagnostics") {
    await vscode.commands.executeCommand(PUBLIC_COMMANDS.showDiagnostics);
  }
}

/**
 * "Toggle Inline Completions": pauses ghost text without clearing * `nanBuilders.completionModel`, so resuming does not require re-picking a
 * model from the catalog (#226).
 */
async function toggleInlineCompletions(): Promise<void> {
  const configuration = vscode.workspace.getConfiguration("nanBuilders");
  const current = resolveInlineEnabled(configuration.get<unknown>(INLINE_ENABLED_SETTING));
  const next = inlineToggle(current, currentCompletionModel().length > 0);
  await configuration.update(INLINE_ENABLED_SETTING, next.enabled, vscode.ConfigurationTarget.Global);
  vscode.window.showInformationMessage(next.message);
}

/**
 * "NaN Builders: Insert Prompt Template" — quick-picks a configured template,
 * prompts for each `${variable}` value, and prefills the chat input with the
 * rendered text without sending it.
 */
async function insertPromptTemplate(): Promise<void> {
  const templates = normalizePromptTemplates(
    vscode.workspace.getConfiguration("nanBuilders").get<unknown>("promptTemplates", []),
  );
  if (templates.length === 0) {
    const choice = await vscode.window.showWarningMessage(
      "No prompt templates are configured. Add entries to nanBuilders.promptTemplates (id, label, template) to use this command.",
      "Open Settings",
    );
    if (choice === "Open Settings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "nanBuilders.promptTemplates");
    }
    return;
  }
  const pick = await vscode.window.showQuickPick(
    templates.map((template) => ({
      template,
      label: template.label,
      description: template.label === template.id ? undefined : template.id,
      detail: firstTemplateLine(template.template),
    })),
    {
      title: "NaN Builders: Insert Prompt Template",
      placeHolder: "Choose a template to insert into the chat input",
      matchOnDescription: true,
      matchOnDetail: true,
    },
  );
  if (!pick) {
    return;
  }
  const values: Record<string, string> = {};
  for (const variable of extractTemplateVariables(pick.template.template)) {
    // Sequential by design: each placeholder is its own interactive prompt.
    // oxlint-disable-next-line eslint/no-await-in-loop
    const entered = await vscode.window.showInputBox({
      title: `NaN Builders: ${pick.template.label}`,
      prompt: `Value for \${${variable}}`,
      placeHolder: variable,
      ignoreFocusOut: true,
    });
    if (entered === undefined) {
      return; // Cancelled: insert nothing.
    }
    values[variable] = entered;
  }
  const rendered = renderPromptTemplate(pick.template.template, values);
  // workbench.action.chat.open with isPartialQuery prefills the chat input
  // with the rendered text and leaves sending to the user.
  await vscode.commands.executeCommand("workbench.action.chat.open", { query: rendered, isPartialQuery: true });
}

/** First non-blank line of a template, trimmed to a one-line quick-pick detail. */
function firstTemplateLine(template: string): string {
  const line = template.split("\n").find((entry) => entry.trim().length > 0)?.trim() ?? "";
  return line.length > 80 ? `${line.slice(0, 77)}...` : line;
}

/**
 * "Show Available Models": lists the chat models the configured key can reach,
 * with context and capability hints, and copies the selected id for
 * `profile::model` routing or `nanBuilders.completionModel`. Discovery goes
 * through the same cached path as the chat and inline-completion pickers, so a
 * warm cache answers without a second `/v1/models` request.
 */
async function showAvailableModels(provider: NanChatModelProvider): Promise<void> {
  const credential = await provider.configuredCredential();
  if (!credential.apiKey) {
    const choice = await vscode.window.showWarningMessage(
      credential.profileId
        ? `NaN Builders profile "${credential.profileId}" has no API key. Add one to list the models it can use.`
        : "No NaN Builders API key is configured. Add one to list the models your key can use.",
      OPEN_WALKTHROUGH_ACTION,
      MANAGE_PROVIDER_ACTION,
    );
    if (choice === OPEN_WALKTHROUGH_ACTION) {
      await openGettingStarted();
    } else if (choice === MANAGE_PROVIDER_ACTION) {
      await vscode.commands.executeCommand(PUBLIC_COMMANDS.manage);
    }
    return;
  }

  const cancellation = new vscode.CancellationTokenSource();
  // A failure recorded by an earlier command must not veto a warm cache, so
  // only a failure produced by this discovery call blocks the picker.
  const previousFailure = provider.discoveryError();
  let models: vscode.LanguageModelChatInformation[];
  try {
    models = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "NaN Builders: discovering the models this key can use",
      },
      () => provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token),
    );
  } finally {
    cancellation.dispose();
  }
  const failure = provider.discoveryError();
  if (failure && failure !== previousFailure) {
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), failure));
    return;
  }

  const metadata = provider.cachedModelMetadata();
  if (!metadata) {
    // Curated static fallback: live discovery returned no chat model, so this
    // list would advertise access the configured key may not have.
    vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), undefined));
    return;
  }

  const items = buildAvailableModelPickItems(toAvailableModelOptions(models, metadata));
  if (items.length === 0) {
    vscode.window.showWarningMessage(
      "NaN Builders found no usable chat models for the configured API key. Run 'NaN Builders: Test Connection' to diagnose the key and endpoint.",
    );
    return;
  }

  const pick = await vscode.window.showQuickPick(items, {
    title: "NaN Builders: Available Models",
    placeHolder: "Copy a model id for profile::model routing or nanBuilders.completionModel",
    matchOnDescription: true,
    matchOnDetail: true,
  });
  if (!pick) {
    return;
  }
  await vscode.env.clipboard.writeText(pick.model);
  diagnostic("showModels.copied", { model: pick.model });
  vscode.window.showInformationMessage(`NaN Builders: copied ${pick.model} to the clipboard.`);
}

/** Display recent MCP audit events in a QuickPick with label/date filters (#435). */
function showAuditEvents(): void {
  if (getAuditEvents().length === 0) {
    vscode.window.showInformationMessage("No MCP audit events recorded yet.");
    return;
  }
  const filter: AuditFilter = { dateRange: "all" };

  const showEventPicker = (): void => {
    const events = formatAuditForDisplay(filter);
    const picker = vscode.window.createQuickPick<vscode.QuickPickItem>();
    picker.title = "MCP Audit Events";
    const filterParts: string[] = [];
    if (filter.label) filterParts.push(`label: ${filter.label}`);
    if (filter.dateRange && filter.dateRange !== "all") filterParts.push(`range: ${filter.dateRange}`);
    picker.placeholder =
      filterParts.length > 0
        ? `Lifecycle events (${filterParts.join(", ")}) — labels and counts only`
        : "Recent lifecycle events (labels and counts only)";
    if (events.length === 0) {
      picker.items = [
        { label: "No events match the current filter", detail: "Reopen and adjust the label or date filter" },
      ];
    } else {
      picker.items = events.map((event) => ({
        label: event.label,
        detail: event.detail,
        description: event.timestamp,
      }));
    }
    picker.buttons = [{ iconPath: new vscode.ThemeIcon("filter"), tooltip: "Filter by label or date range" }];
    picker.onDidTriggerButton(() => {
      picker.dispose();
      showFilterPicker();
    });
    picker.onDidAccept(() => picker.dispose());
    picker.onDidHide(() => picker.dispose());
    picker.show();
  };

  const showFilterPicker = (): void => {
    interface FilterItem extends vscode.QuickPickItem {
      action: "label" | "today" | "7d" | "all" | "clear";
    }
    const filterPicker = vscode.window.createQuickPick<FilterItem>();
    filterPicker.title = "MCP Audit Events — Filters";
    filterPicker.items = [
      { label: "Filter by label…", detail: "Case-insensitive match on event labels", action: "label" },
      { label: "Date range: Today", detail: "Only events recorded today", action: "today" },
      { label: "Date range: Last 7 days", detail: "Only events recorded in the last 7 days", action: "7d" },
      { label: "Date range: All time", detail: "No date restriction", action: "all" },
      { label: "Clear filters", detail: "Show every recorded event", action: "clear" },
    ];
    filterPicker.onDidAccept(() => {
      const picked = filterPicker.activeItems[0];
      filterPicker.dispose();
      if (!picked) return;
      switch (picked.action) {
        case "label":
          void vscode.window
            .showInputBox({
              prompt: "Filter audit events by label",
              placeHolder: "e.g. mcp.resolve — leave empty for no label filter",
            })
            .then((value) => {
              if (value === undefined) {
                showEventPicker();
                return;
              }
              filter.label = value === "" ? undefined : value;
              showEventPicker();
            });
          return;
        case "today":
        case "7d":
        case "all":
          filter.dateRange = picked.action;
          showEventPicker();
          return;
        case "clear":
          filter.label = undefined;
          filter.dateRange = "all";
          showEventPicker();
          return;
      }
    });
    filterPicker.onDidHide(() => filterPicker.dispose());
    filterPicker.show();
  };

  showEventPicker();
}

function toAvailableModelOptions(
  models: readonly vscode.LanguageModelChatInformation[],
  metadata: readonly ModelMetadata[],
): AvailableModelOption[] {
  const byId = new Map(metadata.map((model) => [model.id, model]));
  return models.map((model) => {
    const info = byId.get(model.id) ?? toDisplayMetadata(model.id);
    return {
      id: model.id,
      name: info.name,
      contextWindow: info.contextWindow,
      maxOutputTokens: info.maxOutputTokens,
      imageInput: info.imageInput,
      toolCalling: info.toolCalling,
      largerModel: info.largerModel,
    };
  });
}

type ProviderAction =
  | "set"
  | "validate"
  | "clear"
  | "completionModel"
  | "profiles"
  | "assign"
  | "unassign"
  | "dashboard"
  | "docs";

/** The credential Manage Provider acts on: the active profile, else the shared key. */
function credentialScope(activeProfile: string | undefined): string {
  return activeProfile ? `profile "${activeProfile}"` : "shared key";
}

async function manageProvider(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const credential = await readConfiguredCredential(settings, (name) => context.secrets.get(name), SECRET_API_KEY);
  const existing = credential.apiKey;
  const scope = credentialScope(activeProfile);
  const assignments = Object.keys(effortOverrides()).filter((key) => parseProfileModelAssignment(key) !== undefined);
  const completionModel = currentCompletionModel();

  const items: Array<vscode.QuickPickItem & { action?: ProviderAction }> = [
    {
      label: "$(key) Set or replace API key",
      description: existing ? `A key is configured for the ${scope}` : `No key configured for the ${scope}`,
      action: "set",
    },
    {
      label: "$(check) Validate API key and refresh models",
      description: existing ? `Check the ${scope} against /v1/models` : "Configure a key first",
      action: "validate",
    },
  ];

  if (existing) {
    items.push({
      label: "$(trash) Clear API key",
      description: `Remove the ${scope} from VS Code SecretStorage`,
      action: "clear",
    });
  }

  items.push(
    { kind: vscode.QuickPickItemKind.Separator, label: "Inline completions" },
    {
      label: "$(edit) Set inline completion model",
      description: completionModel ? `Current: ${completionModel}` : "Off",
      action: "completionModel",
    },
    { kind: vscode.QuickPickItemKind.Separator, label: "Profiles" },
    {
      label: "$(account) Manage profiles",
      description: settings.profiles.length
        ? `${settings.profiles.length} configured · active: ${activeProfile ?? "none"}`
        : "No profiles configured; models use the shared key",
      action: "profiles",
    },
    {
      label: "$(symbol-namespace) Assign a model to a profile",
      description: settings.profiles.length
        ? "Route one model with a profile::model entry"
        : "Add a profile first",
      action: "assign",
    },
    ...(assignments.length > 0
      ? [
          {
            label: "$(close) Remove a model assignment",
            description: `${assignments.length} profile::model assignment(s) configured`,
            action: "unassign" as ProviderAction,
          },
        ]
      : []),
    { kind: vscode.QuickPickItemKind.Separator, label: "Links" },
    {
      label: "$(link-external) Open NaN Builders dashboard",
      action: "dashboard",
    },
    {
      label: "$(book) Open NaN Builders documentation",
      action: "docs",
    },
  );

  const choice = await vscode.window.showQuickPick(items, {
    title: "NaN Builders",
    placeHolder: "Manage the VS Code language model provider",
  });
  if (!choice?.action) {
    return;
  }

  switch (choice.action) {
    case "set": {
      const value = await vscode.window.showInputBox({
        title: activeProfile ? `NaN Builders API Key for profile "${activeProfile}"` : "NaN Builders API Key",
        prompt: activeProfile
          ? `Paste the API key for profile "${activeProfile}". It is stored in VS Code SecretStorage under ${profileSecretName(activeProfile)}.`
          : "Paste your API key. It is stored in VS Code SecretStorage.",
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-...",
      });
      if (!value?.trim()) {
        return;
      }
      if (activeProfile) {
        await provider.setProfileKey(activeProfile, value.trim());
      } else {
        await provider.setApiKey(value.trim());
      }
      try {
        // A live /models call: show progress and allow cancelling, like every
        // other network action in this extension (#596).
        const count = await withKeyValidationProgress((token) => provider.validateConfiguredKey(token));
        // "N model IDs are available" for N = 0 reads as success while nothing
        // is usable, so a zero result reports the blocker instead (#597).
        const guidance = describeModelAvailability({
          keyPresent: true,
          discoveryFailed: false,
          discoveredCount: count,
          offeredCount: count,
        });
        if (guidance) {
          vscode.window.showWarningMessage(`NaN Builders API key saved for the ${scope}. ${guidance.message}`);
        } else {
          vscode.window.showInformationMessage(
            `NaN Builders API key saved for the ${scope}. ${count} model IDs are currently available to this API key.`,
          );
        }
        await onKeyChanged?.();
      } catch (error) {
        const outcome = classifyValidationError(error, VALIDATION_PREDICATES);
        if (outcome.status === "consent-denied") {
          vscode.window.showInformationMessage(
            `The API key was saved for the ${scope}, but it was not validated because HTTP endpoint access was declined.`,
          );
        } else if (outcome.status === "failed") {
          vscode.window.showErrorMessage(outcome.message);
        }
      }
      return;
    }
    case "validate": {
      try {
        const count = await withKeyValidationProgress((token) => provider.validateConfiguredKey(token));
        provider.refresh();
        vscode.window.showInformationMessage(
          `NaN Builders API key is valid for the ${scope}. ${count} model IDs are currently available to this API key.`,
        );
      } catch (error) {
        const outcome = classifyValidationError(error, VALIDATION_PREDICATES);
        if (outcome.status === "consent-denied") {
          vscode.window.showInformationMessage("Validation was canceled because HTTP endpoint access was declined.");
        } else if (outcome.status === "failed") {
          vscode.window.showErrorMessage(outcome.message);
        }
      }
      return;
    }
    case "clear":
      // A secret is unrecoverable once deleted, so ask first (#595). The scope
      // says which key goes; the detail says it cannot be recovered.
      if (!(await confirmDestructive(vscode.window, describeClearKeyPrompt(activeProfile)))) {
        return;
      }
      if (activeProfile) {
        await provider.clearProfileKey(activeProfile);
      } else {
        await provider.clearApiKey();
      }
      vscode.window.showInformationMessage(
        `NaN Builders API key removed from VS Code SecretStorage (${scope}).`,
      );
      return;
    case "completionModel":
      await setCompletionModel(provider);
      return;
    case "profiles":
      await manageProfiles(context, provider, onKeyChanged);
      return;
    case "assign":
      await assignModelProfile(provider);
      return;
    case "unassign":
      await clearModelAssignment(provider);
      return;
    case "dashboard":
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DASHBOARD_URL));
      return;
    case "docs":
      await vscode.env.openExternal(vscode.Uri.parse(NAN_DOCS_URL));
      return;
  }
}

/** Models worth offering for an assignment, live discovery first. */
async function assignableModelIds(provider: NanChatModelProvider): Promise<string[]> {
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
    const ids = models.map((model) => model.id);
    return ids.length > 0 ? ids : provider.trackedModelIds();
  } finally {
    cancellation.dispose();
  }
}

async function pickAssignmentModel(
  provider: NanChatModelProvider,
  title: string,
): Promise<{ id: string; ladder: readonly string[] } | undefined> {
  const ids = await assignableModelIds(provider);
  if (ids.length === 0) {
    // Point at the actual blocker instead of a bare "not available yet" (#599).
    const guidance = describeModelAvailability({
      keyPresent: (await provider.configuredCredential()).apiKey !== undefined,
      discoveryFailed: provider.discoveryError() !== undefined,
      discoveredCount: 0,
      offeredCount: 0,
    });
    if (guidance?.action) {
      // The button carries the contributed title, so it names the exact command.
      const label = modelAvailabilityActionLabel(guidance.action);
      const choice = await vscode.window.showInformationMessage(guidance.message, label);
      if (choice === label) {
        await vscode.commands.executeCommand(guidance.action);
      }
      return undefined;
    }
    vscode.window.showInformationMessage(guidance?.message ?? "No NaN Builders models are available to assign yet.");
    return undefined;
  }
  const overrides = effortOverrides();
  const profiles = profileSettings().profiles;
  const picked = await vscode.window.showQuickPick(
    ids.map((id) => {
      const assigned = assignedProfileForModel(overrides, id, profiles);
      return {
        id,
        label: id,
        description: assigned ? `profile "${assigned}"` : undefined,
        detail: assigned ? "Already assigned; picking it keeps the model on one profile." : undefined,
      };
    }),
    { title, placeHolder: "Choose a model" },
  );
  if (!picked) {
    return undefined;
  }
  return { id: picked.id, ladder: getKnownModel(picked.id)?.reasoningEffortValues ?? [] };
}

/**
 * `profile::model` assignment: the model's requests then use that profile's
 * key. The entry lives in `nanBuilders.reasoningEffortByModel`, whose value is
 * the reasoning effort for that model under that profile (`auto` = routing only).
 */
async function assignModelProfile(provider: NanChatModelProvider): Promise<void> {
  const settings = profileSettings();
  if (settings.profiles.length === 0) {
    vscode.window.showInformationMessage(
      "Add a profile first: NaN Builders: Manage Provider → Profiles → Add profile.",
    );
    return;
  }
  const activeProfile = resolveActiveProfile(settings);
  const profilePick = await vscode.window.showQuickPick(
    settings.profiles.map((profileId) => ({
      label: profileId,
      description: profileId === activeProfile ? "active profile" : undefined,
    })),
    { title: "NaN Builders: profile serving one model", placeHolder: "Choose the profile whose API key the model uses" },
  );
  if (!profilePick) {
    return;
  }
  const model = await pickAssignmentModel(provider, `Model served by profile "${profilePick.label}"`);
  if (!model) {
    return;
  }
  const effortPick = await vscode.window.showQuickPick(
    [
      {
        label: AUTO_EFFORT,
        description: "routing only",
        detail: "Keep the model's normal reasoning effort resolution.",
      },
      ...model.ladder.map((level) => ({
        label: level,
        description: "effort for this profile",
        detail: `${model.id} on profile "${profilePick.label}" runs at ${level}.`,
      })),
    ],
    {
      title: `${model.id} on profile "${profilePick.label}"`,
      placeHolder: "Reasoning effort stored with the assignment",
    },
  );
  if (!effortPick) {
    return;
  }
  const next = assignModelToProfile(effortOverrides(), profilePick.label, model.id, effortPick.label);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", next, vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(
    `NaN Builders: ${model.id} now uses profile "${profilePick.label}".`,
  );
}

/** Removes one `profile::model` entry, falling the model back to the active profile. */
async function clearModelAssignment(provider: NanChatModelProvider): Promise<void> {
  const overrides = effortOverrides();
  const entries = Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment): assignment is { profileId: string; modelId: string } => assignment !== undefined);
  if (entries.length === 0) {
    vscode.window.showInformationMessage("No NaN Builders model assignments are configured.");
    return;
  }
  const picked = await vscode.window.showQuickPick(
    entries.map((assignment) => ({
      label: assignment.modelId,
      description: `profile "${assignment.profileId}"`,
      modelId: assignment.modelId,
      profileId: assignment.profileId,
    })),
    { title: "NaN Builders: remove a model assignment", placeHolder: "The model falls back to the active profile" },
  );
  if (!picked) {
    return;
  }
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeModelAssignment(overrides, picked.modelId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  vscode.window.showInformationMessage(
    `NaN Builders: ${picked.modelId} is no longer assigned to profile "${picked.profileId}".`,
  );
}

/**
 * "Switch Active Profile": one-step quick pick over the configured profiles.
 * Writes through `writeProfileSettings`, so validation, the settings order, and
 * the configuration listener that refreshes models and the status bar all stay
 * in one place. Only profile ids are shown; keys never leave SecretStorage.
 */
async function switchActiveProfile(
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  if (settings.profiles.length === 0) {
    const choice = await vscode.window.showInformationMessage(
      "NaN Builders: no API key profiles are configured. Add a profile from Manage Provider to switch between keys.",
      MANAGE_PROVIDER_ACTION,
    );
    if (choice === MANAGE_PROVIDER_ACTION) {
      await vscode.commands.executeCommand(PUBLIC_COMMANDS.manage);
    }
    return;
  }
  const active = resolveActiveProfile(settings);
  const pick = await vscode.window.showQuickPick(buildProfilePickItems(settings.profiles, active), {
    title: "NaN Builders: Switch Active Profile",
    placeHolder: "Profile used by models without a profile::model assignment",
  });
  const profileId = profileFromPick(pick);
  if (!profileId) {
    return;
  }
  if (profileId === active) {
    vscode.window.showInformationMessage(`NaN Builders: profile "${profileId}" is already the active profile.`);
    return;
  }
  await writeProfileSettings(settings.profiles, profileId);
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(
    profileSwitchMessage(profileId, {
      boundModels: countModelsBoundElsewhere(
        vscode.workspace.getConfiguration("nanBuilders").get<Record<string, unknown>>("reasoningEffortByModel"),
        profileId,
        settings.profiles,
      ),
      inFlight: provider.hasActiveStream?.() === true,
    }),
  );
}

/** Per-profile actions: activate, key, rename, delete. */
async function manageProfiles(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const secretKeys = await context.secrets.keys();
  const items: Array<vscode.QuickPickItem & { action?: "add" | "open"; profileId?: string }> = settings.profiles.map(
    (profileId) => ({
      label: `${profileId === activeProfile ? "$(check)" : "$(account)"} ${profileId}`,
      description: [
        profileId === activeProfile ? "active" : undefined,
        secretKeys.includes(profileSecretName(profileId)) ? "key configured" : "no key",
      ]
        .filter((part): part is string => part !== undefined)
        .join(" · "),
      action: "open",
      profileId,
    }),
  );
  if (items.length > 0) {
    items.push({ kind: vscode.QuickPickItemKind.Separator, label: "" });
  }
  items.push({ label: "$(add) Add profile", action: "add" });

  const choice = await vscode.window.showQuickPick(items, {
    title: "NaN Builders: profiles",
    placeHolder: "Select a profile to change it, or add one",
  });
  if (!choice?.action) {
    return;
  }
  if (choice.action === "add") {
    await addProfile(provider, onKeyChanged);
    return;
  }
  if (choice.profileId) {
    await manageOneProfile(context, provider, choice.profileId, onKeyChanged);
  }
}

async function addProfile(
  provider: NanChatModelProvider,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const enteredId = await vscode.window.showInputBox({
    title: "NaN Builders: add profile",
    prompt:
      `Profile id (letters, digits, ".", "_" or "-"; up to ${MAX_PROFILE_ID_LENGTH} characters). ` +
      "Settings store the id only; the key goes to VS Code SecretStorage.",
    placeHolder: "work",
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return "Enter a profile id.";
      }
      if (!isValidProfileId(trimmed)) {
        return `Use up to ${MAX_PROFILE_ID_LENGTH} characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`;
      }
      if (settings.profiles.includes(trimmed)) {
        return `Profile "${trimmed}" already exists.`;
      }
      return undefined;
    },
  });
  const profileId = enteredId?.trim();
  if (!profileId) {
    return;
  }
  const key = await vscode.window.showInputBox({
    title: `NaN Builders: API key for profile "${profileId}"`,
    prompt: "Paste the API key. It is stored in VS Code SecretStorage and never written to settings.",
    password: true,
    ignoreFocusOut: true,
    placeHolder: "sk-...",
  });
  const profiles = [...settings.profiles, profileId];
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  if (key?.trim()) {
    await provider.setProfileKey(profileId, key.trim());
  }
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(
    key?.trim()
      ? `NaN Builders profile "${profileId}" added with its API key.`
      : `NaN Builders profile "${profileId}" added without an API key. Requests that resolve to it fail and name the profile until you set one.`,
  );
}

async function manageOneProfile(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const activeProfile = resolveActiveProfile(settings);
  const hasKey = (await context.secrets.keys()).includes(profileSecretName(profileId));
  type ProfileAction = "activate" | "setKey" | "clearKey" | "rename" | "delete";
  const items: Array<vscode.QuickPickItem & { action: ProfileAction }> = [
    {
      label: "$(check) Use as active profile",
      description: profileId === activeProfile ? "already active" : "default for models without an assignment",
      action: "activate",
    },
    {
      label: "$(key) Set or replace API key",
      description: hasKey ? "A key is stored for this profile" : "No key stored for this profile",
      action: "setKey",
    },
  ];
  if (hasKey) {
    items.push({ label: "$(trash) Clear API key", description: "Remove it from SecretStorage", action: "clearKey" });
  }
  items.push(
    { label: "$(pencil) Rename profile", description: "Moves the key and its model assignments", action: "rename" },
    {
      label: "$(trash) Delete profile",
      description: "Removes its key and every profile::model assignment",
      action: "delete",
    },
  );

  const choice = await vscode.window.showQuickPick(items, {
    title: `NaN Builders profile "${profileId}"`,
    placeHolder: "Choose an action",
  });
  if (!choice) {
    return;
  }
  switch (choice.action) {
    case "activate": {
      await writeProfileSettings(settings.profiles, profileId);
      provider.refresh();
      vscode.window.showInformationMessage(`NaN Builders: profile "${profileId}" is now the active profile.`);
      return;
    }
    case "setKey": {
      const value = await vscode.window.showInputBox({
        title: `NaN Builders API Key for profile "${profileId}"`,
        prompt: `Paste the API key for profile "${profileId}". It is stored in VS Code SecretStorage.`,
        password: true,
        ignoreFocusOut: true,
        placeHolder: "sk-...",
      });
      if (!value?.trim()) {
        return;
      }
      await provider.setProfileKey(profileId, value.trim());
      await onKeyChanged?.();
      vscode.window.showInformationMessage(`NaN Builders: API key saved for profile "${profileId}".`);
      return;
    }
    case "clearKey":
      // Same one-click hazard as the shared key: confirm before deleting (#595).
      if (!(await confirmDestructive(vscode.window, describeClearKeyPrompt(profileId)))) {
        return;
      }
      await provider.clearProfileKey(profileId);
      vscode.window.showInformationMessage(
        `NaN Builders: API key removed for profile "${profileId}". Requests that resolve to it now fail and name the profile.`,
      );
      return;
    case "rename":
      await renameProfile(provider, profileId, onKeyChanged);
      return;
    case "delete":
      await deleteProfile(context, provider, profileId, onKeyChanged);
      return;
  }
}

async function renameProfile(
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const enteredId = await vscode.window.showInputBox({
    title: `NaN Builders: rename profile "${profileId}"`,
    prompt: "New profile id. Its API key and model assignments move with it.",
    value: profileId,
    ignoreFocusOut: true,
    validateInput: (value) => {
      const trimmed = value.trim();
      if (!trimmed) {
        return "Enter a profile id.";
      }
      if (!isValidProfileId(trimmed)) {
        return `Use up to ${MAX_PROFILE_ID_LENGTH} characters: letters, digits, ".", "_" or "-", starting with a letter or digit.`;
      }
      if (trimmed !== profileId && settings.profiles.includes(trimmed)) {
        return `Profile "${trimmed}" already exists.`;
      }
      return undefined;
    },
  });
  const nextId = enteredId?.trim();
  if (!nextId || nextId === profileId) {
    return;
  }
  const profiles = settings.profiles.map((entry) => (entry === profileId ? nextId : entry));
  // The key moves before the settings do: if the secret move fails, nothing
  // points at an id whose key was never written.
  await provider.renameProfileSecret(profileId, nextId);
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update(
      "reasoningEffortByModel",
      renameProfileAssignments(effortOverrides(), profileId, nextId),
      vscode.ConfigurationTarget.Global,
    );
  provider.refresh();
  await onKeyChanged?.();
  vscode.window.showInformationMessage(
    `NaN Builders: profile "${profileId}" renamed to "${nextId}" (key and model assignments moved).`,
  );
}

async function deleteProfile(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  profileId: string,
  onKeyChanged?: () => Promise<void>,
): Promise<void> {
  const settings = profileSettings();
  const overrides = effortOverrides();
  const assignedModels = Object.keys(overrides)
    .map((key) => parseProfileModelAssignment(key))
    .filter((assignment) => assignment?.profileId === profileId)
    .map((assignment) => assignment!.modelId);
  const confirmed = await vscode.window.showWarningMessage(
    `Delete NaN Builders profile "${profileId}"? Its API key is removed from SecretStorage and ` +
      `${assignedModels.length} model assignment(s) are cleared, so no request uses it afterwards.`,
    { modal: true },
    "Delete profile",
  );
  if (confirmed !== "Delete profile") {
    return;
  }
  const profiles = settings.profiles.filter((entry) => entry !== profileId);
  // Settings first: while the profile is gone from settings nothing can resolve
  // to it, even if a secret or an assignment is still being removed below.
  await writeProfileSettings(profiles, nextActiveProfile(profiles, settings.activeProfile));
  await provider.clearProfileKey(profileId);
  await vscode.workspace
    .getConfiguration("nanBuilders")
    .update("reasoningEffortByModel", removeProfileAssignments(overrides, profileId), vscode.ConfigurationTarget.Global);
  provider.refresh();
  await onKeyChanged?.();
  const remaining = resolveActiveProfile(profileSettings());
  vscode.window.showInformationMessage(
    `NaN Builders: profile "${profileId}" deleted with its API key and model assignments. ` +
      (remaining ? `Active profile: "${remaining}".` : "Models use the shared API key again."),
  );
}

/**
 * "Test Connection": silent, read-only model discovery for the stored key.
 * A missing key, no reachable models, or a gateway error each produce an
 * actionable warning; gateway text is sanitized before it is displayed.
 */
async function testConnection(provider: NanChatModelProvider): Promise<void> {
  const credential = await provider.configuredCredential();
  if (!credential.apiKey) {
    const choice = await vscode.window.showWarningMessage(
      credential.profileId
        ? `NaN Builders profile "${credential.profileId}" has no API key. Run 'NaN Builders: Manage Provider' → Profiles to set it, then test the connection again.`
        : "No NaN Builders API key is configured. Run 'NaN Builders: Manage Provider' to add one, then test the connection again.",
      OPEN_WALKTHROUGH_ACTION,
    );
    if (choice === OPEN_WALKTHROUGH_ACTION) {
      await openGettingStarted();
    }
    return;
  }

  try {
    const modelIds = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "NaN Builders: testing the connection",
      },
      () => provider.probeConfiguredKey(),
    );
    diagnostic("testConnection.complete", { modelCount: modelIds.length });
    if (modelIds.length === 0) {
      vscode.window.showWarningMessage(formatConnectionWarning(provider.getBaseUrl(), provider.discoveryError()));
      return;
    }
    vscode.window.showInformationMessage(`NaN Builders: ${formatConnectionOk(modelIds)}`);
  } catch (error) {
    if (error instanceof HttpEndpointConsentDeniedError) {
      vscode.window.showWarningMessage(
        "NaN Builders could not test the connection because access to the HTTP endpoint was declined.",
      );
      return;
    }
    if (isAbortError(error)) {
      return;
    }
    diagnostic("testConnection.error", { errorName: error instanceof Error ? error.name : typeof error });
    vscode.window.showWarningMessage(
      formatConnectionWarning(
        provider.getBaseUrl(),
        error instanceof ModelDiscoveryError
          ? error
          : error instanceof Error
            ? error.message
            : String(error),
      ),
    );
  }
}

/**
 * Model ids this extension publishes right now. `silent` never prompts for a
 * key, so with no key configured this is an empty list (nothing published yet).
 * `undefined` means the provider could not answer; detection then skips.
 */
async function publishedModelIds(provider: NanChatModelProvider): Promise<string[] | undefined> {
  const cancellation = new vscode.CancellationTokenSource();
  try {
    const models = await provider.provideLanguageModelChatInformation({ silent: true }, cancellation.token);
    return models.map((model) => model.id);
  } catch (error) {
    diagnostic("provider.vendorConflict.checkFailed", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return undefined;
  } finally {
    cancellation.dispose();
  }
}

/**
 * Compares the host's `nan-builders` models with the ids this extension
 * publishes. Never throws: a failing `selectChatModels` is diagnostics-only.
 * When the caller already selected the host models, pass them to avoid a
 * second selection.
 */
async function detectHostVendorConflict(
  provider: NanChatModelProvider,
  hostModels?: Awaited<ReturnType<typeof selectHostModels>>,
): Promise<VendorConflict | undefined> {
  const ownIds = await publishedModelIds(provider);
  if (!ownIds || ownIds.length === 0) {
    return undefined;
  }
  let observed: Awaited<ReturnType<typeof selectHostModels>>;
  try {
    observed = hostModels ?? (await selectHostModels(vscode.lm, PROVIDER_VENDOR));
  } catch (error) {
    diagnostic("provider.vendorConflict.checkFailed", {
      errorName: error instanceof Error ? error.name : typeof error,
    });
    return undefined;
  }
  return detectVendorConflict(
    observed.map((model) => model.id),
    ownIds,
  );
}

/**
 * Shared snapshot behind "Show Diagnostics" and "Copy Diagnostics Report".
 * Selecting host models can run provider discovery, which updates the native
 * endpoint, stored key, cache, and discovery error, so it is selected first and
 * the returned input reflects the state those models were produced from. Only
 * secret *names* are read here: key values never enter the snapshot.
 */
async function diagnosticsInput(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<DiagnosticsInput> {
  let hostModels: Awaited<ReturnType<typeof selectHostModels>>;
  try {
    hostModels = await selectHostModels(vscode.lm, PROVIDER_VENDOR);
  } catch (error) {
    throw new Error(`NaN Builders diagnostics failed to read the host model list: ${errorMessage(error)}`);
  }

  let secretKeys: readonly string[];
  try {
    secretKeys = await context.secrets.keys();
  } catch (error) {
    throw new Error(`NaN Builders diagnostics failed to read the stored key list: ${errorMessage(error)}`);
  }

  const settings = profileSettings();
  const vendorConflict = await detectHostVendorConflict(provider, hostModels);
  return {
    extensionVersion: String(context.extension.packageJSON.version ?? "unknown"),
    vscodeVersion: vscode.version,
    baseUrl: provider.getBaseUrl(),
    configuration: vscode.workspace.getConfiguration("nanBuilders"),
    hostModels,
    secretKeys,
    trackedModels: provider.trackedModelIds(),
    lastDiscoveryError: provider.discoveryError(),
    vendorConflict,
    profiles: settings.profiles,
    activeProfile: resolveActiveProfile(settings),
    profileAssignments: Object.keys(effortOverrides())
      .map((key) => parseProfileModelAssignment(key))
      .filter((assignment): assignment is { profileId: string; modelId: string } => assignment !== undefined),
    failover: provider.failoverState(),
    requestMetrics: {
      queue: provider.metrics().queueSummary(),
      failover: provider.metrics().failoverSummary(),
    },
  };
}

/** Report text shared by both diagnostics commands; errors are user-facing. */
async function diagnosticsReport(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<string> {
  const input = await diagnosticsInput(context, provider);
  try {
    return collectDiagnostics(input);
  } catch (error) {
    throw new Error(`NaN Builders diagnostics failed to build the report: ${errorMessage(error)}`);
  }
}

/**
 * "Show Diagnostics": a pasteable Markdown dump of versions, endpoint, the
 * models this VS Code host actually exposes, the configured key count, the
 * locally tracked models, and any runtime vendor conflict. Never includes key
 * material.
 */
async function showDiagnostics(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
  channel: vscode.OutputChannel,
): Promise<void> {
  let markdown: string;
  try {
    markdown = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "NaN Builders: collecting diagnostics",
      },
      () => diagnosticsReport(context, provider),
    );
  } catch (error) {
    vscode.window.showErrorMessage(errorMessage(error));
    return;
  }

  try {
    const document = await vscode.workspace.openTextDocument({ language: "markdown", content: markdown });
    await vscode.window.showTextDocument(document, { preview: false });
  } catch {
    channel.appendLine(markdown);
    channel.show(true);
  }
}

/**
 * "Copy Diagnostics Report": the same redacted report as "Show Diagnostics" on
 * the clipboard, ready to paste into a bug report, followed by a confirmation.
 */
async function copyDiagnostics(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<void> {
  let report: string;
  try {
    report = formatClipboardReport(await diagnosticsReport(context, provider));
  } catch (error) {
    vscode.window.showErrorMessage(errorMessage(error));
    return;
  }

  try {
    await vscode.env.clipboard.writeText(report);
  } catch (error) {
    vscode.window.showErrorMessage(`NaN Builders could not copy the diagnostics report: ${errorMessage(error)}`);
    return;
  }
  vscode.window.showInformationMessage(DIAGNOSTICS_COPIED_MESSAGE);
}

/**
 * "Show Profiling": aggregate latency/token stats for the profiler window as
 * Markdown in a dedicated output channel. The window only holds timings, token
 * counts and model ids — never prompt or response content.
 */
function showProfiling(profiler: Profiler, getChannel: () => vscode.OutputChannel): void {
  const entries = profiler.getEntries();
  if (entries.length === 0) {
    vscode.window.showInformationMessage("NaN Builders Profiling: no requests recorded yet.");
    return;
  }
  const stats = profiler.getStats();
  const modelStats = getModelStats(entries);
  const lines: string[] = [
    "# NaN Builders Profiling",
    "",
    `Requests in window: ${stats.requestCount}`,
    "",
    "## Aggregate",
    `- Avg request latency: ${stats.avgRequestLatencyMs} ms`,
    `- Avg first token: ${stats.avgFirstTokenMs >= 0 ? `${stats.avgFirstTokenMs} ms` : "N/A"}`,
    `- Avg total: ${stats.avgTotalMs} ms`,
    `- Min request latency: ${stats.minRequestLatencyMs} ms`,
    `- Max request latency: ${stats.maxRequestLatencyMs} ms`,
    `- Min total: ${stats.minTotalMs} ms`,
    `- Max total: ${stats.maxTotalMs} ms`,
    `- Total prompt tokens: ${stats.totalPromptTokens.toLocaleString()}`,
    `- Total completion tokens: ${stats.totalCompletionTokens.toLocaleString()}`,
    "",
    "## Trends (min / avg / p95)",
  ];
  const phaseLabels: Record<string, string> = {
    request: "Request latency",
    firstToken: "First token",
    total: "Total",
  };
  for (const trend of computeTrends(entries)) {
    lines.push(
      `- ${phaseLabels[trend.phase] ?? trend.phase}: min ${trend.min} ms · avg ${trend.avg} ms · p95 ${trend.p95} ms (${trend.count} samples)`,
    );
  }
  lines.push("", "## Per model");
  for (const [modelId, ms] of modelStats) {
    lines.push(
      `- ${modelId}: ${ms.count} request(s), avg ${ms.avgLatency} ms, prompt ${ms.totalPrompt.toLocaleString()} + completion ${ms.totalCompletion.toLocaleString()} tokens`,
    );
  }
  lines.push("", "## Recent entries (most recent first)");
  for (const e of entries.slice(0, 10)) {
    const firstToken = e.firstTokenMs >= 0 ? `${e.firstTokenMs} ms` : "no text token";
    lines.push(
      `- ${new Date(e.timestamp).toLocaleTimeString()} | ${e.modelId} | request ${e.requestLatencyMs} ms | first token ${firstToken} | total ${e.totalMs} ms | tokens ${e.promptTokens}+${e.completionTokens}`,
    );
  }
  const channel = getChannel();
  channel.clear();
  channel.appendLine(lines.join("\n"));
  channel.show();
}

/**
 * "Export Sanitized Diagnostics Bundle": the redacted report, an allowlisted
 * settings dump, and the sanitized diagnostics log, saved through a file
 * dialog so the file can be attached to a support request. Secret values and
 * user paths never reach the file.
 */
async function exportDiagnosticsBundle(
  context: vscode.ExtensionContext,
  provider: NanChatModelProvider,
): Promise<void> {
  let bundle: string;
  try {
    const input = await diagnosticsInput(context, provider);
    // Supply the active key so the bundle's value scrubber has something real
    // to remove: the option existed but no caller passed it, so the header's
    // claim about secret values was unbacked (#617).
    const credential = await provider.configuredCredential().catch(() => ({ apiKey: undefined }));
    bundle = collectDiagnosticsBundle({
      extensionVersion: input.extensionVersion,
      vscodeVersion: input.vscodeVersion,
      baseUrl: input.baseUrl,
      configuration: input.configuration,
      diagnosticLog: readDiagnosticLogForBundle(context.logUri.fsPath),
      ...(credential.apiKey ? { secretValues: [credential.apiKey] } : {}),
      redactedPaths: [context.logUri.fsPath, homedir()],
    });
  } catch (error) {
    vscode.window.showErrorMessage(errorMessage(error));
    return;
  }

  const target = await vscode.window.showSaveDialog({
    title: "Export sanitized diagnostics bundle",
    saveLabel: "Save bundle",
    defaultUri: vscode.Uri.file("nan-builders-diagnostics-bundle.txt"),
    filters: { "Plain text": ["txt"] },
  });
  if (!target) {
    return;
  }

  try {
    await vscode.workspace.fs.writeFile(target, new TextEncoder().encode(bundle));
  } catch (error) {
    vscode.window.showErrorMessage(
      `NaN Builders could not save the diagnostics bundle: ${errorMessage(error)}`,
    );
    return;
  }
  vscode.window.showInformationMessage(DIAGNOSTICS_BUNDLE_SAVED_MESSAGE);
}

/** The opt-in diagnostics log content for the bundle; undefined when absent. */
function readDiagnosticLogForBundle(directory: string): string | undefined {
  try {
    return readFileSync(join(directory, "nan-vscode-diagnostics.log"), "utf8");
  } catch {
    return undefined;
  }
}

function accountItems(account: AccountUsageService): vscode.QuickPickItem[] {
  const snapshot = account.snapshot;
  const lastError = account.lastError;
  const errorRow: vscode.QuickPickItem[] = lastError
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
  const header: vscode.QuickPickItem = {
    label: "$(pulse) Account usage",
    description: `${snapshot.startDate} → ${snapshot.endDate}`,
    detail:
      `Window totals: ${report.totals.totalTokens.toLocaleString()} tokens ` +
      `(${report.totals.promptTokens.toLocaleString()} prompt + ${report.totals.completionTokens.toLocaleString()} completion` +
      `${report.totals.cachedTokens ? `, ${report.totals.cachedTokens.toLocaleString()} cached` : ""})` +
      ` · ${report.totals.apiRequests.toLocaleString()} API requests · fetched ${snapshot.fetchedAt}`,
  };
  const allTime: vscode.QuickPickItem = {
    label: "All-time totals",
    description: `${report.allTime.totalTokens.toLocaleString()} tokens`,
    detail: `${report.allTime.apiRequests.toLocaleString()} API requests · cached at ${report.allTime.cachedAt}`,
  };
  const rows = accountModelRows(report).map((row): vscode.QuickPickItem => {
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
  const creditRows = creditsItems(report.credits);
  const windowCredit = windowCredits(report);
  const windowRow: vscode.QuickPickItem[] =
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
  const cutoff: vscode.QuickPickItem = {
    label: "Daily API-request counts start",
    description: API_REQUESTS_CUTOFF_DATE,
    detail: "Earlier days in the window report 0 requests.",
  };
  const creditsCutoff: vscode.QuickPickItem = {
    label: "Credits billing starts",
    description: CREDITS_CUTOFF_DATE,
    detail: `Per-model credits are reported from this date; cached input tokens from ${CACHED_TOKENS_CUTOFF_DATE}.`,
  };
  return [header, allTime, ...creditRows, ...windowRow, ...rows, cutoff, creditsCutoff, ...errorRow];
}

/** Plan-credit rows for the account QuickPick; empty on accounts not billed in credits. */
function creditsItems(credits: UsageCredits | undefined): vscode.QuickPickItem[] {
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
  const items: vscode.QuickPickItem[] = [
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

const SHOW_USAGE_ACTION = "Show Usage";

/** One warning per threshold crossing; "Show Usage" opens the account-usage QuickPick. */
async function warnLowCredits(remaining: RemainingCredits): Promise<void> {
  const percent = formatPercent(Math.round(remaining.percent * 10) / 10);
  const choice = await vscode.window.showWarningMessage(
    `NaN Builders: only ${percent}% of your plan credits remain ` +
      `(${formatCredits(remaining.remaining)} of ${formatCredits(remaining.allowance)}). ` +
      `Agent requests fail once the allowance is used up.`,
    SHOW_USAGE_ACTION,
  );
  if (choice === SHOW_USAGE_ACTION) {
    await vscode.commands.executeCommand(PUBLIC_COMMANDS.showUsage);
  }
}

/** Bridges the export flow to the real VS Code dialogs and file system. */
function exportHost(provider: NanChatModelProvider): ConversationExportHost {
  return {
    getLatestConversation: () => provider.getLatestConversation(),
    // The empty state names the setting instead of telling a user who has been
    // chatting to "start a chat first" (#551).
    recordingEnabled: () =>
      vscode.workspace.getConfiguration("nanBuilders").get<boolean>("recordConversations", true) !== false,
    enableRecording: async () => {
      await vscode.workspace
        .getConfiguration("nanBuilders")
        .update("recordConversations", true, vscode.ConfigurationTarget.Global);
    },
    showSaveDialog: (dialog) =>
      vscode.window.showSaveDialog({
        defaultUri: vscode.Uri.file(dialog.defaultFileName),
        filters: { [dialog.filterName]: [dialog.extension] },
        saveLabel: dialog.saveLabel,
      }),
    writeFile: (uri, data) => vscode.workspace.fs.writeFile(uri, data),
    showWarningMessage: (message, ...actions) => vscode.window.showWarningMessage(message, ...actions),
    showInformationMessage: (message) => vscode.window.showInformationMessage(message),
  };
}

import { errorMessage, isAbortError } from "./errors";
export function deactivate(): Thenable<void> {
  // Diagnostics are buffered (#525): return the flush so VS Code waits for the
  // last events to reach disk instead of shutting the host down under them.
  return flushDiagnostics();
}
/** Posix form of a path for case-insensitive comparisons and display. */
function toPosixPath(filePath: string): string {
  return filePath.replace(/\\/g, "/");
}

/**
 * True when `filePath` (posix) lives under `root`. Absolute roots must be a
 * path prefix; relative roots match that path segment anywhere.
 */
function isUnderDirectory(filePath: string, root: string): boolean {
  const normalizedPath = filePath.toLowerCase();
  const normalizedRoot = root.toLowerCase().replace(/\/+$/, "");
  if (!normalizedRoot) {
    return true;
  }
  if (normalizedRoot.startsWith("/") || /^[a-z]:\//i.test(normalizedRoot)) {
    return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`);
  }
  return normalizedPath.includes(`/${normalizedRoot}/`);
}

/**
 * Lists Markdown files for the exported-conversation search (issues #417,
 * #433): `workspace.findFiles` with the all-Markdown glob, narrowed to
 * `nanBuilders.exportDirectory` when configured. File names are never
 * assumed; only the `.md` extension is. Each file is read through
 * {@link indexExportedConversations} with a per-file byte cap and a
 * cancellation predicate, so a cancelled search aborts cleanly and large
 * exports are never fully pulled into memory.
 */
async function findExportedConversationFiles(
  isCancelled: () => boolean,
  capBytes: number,
): Promise<{ file: ExportedConversationFile; uri: vscode.Uri }[]> {
  const exportDirectory = toPosixPath(
    vscode.workspace.getConfiguration("nanBuilders").get<string>("exportDirectory", "").trim(),
  );
  const uris = await vscode.workspace.findFiles("**/*.md");
  const uriByPath = new Map<string, vscode.Uri>();
  const paths: string[] = [];
  for (const uri of uris) {
    const posixPath = toPosixPath(uri.fsPath);
    if (exportDirectory && !isUnderDirectory(posixPath, exportDirectory)) {
      continue;
    }
    uriByPath.set(posixPath, uri);
    paths.push(posixPath);
  }
  const files = await indexExportedConversations(
    {
      listMarkdownFiles: async () => paths,
      readBounded: readFileBounded,
      isCancelled,
    },
    { capBytes },
  );
  return files.map((file) => ({ file, uri: uriByPath.get(file.path)! }));
}

/**
 * "NaN Builders: Search Exported Conversations": Quick Pick over the Markdown
 * files under the configured export directory, filterable live by text and
 * file name; selecting a row opens it with vscode.open. Indexing runs behind
 * a cancellable progress notification (issue #433): cancelling aborts the
 * search cleanly and per-file reads stay under `nanBuilders.exportSearchFileCapKb`.
 */
async function searchExportedConversations(): Promise<void> {
  const capKb = vscode.workspace.getConfiguration("nanBuilders").get<number>("exportSearchFileCapKb", 64);
  const { capBytes, clamped, configuredKb } = resolveExportSearchCapBytes(capKb);
  if (clamped) {
    // Issue #451: the setting documents a 1-10240 clamp; log when an
    // out-of-range value is silently replaced by the default.
    void vscode.window.showWarningMessage(
      `NaN Builders: nanBuilders.exportSearchFileCapKb is ${configuredKb}, outside the supported ` +
        `${EXPORTED_CONVERSATION_READ_CAP_MIN_KB}-${EXPORTED_CONVERSATION_READ_CAP_MAX_KB} range; ` +
        "using the 64 KB default.",
    );
  }
  let entries: { file: ExportedConversationFile; uri: vscode.Uri }[];
  try {
    entries = await vscode.window.withProgress(
      {
        location: vscode.ProgressLocation.Notification,
        title: "NaN Builders: searching exported conversations",
        cancellable: true,
      },
      async (_progress, token) => findExportedConversationFiles(() => token.isCancellationRequested, capBytes),
    );
  } catch (error) {
    if (isExportSearchCancelled(error)) {
      return;
    }
    throw error;
  }
  if (entries.length === 0) {
    const target =
      vscode.workspace.getConfiguration("nanBuilders").get<string>("exportDirectory", "").trim() || "the workspace";
    void vscode.window.showWarningMessage(
      `NaN Builders: no exported Markdown conversations found under ${target}. ` +
        "Export a conversation first, or adjust the nanBuilders.exportDirectory setting.",
    );
    return;
  }
  const picker = vscode.window.createQuickPick<ExportedConversationPickItem>();
  picker.title = "Search exported conversations";
  const update = (query: string): void => {
    const matches = filterExportedConversations(
      entries.map((entry) => entry.file),
      query,
    );
    picker.items = buildExportedConversationPickItems(matches);
    picker.placeholder = matches.length === 0 ? "No exported conversations match." : "Filter by text or file name.";
  };
  picker.onDidChangeValue(update);
  update("");
  picker.onDidAccept(() => {
    const selected = picker.selectedItems[0];
    if (!selected) {
      return;
    }
    picker.hide();
    const entry = entries.find((candidate) => candidate.file.path === selected.path);
    if (entry) {
      void vscode.commands.executeCommand("vscode.open", entry.uri);
    }
  });
  picker.onDidHide(() => picker.dispose());
  picker.show();
}
