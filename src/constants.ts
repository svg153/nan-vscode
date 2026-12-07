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
  showAuditEvents: "nanBuilders.showAuditEvents",
  exportDiagnosticsBundle: "nanBuilders.exportDiagnosticsBundle",
  exportConversation: "nanBuilders.exportConversation",
  exportConversationHtml: "nanBuilders.exportConversationHtml",
  exportConversationJsonl: "nanBuilders.exportConversationJsonl",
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
