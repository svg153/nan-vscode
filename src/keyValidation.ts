/**
 * Outcome classification for "Manage Provider" key validation (#596).
 *
 * Validating a key is a live `GET /models`. Both call sites used to await it
 * with no progress indication, so the picker looked frozen for the whole
 * connect timeout, and they classified failures with two near-identical
 * `catch` blocks. The classification lives here so the four outcomes are
 * covered by tests instead of by reading two copies of the same `if` chain.
 */

/** Progress title, shared by both validation entry points. */
export const VALIDATION_PROGRESS_TITLE = "NaN Builders: validating the API key";

export type KeyValidationOutcome =
  | { status: "valid"; count: number }
  /** The user cancelled the progress notification: no message, no retry. */
  | { status: "cancelled" }
  /** The endpoint is not approved for the stored key; the key itself is fine. */
  | { status: "consent-denied" }
  | { status: "failed"; message: string };

export interface ValidationErrorPredicates {
  /** True for `HttpEndpointConsentDeniedError`. */
  isConsentDenied(error: unknown): boolean;
  /** True for caller cancellation and timeouts (`isAbortError`). */
  isCancelled(error: unknown): boolean;
  /** Sanitized message for the user. */
  message(error: unknown): string;
}

/**
 * A cancelled validation must stay silent, and a consent denial must not be
 * reported as a bad key. Everything else surfaces its sanitized message.
 */
export function classifyValidationError(
  error: unknown,
  predicates: ValidationErrorPredicates,
): KeyValidationOutcome {
  if (predicates.isConsentDenied(error)) {
    return { status: "consent-denied" };
  }
  if (predicates.isCancelled(error)) {
    return { status: "cancelled" };
  }
  return { status: "failed", message: predicates.message(error) };
}
