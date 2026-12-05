import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

test("lint script covers the Copilot App plugin sources", () => {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  const lint = manifest.scripts?.lint ?? "";
  assert.match(
    lint,
    /com\.github\.copilot/,
    "lint script must include the plugin directory so CI lints plugin code",
  );
});

test("lint script paths still exist", () => {
  const manifest = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8")) as {
    scripts?: Record<string, string>;
  };
  const lint = manifest.scripts?.lint ?? "";
  const targets = lint.replace(/^oxlint\s+/, "").split(/\s+/).filter(Boolean);
  assert.ok(targets.length >= 2, "lint script should name oxlint targets");
  for (const target of targets) {
    assert.ok(
      existsSync(resolve(__dirname, "../..", target)),
      `lint target "${target}" must exist in the repository`,
    );
  }
});