import assert from "node:assert/strict";
import test from "node:test";
import { safeCount, sanitizeUsage } from "../src/openai/usageCounts";

test("a conforming usage payload survives unchanged (#607)", () => {
  assert.deepEqual(
    sanitizeUsage({ prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 }),
    { prompt_tokens: 12, completion_tokens: 3, total_tokens: 15 },
  );
});

test("string and null counts are dropped instead of concatenated (#607)", () => {
  // The exact shape that used to produce "01234" or NaN downstream.
  assert.equal(sanitizeUsage({ prompt_tokens: "1234", completion_tokens: null }), undefined);
  assert.deepEqual(sanitizeUsage({ prompt_tokens: "1234", completion_tokens: 5 }), {
    completion_tokens: 5,
  });
});

test("non-finite, negative and fractional counts never reach a counter (#607)", () => {
  assert.equal(sanitizeUsage({ prompt_tokens: Number.NaN }), undefined);
  assert.equal(sanitizeUsage({ prompt_tokens: Number.POSITIVE_INFINITY }), undefined);
  assert.equal(sanitizeUsage({ prompt_tokens: -5 }), undefined);
  assert.deepEqual(sanitizeUsage({ prompt_tokens: 12.9 }), { prompt_tokens: 12 });
});

test("counts are capped at the safe-integer range (#607)", () => {
  assert.deepEqual(sanitizeUsage({ prompt_tokens: Number.MAX_SAFE_INTEGER + 10_000 }), {
    prompt_tokens: Number.MAX_SAFE_INTEGER,
  });
});

test("only true flags are preserved (#607)", () => {
  assert.deepEqual(
    sanitizeUsage({
      prompt_tokens: 1,
      estimated: true,
      billed: "yes",
      nan_truncation: 0,
    }),
    { prompt_tokens: 1, estimated: true },
  );
});

test("a non-object usage payload is rejected (#607)", () => {
  for (const value of [undefined, null, "usage", 42, []]) {
    assert.equal(sanitizeUsage(value), undefined);
  }
});

test("safeCount clamps anything unusable to zero (#607)", () => {
  assert.equal(safeCount(undefined), 0);
  assert.equal(safeCount("12"), 0);
  assert.equal(safeCount(Number.NaN), 0);
  assert.equal(safeCount(-1), 0);
  assert.equal(safeCount(7.8), 7);
});
