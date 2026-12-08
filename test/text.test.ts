import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeUpstreamText } from "../src/text";

const MAX = 500;

test("control characters are flattened (#619)", () => {
  assert.equal(sanitizeUpstreamText("a\nb\tc\u0000d\u007f", MAX), "a b c d");
});

test("the credential shapes this repository redacts are masked (#619)", () => {
  // Built at runtime so no realistic token literal lives in the repository.
  const cases = [
    "sk-" + "a".repeat(20),
    "ghp_" + "b".repeat(24),
    "github_pat_" + "c".repeat(24),
    "glpat-" + "d".repeat(20),
    "xoxb-" + "0".repeat(12),
    "AIza" + "e".repeat(24),
    "Bearer " + "f".repeat(20),
  ];
  for (const secret of cases) {
    const sanitized = sanitizeUpstreamText(`upstream said: ${secret} was rejected`, MAX);
    assert.equal(sanitized.includes(secret), false, `unmasked: ${secret.slice(0, 6)}…`);
    assert.match(sanitized, /\*\*\*\*\*\*/);
  }
});

test("a plain word is left alone, so messages stay readable (#619)", () => {
  assert.equal(sanitizeUpstreamText("rate limit exceeded", MAX), "rate limit exceeded");
  // A short dotted token is not a credential shape.
  assert.equal(sanitizeUpstreamText("max-tokens=64", MAX), "max-tokens=64");
});

test("the codicon opener is broken so it renders literally (#619)", () => {
  // The status bar and quick picks render $(name) as a theme icon.
  assert.equal(sanitizeUpstreamText("model $(zap) failed", MAX), "model $ (zap) failed");
  assert.equal(sanitizeUpstreamText("$(checkmark) current", MAX).includes("$("), false);
});

test("a secret that straddles the length cap is still masked (#619)", () => {
  const secret = "sk-" + "a".repeat(40);
  // The cap applies after redaction, so truncation cannot expose a partial key.
  const sanitized = sanitizeUpstreamText(`prefix ${secret} suffix`, 12);
  assert.equal(sanitized.includes("sk-"), false);
});
