import assert from "node:assert/strict";
import test from "node:test";
import { DeadlineExceededError, timeoutMilliseconds, withDeadline } from "../src/deadline";

test("withDeadline aborts the child signal when the deadline fires", async () => {
  const bounded = withDeadline(new AbortController().signal, 5, "Test call");
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(bounded.timedOut(), true);
  assert.equal(bounded.signal.aborted, true);
  assert.ok(bounded.signal.reason instanceof DeadlineExceededError);
  bounded.dispose();
});

test("withDeadline forwards a caller abort and never reports a timeout", async () => {
  const caller = new AbortController();
  const bounded = withDeadline(caller.signal, 10_000, "Test call");
  caller.abort(new Error("user cancelled"));

  assert.equal(bounded.signal.aborted, true);
  assert.equal(bounded.timedOut(), false);
  bounded.dispose();
});

test("withDeadline does not fire after dispose", async () => {
  const bounded = withDeadline(undefined, 5, "Test call");
  bounded.dispose();
  await new Promise((resolve) => setTimeout(resolve, 30));

  assert.equal(bounded.timedOut(), false);
  assert.equal(bounded.signal.aborted, false);
});

test("withDeadline starts aborted when the caller signal is already aborted", () => {
  const caller = new AbortController();
  caller.abort();
  const bounded = withDeadline(caller.signal, 10_000, "Test call");

  assert.equal(bounded.signal.aborted, true);
  assert.equal(bounded.timedOut(), false);
  bounded.dispose();
});

test("timeoutMilliseconds converts seconds and clamps bad input", () => {
  assert.equal(timeoutMilliseconds(20, 5), 20_000);
  assert.equal(timeoutMilliseconds(0.005, 5), 5);
  assert.equal(timeoutMilliseconds(0, 5), 5_000);
  assert.equal(timeoutMilliseconds(Number.NaN, 5), 5_000);
  assert.equal(timeoutMilliseconds(undefined, 20), 20_000);
});
