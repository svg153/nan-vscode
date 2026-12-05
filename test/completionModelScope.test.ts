import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

test("completionModel is machine-scoped so untrusted workspaces cannot pin the completion model", () => {
  const packageJson = JSON.parse(readFileSync(resolve(__dirname, "../../package.json"), "utf8")) as {
    contributes?: {
      configuration?: {
        properties?: Record<string, { scope?: string }>;
      };
    };
  };
  assert.equal(packageJson.contributes?.configuration?.properties?.["nanBuilders.completionModel"]?.scope, "machine");
});