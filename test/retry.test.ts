import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_RETRY_DELAY_MS,
  RETRY_BASE_DELAY_MS,
  resolveMaxRetries,
  retryDelayMs,
  waitForRetry,
} from "../src/retry";

// ── retryDelayMs ──────────────────────────────────────────────────────────────

test("retryDelayMs returns Retry-After value in ms when provided", () => {
  // 3 seconds → 3000ms
  const delay = retryDelayMs({ attempt: 1, retryAfterSeconds: 3 });
  assert.equal(delay, 3000);
});

test("retryDelayMs caps Retry-After at MAX_RETRY_DELAY_MS", () => {
  // 999 seconds would be 999000ms but should be capped
  const delay = retryDelayMs({ attempt: 1, retryAfterSeconds: 999 });
  assert.equal(delay, MAX_RETRY_DELAY_MS);
});

test("retryDelayMs returns 0 for negative Retry-After", () => {
  const delay = retryDelayMs({ attempt: 1, retryAfterSeconds: -5 });
  assert.equal(delay, 0);
});

test("retryDelayMs falls back to base with jitter for non-finite Retry-After", () => {
  // NaN is not finite, should use jitter formula
  const delay = retryDelayMs({ attempt: 1, retryAfterSeconds: NaN, random: () => 0.5 });
  // attempt=1 → step=0, ceiling=min(8000, 500*2^0)=500
  // jitter=0.5 → delay = round(500/2 + 500/2*0.5) = round(250 + 125) = 375
  assert.equal(delay, 375);
});

test("retryDelayMs attempt 1 with random=0 gives half of base", () => {
  const delay = retryDelayMs({ attempt: 1, random: () => 0 });
  // ceiling=500, jitter=0 → round(250 + 0) = 250
  assert.equal(delay, 250);
});

test("retryDelayMs attempt 1 with random=1 gives full base", () => {
  const delay = retryDelayMs({ attempt: 1, random: () => 1 });
  // ceiling=500, jitter=1 → round(250 + 250) = 500
  assert.equal(delay, 500);
});

test("retryDelayMs doubles ceiling per attempt", () => {
  // attempt=2 → step=1, ceiling=min(8000, 500*2^1)=1000
  const delay = retryDelayMs({ attempt: 2, random: () => 1 });
  assert.equal(delay, 1000);
});

test("retryDelayMs caps ceiling at MAX_RETRY_DELAY_MS", () => {
  // attempt=10 → step=9, ceiling=min(8000, 500*2^9=256000)=8000
  const delay = retryDelayMs({ attempt: 10, random: () => 1 });
  assert.equal(delay, MAX_RETRY_DELAY_MS);
});

test("retryDelayMs delay is within [ceiling/2, ceiling] bounds", () => {
  // Use random values across the range
  for (const r of [0, 0.25, 0.5, 0.75, 1]) {
    const delay = retryDelayMs({ attempt: 1, random: () => r });
    assert.ok(delay >= 250 && delay <= 500, `random=${r} delay=${delay} out of [250,500]`);
  }
});

// ── waitForRetry ──────────────────────────────────────────────────────────────

test("waitForRetry resolves after delay when signal not aborted", async () => {
  const controller = new AbortController();
  const start = Date.now();
  await waitForRetry(50, controller.signal);
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 40, `expected >=40ms, got ${elapsed}ms`);
  controller.abort(); // cleanup
});

test("waitForRetry rejects immediately when signal already aborted", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(() => waitForRetry(1000, controller.signal), (err: Error) => {
    assert.equal(err.name, "AbortError");
    return true;
  });
});

test("waitForRetry rejects when signal aborted during wait", async () => {
  const controller = new AbortController();
  const promise = waitForRetry(5000, controller.signal);
  // Abort after a short delay
  setTimeout(() => controller.abort(), 20);
  await assert.rejects(() => promise, (err: Error) => {
    assert.equal(err.name, "AbortError");
    return true;
  });
});

test("waitForRetry preserves abort reason when it is an Error", async () => {
  const controller = new AbortController();
  const customError = new Error("custom cancellation");
  customError.name = "CustomError";
  controller.abort(customError);
  await assert.rejects(() => waitForRetry(100, controller.signal), (err: Error) => {
    assert.equal(err.message, "custom cancellation");
    assert.equal(err.name, "CustomError");
    return true;
  });
});

// ── resolveMaxRetries ─────────────────────────────────────────────────────────

test("resolveMaxRetries returns default for non-number", () => {
  assert.equal(resolveMaxRetries("not a number"), 2);
  assert.equal(resolveMaxRetries(undefined), 2);
  assert.equal(resolveMaxRetries(null), 2);
});

test("resolveMaxRetries clamps to [0, MAX_RETRIES_LIMIT]", () => {
  assert.equal(resolveMaxRetries(-1), 0);
  assert.equal(resolveMaxRetries(0), 0);
  assert.equal(resolveMaxRetries(100), 5);
  assert.equal(resolveMaxRetries(3), 3);
});

test("resolveMaxRetries floors fractional values", () => {
  assert.equal(resolveMaxRetries(2.7), 2);
  assert.equal(resolveMaxRetries(0.9), 0);
});
