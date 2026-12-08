import assert from "node:assert/strict";
import test from "node:test";
import { capabilityBadges, compactTokens } from "../src/modelBadges";

test("capability badges name only what the model actually declares", () => {
  // Unknown facts contribute nothing: a model without metadata must never show
  // an invented capability.
  assert.deepEqual(capabilityBadges({}), []);
  assert.deepEqual(capabilityBadges({ contextWindow: Number.NaN }), []);
  assert.deepEqual(capabilityBadges({ contextWindow: 0 }), []);
  assert.deepEqual(
    capabilityBadges({ contextWindow: 272_144, toolCalling: true, imageInput: true, largerModel: true }),
    ["272.1K ctx", "tools", "vision", "costlier"],
  );
  // An explicit false is not a badge either.
  assert.deepEqual(capabilityBadges({ toolCalling: false, imageInput: false }), []);
});

test("compactTokens keeps small windows exact and compacts large ones", () => {
  assert.equal(compactTokens(999), "999");
  assert.equal(compactTokens(1_500), "1.5K");
  assert.equal(compactTokens(272_144), "272.1K");
  assert.equal(compactTokens(2_000_000), "2M");
  // Negative and non-finite input clamps instead of rendering a wrong size.
  assert.equal(compactTokens(-5), "0");
  assert.equal(compactTokens(Number.NaN), "0");
});

test("the badge formatter promotes to M at the boundary (#621)", () => {
  // 999_950 used to render "1000K", a four-digit magnitude next to a "1M"
  // value in the same row.
  assert.equal(compactTokens(999_950), "1M");
  assert.equal(compactTokens(999_999), "1M");
  assert.equal(compactTokens(999_000), "999K");
});
