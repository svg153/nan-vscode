import assert from "node:assert/strict";
import { test } from "node:test";

import { createRequire } from "node:module";

// Tests compile to out/test/, so resolve the script relative to the repo root
// (same convention as mergePlan.test.ts) instead of a plain relative require.
const { parseVersions, verifyMarketplaceVersion } = createRequire(__filename)(
  "../../scripts/verify-marketplace-publication.cjs",
) as { parseVersions: (payload: unknown) => string[]; verifyMarketplaceVersion: (options: Record<string, unknown>) => Promise<{ attempts: number; visibleVersions: string[] }> };

const galleryResponse = (versions: string[]) => ({
  ok: true,
  status: 200,
  json: async () => ({
    results: [{ extensions: [{ versions: versions.map((version) => ({ version })) }] }],
  }),
});

test("Marketplace verification parses versions from the Gallery response", () => {
  assert.deepEqual(
    parseVersions({ results: [{ extensions: [{ versions: [{ version: "1.2.3" }, {}] }] }] }),
    ["1.2.3"],
  );
});

test("Marketplace verification succeeds when the expected version is visible", async () => {
  const result = await verifyMarketplaceVersion({
    extensionId: "svg153.nan-builders-vscode",
    expectedVersion: "1.54.1000",
    fetchImpl: async () => galleryResponse(["1.54.1000", "1.54.0"]),
    sleepImpl: async () => assert.fail("Should not wait when the version is visible"),
  });

  assert.equal(result.attempts, 1);
  assert.deepEqual(result.visibleVersions, ["1.54.1000", "1.54.0"]);
});

test("Marketplace verification retries propagation delay before succeeding", async () => {
  let calls = 0;
  let waits = 0;
  const result = await verifyMarketplaceVersion({
    extensionId: "svg153.nan-builders-vscode",
    expectedVersion: "1.54.1",
    attempts: 3,
    delayMs: 1,
    fetchImpl: async () => {
      calls += 1;
      return galleryResponse(calls < 3 ? ["1.54.0"] : ["1.54.1", "1.54.0"]);
    },
    sleepImpl: async () => { waits += 1; },
  });

  assert.equal(result.attempts, 3);
  assert.equal(calls, 3);
  assert.equal(waits, 2);
});

test("Marketplace verification fails with useful diagnostics after bounded retries", async () => {
  await assert.rejects(
    verifyMarketplaceVersion({
      extensionId: "svg153.nan-builders-vscode",
      expectedVersion: "9.9.9",
      attempts: 2,
      delayMs: 1,
      fetchImpl: async () => galleryResponse(["1.54.0"]),
      sleepImpl: async () => {},
    }),
    /did not expose svg153\.nan-builders-vscode@9\.9\.9 after 2 attempts.*1\.54\.0/,
  );
});
