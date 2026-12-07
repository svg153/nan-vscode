import assert from "node:assert/strict";
import test from "node:test";
import { errorMessage, isAbortError } from "../src/errors";
import { utcDate } from "../src/usageHistory";

test("isAbortError recognises caller cancellations (#523)", () => {
  assert.equal(isAbortError(new DOMException("aborted", "AbortError")), true);
  assert.equal(isAbortError(Object.assign(new Error("aborted"), { name: "AbortError" })), true);
});

test("isAbortError also recognises timeouts, which the old copies missed (#523)", () => {
  const timeout = Object.assign(new Error("timed out"), { name: "TimeoutError" });
  const deadline = Object.assign(new Error("deadline"), { name: "DeadlineExceededError" });

  assert.equal(isAbortError(timeout), true);
  assert.equal(isAbortError(deadline), true);
});

test("isAbortError rejects unrelated errors and non-errors (#523)", () => {
  assert.equal(isAbortError(new Error("boom")), false);
  assert.equal(isAbortError(undefined), false);
  assert.equal(isAbortError("AbortError"), false);
});

test("errorMessage prefers the message and stringifies anything else (#523)", () => {
  assert.equal(errorMessage(new Error("boom")), "boom");
  assert.equal(errorMessage("plain"), "plain");
  assert.equal(errorMessage(42), "42");
});

test("utcDate returns a stable UTC calendar date (#523)", () => {
  assert.match(utcDate(), /^\d{4}-\d{2}-\d{2}$/);
});
