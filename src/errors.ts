/**
 * Shared error helpers (#523). `isAbortError` had drifted into four copies, of
 * which only one recognised timeouts, so a provider timeout could be reported
 * as a generic failure on the paths that used the shallow copy.
 */

/** True for a caller cancellation *and* for a timeout/abort-derived error. */
export function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) {
    return false;
  }
  return (
    error.name === "AbortError" ||
    error.name === "TimeoutError" ||
    error.name === "DeadlineExceededError" ||
    error.name === "RequestTimeoutError"
  );
}

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
