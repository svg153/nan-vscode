import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

/**
 * Packaging guard (#591): `npm run package` shipped 1,870 files (21.69 MB) of
 * `.software-factory/` transcripts because `.vscodeignore` never listed it.
 * These assertions fail loudly instead of silently publishing internal work
 * orders again.
 */
const root = resolve(__dirname, "../..");
const ignoreLines = readFileSync(resolve(root, ".vscodeignore"), "utf8")
  .split(/\r?\n/)
  .map((line) => line.trim())
  .filter((line) => line.length > 0 && !line.startsWith("#"));

function ignores(pattern: string): boolean {
  return ignoreLines.includes(pattern);
}

test("operational directories stay out of the VSIX (#591)", () => {
  for (const pattern of [
    ".software-factory/**",
    ".github/**",
    ".codex/**",
    "docs/**",
    "scripts/**",
    "src/**",
    "test/**",
    "out/test/**",
    "coverage/**",
  ]) {
    assert.ok(ignores(pattern), `.vscodeignore must contain ${pattern}`);
  }
});

test("a committed VSIX is never packaged into the next VSIX (#591)", () => {
  assert.ok(ignores("*.vsix"), ".vscodeignore must contain *.vsix");
});

test("the runtime set is still packaged (#591)", () => {
  // Ignoring too much silently produces a broken extension, so pin the
  // directories the extension actually loads at runtime.
  for (const pattern of ["out/**", "media/**", "walkthrough/**", "package.json"]) {
    assert.equal(ignores(pattern), false, `.vscodeignore must not contain ${pattern}`);
  }
  assert.equal(
    ignoreLines.some((line) => line === "out/**" || line === "out"),
    false,
    "ignoring all of out/ would ship no compiled code",
  );
});
