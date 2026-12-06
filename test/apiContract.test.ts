import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fetchUsagePage, UsageApiError } from "../src/usageApi";
import { UNMETERED_MODELS, quotaSummaryItems, unmeteredNote } from "../src/quotaCatalog";
import { knownChatModelIds } from "../src/modelCatalog";

// Shared contract fixture (issue #355): the plugin suite
// (com.github.copilot/extensions/nan-builders/lib/apiContract.test.mjs) validates the
// same file, so a fixture change must be reflected on both sides.
interface ApiContractFixture {
  version: number;
  httpErrorMapping: Array<{ status: number; extensionKind: string; pluginKind: string }>;
  quotaCatalog: {
    unmeteredModels: string[];
    capLabels: { unmetered: string; knownModel: string; unknownModel: string };
  };
}

const fixture = JSON.parse(
  readFileSync(resolve(__dirname, "../../test/fixtures/api-contract.json"), "utf8"),
) as ApiContractFixture;

const BASE_URL = "https://api.nan.builders/v1/";

function jsonError(payload: unknown, status: number): Response {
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
  test(`maps HTTP ${entry.status} to ${entry.extensionKind} on the extension side`, async () => {
    await assert.rejects(
      fetchUsagePage({
        baseUrl: BASE_URL,
        apiKey: "k",
        fetchImpl: async () => jsonError({ error: { message: "contract probe" } }, entry.status),
      }),
      (error: unknown) =>
        error instanceof UsageApiError &&
        error.kind === entry.extensionKind &&
        error.status === entry.status,
    );
  });
}

test("extension UNMETERED_MODELS matches the shared fixture", () => {
  assert.deepEqual(
    [...UNMETERED_MODELS].sort(),
    [...fixture.quotaCatalog.unmeteredModels].sort(),
  );
});

test("extension unmeteredNote uses the shared cap label", () => {
  const unmetered = fixture.quotaCatalog.unmeteredModels[0];
  assert.equal(unmeteredNote(unmetered), fixture.quotaCatalog.capLabels.unmetered);
  assert.equal(unmeteredNote("some-metered-model"), undefined);
});

test("extension quotaSummaryItems uses the shared known/unknown cap labels", () => {
  const knownMetered = knownChatModelIds().find((id) => !UNMETERED_MODELS.has(id));
  assert.ok(knownMetered, "expected at least one known metered model");
  const items = quotaSummaryItems(
    new Map([
      [knownMetered, { requests: 0, tokens: 0 }],
      ["totally-unknown-model", { requests: 0, tokens: 0 }],
    ]),
  );
  assert.ok(
    items.some((item) => item.description.startsWith(fixture.quotaCatalog.capLabels.knownModel)),
    "expected a known-model item labelled with the shared knownModel cap",
  );
  assert.ok(
    items.some((item) => item.description.startsWith(fixture.quotaCatalog.capLabels.unknownModel)),
    "expected an unknown-model item labelled with the shared unknownModel cap",
  );
});