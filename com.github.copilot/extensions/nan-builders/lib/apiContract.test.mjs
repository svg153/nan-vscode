import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_BASE_URL, NanError, fetchModels } from "./nan.mjs";
import { UNMETERED_MODELS, quotaCapLabel, unmeteredNote } from "./quota.mjs";

// Shared contract fixture (issue #355): the extension suite (test/apiContract.test.ts)
// validates the same file, so a fixture change must be reflected on both sides.
const fixturePath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../test/fixtures/api-contract.json",
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8"));

function jsonResponse(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

test("contract fixture is versioned and covers the shared HTTP statuses", () => {
  assert.equal(fixture.version, 1);
  assert.deepEqual(
    fixture.httpErrorMapping.map((entry) => entry.status),
    [400, 401, 403, 404, 409, 429, 500],
  );
});

for (const entry of fixture.httpErrorMapping) {
  test(`maps HTTP ${entry.status} to ${entry.pluginKind} on the plugin side`, async () => {
    const original = globalThis.fetch;
    try {
      globalThis.fetch = async () => jsonResponse(entry.status, { error: { message: "contract probe" } });
      await assert.rejects(
        fetchModels({ baseUrl: DEFAULT_BASE_URL, apiKey: "sk-test" }),
        (error) => error instanceof NanError && error.kind === entry.pluginKind && error.status === entry.status,
      );
    } finally {
      globalThis.fetch = original;
    }
  });
}

test("plugin UNMETERED_MODELS matches the shared fixture", () => {
  assert.deepEqual(
    [...UNMETERED_MODELS].sort(),
    [...fixture.quotaCatalog.unmeteredModels].sort(),
  );
});

test("plugin quotaCapLabel and unmeteredNote use the shared cap labels", () => {
  const unmetered = fixture.quotaCatalog.unmeteredModels[0];
  assert.equal(unmeteredNote(unmetered), fixture.quotaCatalog.capLabels.unmetered);
  assert.equal(quotaCapLabel(unmetered), fixture.quotaCatalog.capLabels.unmetered);
  assert.equal(quotaCapLabel("deepseek-v4-flash"), fixture.quotaCatalog.capLabels.knownModel);
  assert.equal(quotaCapLabel("totally-unknown-model"), fixture.quotaCatalog.capLabels.unknownModel);
});