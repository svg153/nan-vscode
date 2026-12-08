import assert from "node:assert/strict";
import test from "node:test";
import { COST_UNKNOWN, describeCost, estimateCost, formatCost, resolvePrice } from "../src/costEstimate";

test("resolvePrice rejects a missing or invalid half (#554)", () => {
  assert.equal(resolvePrice(undefined, 15), undefined);
  assert.equal(resolvePrice(3, undefined), undefined);
  assert.equal(resolvePrice(-1, 15), undefined);
  assert.equal(resolvePrice(Number.NaN, 15), undefined);
  assert.equal(resolvePrice(0, 0), undefined, "an all-zero price is treated as unset");
  assert.deepEqual(resolvePrice(3, 15), { inputPer1M: 3, outputPer1M: 15 });
});

test("estimateCost weights prompt and completion tokens separately (#554)", () => {
  assert.equal(estimateCost({ promptTokens: 0, completionTokens: 0 }, undefined), undefined);
  // 1M prompt at $3 plus 1M completion at $15.
  assert.equal(
    estimateCost({ promptTokens: 1_000_000, completionTokens: 1_000_000 }, { inputPer1M: 3, outputPer1M: 15 }),
    18,
  );
  assert.equal(
    estimateCost({ promptTokens: 2_000_000, completionTokens: 0 }, { inputPer1M: 3, outputPer1M: 15 }),
    6,
  );
});

test("estimateCost clamps negative token counts (#554)", () => {
  assert.equal(
    estimateCost({ promptTokens: -100, completionTokens: 0 }, { inputPer1M: 3, outputPer1M: 15 }),
    0,
  );
});

test("formatCost keeps single-turn precision and never shows a false zero (#554)", () => {
  assert.equal(formatCost(undefined), COST_UNKNOWN);
  assert.equal(formatCost(0), "$0.00");
  assert.equal(formatCost(0.0042), "$0.0042");
  assert.equal(formatCost(0.5), "$0.50");
  assert.equal(formatCost(0.00001), "<$0.0001");
});

test("describeCost says what to configure when no price is known (#554)", () => {
  const unknown = describeCost({ promptTokens: 10, completionTokens: 5 }, undefined);
  assert.match(unknown, /cost unknown/);
  assert.match(unknown, /costPer1MInput/);

  const known = describeCost({ promptTokens: 1_000_000, completionTokens: 0 }, { inputPer1M: 3, outputPer1M: 15 });
  assert.match(known, /~\$3\.00 estimated/);
  assert.equal(known.includes("unknown"), false);
});
test("a sub-cent amount that rounds to a cent uses the cent form (#621)", () => {
  // 0.00995 used to print "$0.0100" while 0.01 printed "$0.01".
  assert.equal(formatCost(0.00995), "$0.01");
  assert.equal(formatCost(0.01), "$0.01");
  // Amounts that stay sub-cent keep four decimals.
  assert.equal(formatCost(0.0042), "$0.0042");
  assert.equal(formatCost(0.00001), "<$0.0001");
});