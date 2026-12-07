/**
 * Bounds a fetch without taking ownership of the caller's signal (#520).
 *
 * Chat requests already bound themselves with {@link ChatTimeoutController};
 * model discovery and inline completion had no deadline at all, so a gateway
 * that accepted the connection and then stalled could hold the model picker or
 * a per-key queue slot open forever.
 */

export class DeadlineExceededError extends Error {
  constructor(
    readonly label: string,
    readonly milliseconds: number,
  ) {
    super(`${label} timed out after ${(milliseconds / 1000).toFixed(1)}s`);
    this.name = "DeadlineExceededError";
  }
}

export interface BoundedSignal {
  /** Aborts when the caller cancels or when the deadline fires. */
  readonly signal: AbortSignal;
  /** True only when the deadline fired, so callers can tell it from a cancel. */
  timedOut(): boolean;
  dispose(): void;
}

export function withDeadline(
  signal: AbortSignal | undefined,
  milliseconds: number,
  label: string,
): BoundedSignal {
  const controller = new AbortController();
  let fired = false;
  const forward = (): void => controller.abort(signal?.reason);
  if (signal?.aborted) {
    controller.abort(signal.reason);
  } else {
    signal?.addEventListener("abort", forward, { once: true });
  }
  const timer = setTimeout(
    () => {
      fired = true;
      controller.abort(new DeadlineExceededError(label, milliseconds));
    },
    Math.max(1, milliseconds),
  );
  // Never keep the extension host alive just for a pending deadline.
  (timer as { unref?: () => void }).unref?.();
  return {
    signal: controller.signal,
    timedOut: () => fired,
    dispose: () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", forward);
    },
  };
}

/** Seconds → milliseconds for {@link withDeadline}, clamped to a usable range. */
export function timeoutMilliseconds(seconds: number | undefined, fallbackSeconds: number): number {
  const value = typeof seconds === "number" && Number.isFinite(seconds) && seconds > 0 ? seconds : fallbackSeconds;
  return Math.max(1, Math.round(value * 1000));
}
