#!/usr/bin/env node
"use strict";

const ENDPOINT = "https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery";
const API_VERSION = "7.2-preview.1";

function parseVersions(payload) {
  const extension = payload?.results?.[0]?.extensions?.[0];
  if (!extension) return [];
  return Array.isArray(extension.versions)
    ? extension.versions.map((item) => item?.version).filter((value) => typeof value === "string")
    : [];
}

async function queryMarketplaceVersions(extensionId, fetchImpl = globalThis.fetch) {
  const response = await fetchImpl(`${ENDPOINT}?api-version=${API_VERSION}`, {
    method: "POST",
    headers: {
      Accept: `application/json;api-version=${API_VERSION}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      filters: [{
        criteria: [{ filterType: 7, value: extensionId }],
        pageSize: 1,
        pageNumber: 1,
      }],
      flags: 1,
    }),
  });

  if (!response.ok) {
    const error = new Error(`Marketplace Gallery API returned HTTP ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return parseVersions(await response.json());
}

async function verifyMarketplaceVersion({
  extensionId,
  expectedVersion,
  fetchImpl = globalThis.fetch,
  sleepImpl = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  attempts = 12,
  delayMs = 15000,
}) {
  if (!extensionId || !expectedVersion) {
    throw new Error("extensionId and expectedVersion are required");
  }

  let lastVersions = [];
  let lastError;

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      lastVersions = await queryMarketplaceVersions(extensionId, fetchImpl);
      lastError = undefined;
      if (lastVersions.includes(expectedVersion)) {
        return { extensionId, expectedVersion, attempts: attempt, visibleVersions: lastVersions };
      }
    } catch (error) {
      lastError = error;
      // Authentication, malformed requests, and other client errors will not
      // recover by waiting. Retry transient server errors and rate limiting.
      if (error.status && error.status >= 400 && error.status < 500 && error.status !== 429) {
        throw error;
      }
    }

    if (attempt < attempts) await sleepImpl(delayMs);
  }

  const detail = lastError
    ? `Last Marketplace query failed: ${lastError.message}`
    : `Marketplace returned versions: ${lastVersions.join(", ") || "(none)"}`;
  throw new Error(
    `Marketplace did not expose ${extensionId}@${expectedVersion} after ${attempts} attempts. ${detail}`,
  );
}

async function main() {
  const extensionId = process.env.EXTENSION_ID;
  const expectedVersion = process.env.EXPECTED_VERSION;
  const attempts = Number(process.env.MARKETPLACE_VERIFY_ATTEMPTS || 12);
  const delayMs = Number(process.env.MARKETPLACE_VERIFY_DELAY_MS || 15000);

  const result = await verifyMarketplaceVersion({
    extensionId,
    expectedVersion,
    attempts,
    delayMs,
  });
  console.log(
    `Verified ${result.extensionId}@${result.expectedVersion} in the Marketplace after ${result.attempts} attempt(s).`,
  );
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { parseVersions, queryMarketplaceVersions, verifyMarketplaceVersion };
