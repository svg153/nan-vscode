/** Generic notification actions (#599). */
export const RETRY_ACTION = "Retry";

/**
 * Contributed walkthrough id. Must stay equal to `contributes.walkthroughs[0].id`
 * in package.json; test/walkthrough.test.ts fails otherwise.
 */
export const GETTING_STARTED_WALKTHROUGH = "nanBuilders.getStarted";

/** `publisher.name`, only used when the extension is missing from the registry. */
export const DEFAULT_EXTENSION_ID = "svg153.nan-builders-vscode";

/** Action offered by the no-key warnings so a first run has somewhere to go (#548). */
export const OPEN_WALKTHROUGH_ACTION = "Get Started";

/**
 * Status-bar text while no API key is stored. A bare `NaN` reads as a broken
 * number rather than "setup required", so the unconfigured state names the
 * problem instead (#548).
 */
export const UNCONFIGURED_STATUS_TEXT = "$(warning) NaN not set up";

/**
 * `workbench.action.openWalkthrough` resolves `<extension id>#<walkthrough id>`.
 * A bare walkthrough id does not resolve, so the extension id is required.
 */
export function walkthroughTarget(extensionId: string): string {
  return `${extensionId}#${GETTING_STARTED_WALKTHROUGH}`;
}
export const PROVIDER_VENDOR = "nan-builders";
export const SECRET_API_KEY = "nanBuilders.apiKey";
/**
 * Single source of truth for the commands the extension exposes in the command
 * palette. Every entry must also appear in `contributes.commands` and declare
 * an `onCommand:<id>` activation event in package.json; the guard in
 * test/publicCommandsGuard.test.ts fails the build when either side drifts.
 */
export const PUBLIC_COMMANDS = {
  manage: "nanBuilders.manage",
  refreshModels: "nanBuilders.refreshModels",
  setReasoningEffort: "nanBuilders.setReasoningEffort",
  setCompletionModel: "nanBuilders.setCompletionModel",
  switchProfile: "nanBuilders.switchProfile",
  showUsage: "nanBuilders.showUsage",
  showModels: "nanBuilders.showModels",
  testConnection: "nanBuilders.testConnection",
  showDiagnostics: "nanBuilders.showDiagnostics",
  copyDiagnostics: "nanBuilders.copyDiagnostics",
  showProfiling: "nanBuilders.showProfiling",
  resetProfiler: "nanBuilders.resetProfiler",
  showAuditEvents: "nanBuilders.showAuditEvents",
  exportDiagnosticsBundle: "nanBuilders.exportDiagnosticsBundle",
  exportConversation: "nanBuilders.exportConversation",
  exportConversationHtml: "nanBuilders.exportConversationHtml",
  exportConversationJsonl: "nanBuilders.exportConversationJsonl",
  toggleInlineCompletions: "nanBuilders.toggleInlineCompletions",
  searchExportedConversations: "nanBuilders.searchExportedConversations",
  showStatus: "nanBuilders.showStatus",
  insertPromptTemplate: "nanBuilders.insertPromptTemplate",
} as const;

/**
 * Contributed title for every public command, without its category prefix.
 * Kept beside PUBLIC_COMMANDS so a command cannot be documented by raw id
 * alone (the Command Palette does not match ids), and so the in-chat help
 * cannot silently omit a command. test/publicCommandsGuard.test.ts checks
 * every entry against contributes.commands in package.json.
 */
export const COMMAND_TITLES: Record<keyof typeof PUBLIC_COMMANDS, string> = {
  manage: "Manage Provider",
  refreshModels: "Refresh Models",
  setReasoningEffort: "Set Model Reasoning Effort",
  setCompletionModel: "Set Inline Completion Model",
  switchProfile: "Switch Active Profile",
  showUsage: "Show Usage",
  showModels: "Show Available Models",
  testConnection: "Test Connection",
  showDiagnostics: "Show Diagnostics",
  copyDiagnostics: "Copy Diagnostics Report",
  showProfiling: "Show Profiling",
  resetProfiler: "Reset Profiling Data",
  showAuditEvents: "Show Audit Events",
  exportDiagnosticsBundle: "Export Sanitized Diagnostics Bundle",
  exportConversation: "Export Conversation as Markdown",
  exportConversationHtml: "Export Conversation as HTML",
  exportConversationJsonl: "Export Conversation as JSON Lines",
  toggleInlineCompletions: "Toggle Inline Completions",
  searchExportedConversations: "Search Exported Conversations",
  showStatus: "Show Provider Status",
  insertPromptTemplate: "Insert Prompt Template",
} as const;

export const DEFAULT_API_BASE_URL = "https://api.nan.builders/v1";
export const NAN_DASHBOARD_URL = "https://cloud.nan.builders";
export const NAN_DOCS_URL = "https://nan.builders/docs";
/** NaN Cloud is hash-routed: this deep link opens Settings → API Keys directly. */
export const NAN_API_KEYS_URL = "https://cloud.nan.builders/#settings-api-keys";
/** Model catalogue with context windows, limits and per-1M-token prices. */
export const NAN_MODELS_DOCS_URL = "https://nan.builders/docs/models";
/** Same hash-routed Settings page as the API-keys link: plan, credit packs and billing. */
export const NAN_BILLING_URL = "https://cloud.nan.builders/#settings-billing";
/** Credits-per-1M-token page the model docs link to for every chat model. */
export const NAN_TOKEN_PRICING_URL = "https://cloud.nan.builders/tokens";
