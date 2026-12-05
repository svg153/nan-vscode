/**
 * Pure command logic for "NaN Builders: Clear Local Usage History" (#208).
 *
 * The VS Code wiring lives in extension.ts; this module keeps the decision
 * flow testable without a running extension host: empty-history guard, modal
 * confirmation, and success/failure reporting.
 */

export type ClearUsageOutcome = "cleared" | "cancelled" | "empty" | "failed";

export interface ClearUsageDeps {
  /** True when there is stored local history worth clearing. */
  hasHistory(): boolean;
  /** Clears history and session counters; resolves false when persistence failed. */
  clearHistory(): Promise<boolean>;
  /** Resolves true only when the user explicitly confirmed the destructive action. */
  confirmClear(): Promise<boolean>;
  report(message: string): void;
  reportError(message: string): void;
}

export async function clearLocalUsageHistory(deps: ClearUsageDeps): Promise<ClearUsageOutcome> {
  if (!deps.hasHistory()) {
    deps.report("There is no NaN Builders local usage history to clear.");
    return "empty";
  }
  if (!(await deps.confirmClear())) {
    return "cancelled";
  }
  if (await deps.clearHistory()) {
    deps.report("NaN Builders local usage history cleared.");
    return "cleared";
  }
  deps.reportError("Could not clear NaN Builders local usage history from VS Code storage.");
  return "failed";
}