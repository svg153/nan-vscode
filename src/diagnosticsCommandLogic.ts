/**
 * Pure decision logic for the diagnostics commands (issue #239): the flow of
 * Show Diagnostics / Copy Diagnostics Report (build → present, with the
 * channel fallback and the exact failure messages), expressed against an
 * injected effect interface instead of `vscode`.
 */
import { errorMessage } from "./errors";
import { DIAGNOSTICS_COPIED_MESSAGE } from "./providerDiagnostics";

/** Vendor-conflict detection only runs when the extension published models. */
export function shouldDetectVendorConflict(ownIds: readonly string[] | undefined): boolean {
  return ownIds !== undefined && ownIds.length > 0;
}

/** Error text when reading the host model list fails inside diagnostics. */
export function formatHostModelReadFailure(detail: string): string {
  return `NaN Builders diagnostics failed to read the host model list: ${detail}`;
}

/** Error text when reading the stored secret-key list fails inside diagnostics. */
export function formatSecretListReadFailure(detail: string): string {
  return `NaN Builders diagnostics failed to read the stored key list: ${detail}`;
}

/** Error text when report building itself fails. */
export function formatReportBuildFailure(detail: string): string {
  return `NaN Builders diagnostics failed to build the report: ${detail}`;
}

/** Error text when writing the report to the clipboard fails. */
export function formatCopyFailure(detail: string): string {
  return `NaN Builders could not copy the diagnostics report: ${detail}`;
}

export interface ShowDiagnosticsDeps {
  /** Builds the Markdown report; throws the user-facing error text on failure. */
  buildReport(): Promise<string>;
  /** Opens the report as a Markdown document; throws when that is unavailable. */
  showAsDocument(markdown: string): Promise<void>;
  /** Fallback presentation: append to the output channel and reveal it. */
  showInChannel(markdown: string): void;
  showError(message: string): void;
}

/** Show Diagnostics flow: report errors surface as errors; a failed document
 * open falls back to the output channel. */
export async function runShowDiagnostics(deps: ShowDiagnosticsDeps): Promise<void> {
  let markdown: string;
  try {
    markdown = await deps.buildReport();
  } catch (error) {
    deps.showError(errorMessage(error));
    return;
  }

  try {
    await deps.showAsDocument(markdown);
  } catch {
    deps.showInChannel(markdown);
  }
}

export interface CopyDiagnosticsDeps {
  /** Builds the raw report; throws the user-facing error text on failure. */
  buildReport(): Promise<string>;
  /** Transforms the report into clipboard text. */
  formatReport(report: string): string;
  copyToClipboard(text: string): Promise<void>;
  showError(message: string): void;
  showCopied(): void;
}

/** Copy Diagnostics flow: build + format, copy, then confirm. Clipboard
 * failures surface with the specific copy-failure message. */
export async function runCopyDiagnostics(deps: CopyDiagnosticsDeps): Promise<void> {
  let report: string;
  try {
    report = deps.formatReport(await deps.buildReport());
  } catch (error) {
    deps.showError(errorMessage(error));
    return;
  }

  try {
    await deps.copyToClipboard(report);
  } catch (error) {
    deps.showError(formatCopyFailure(errorMessage(error)));
    return;
  }
  deps.showCopied();
}

export { DIAGNOSTICS_COPIED_MESSAGE };
