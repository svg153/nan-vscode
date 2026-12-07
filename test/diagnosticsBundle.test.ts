import assert from "node:assert/strict";
import test from "node:test";
import {
  MAX_BUNDLE_LOG_LINES,
  collectDiagnosticsBundle,
  type DiagnosticsBundleInput,
} from "../src/diagnosticsBundle";
import type { ConfigurationReader } from "../src/providerDiagnostics";

/** Stub settings reader backed by a plain map, like the diagnostics tests. */
function stubConfiguration(values: Record<string, unknown>): ConfigurationReader {
  return {
    get<T>(key: string, defaultValue: T): T | undefined {
      return (values[key] as T | undefined) ?? defaultValue;
    },
  };
}

function bundleInput(overrides: Partial<DiagnosticsBundleInput> = {}): DiagnosticsBundleInput {
  return {
    extensionVersion: "1.5.1",
    vscodeVersion: "1.105.0",
    baseUrl: "https://api.nanbuilders.example/v1",
    configuration: stubConfiguration({ discoveryMode: "auto" }),
    generatedAt: "2026-12-06T00:00:00.000Z",
    ...overrides,
  };
}

test("bundle sanitizes endpoint credentials via the main redaction rules", () => {
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      baseUrl: "https://user:topsecret@api.nanbuilders.example/v1?api_key=sk-livefixture123&mode=fast#token=abc",
    }),
  );
  assert.doesNotMatch(bundle, /topsecret/);
  assert.doesNotMatch(bundle, /sk-livefixture123/);
  assert.doesNotMatch(bundle, /token=abc/);
  assert.match(bundle, /api\.nanbuilders\.example/);
  assert.match(bundle, /api_key=\*{6}/);
});

test("leak test: no known secret fixture value reaches the bundle", () => {
  const fixtureKey = "sk-knownfixture-abcdef0123456789";
  const fixtureToken = "glpat-knownfixture9999";
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      baseUrl: "https://api.nanbuilders.example/v1",
      diagnosticLog: [
        `{"event":"chat.request","headers":{"Authorization":"Bearer ${fixtureToken}"}}`,
        `{"event":"discovery","detail":"key ${fixtureKey} rejected"}`,
        '{"event":"heartbeat"}',
      ].join("\n"),
      secretValues: [fixtureKey, fixtureToken],
    }),
  );
  assert.doesNotMatch(bundle, new RegExp(fixtureKey));
  assert.doesNotMatch(bundle, new RegExp(fixtureToken));
  assert.doesNotMatch(bundle, /Bearer [A-Za-z0-9._-]{6,}/);
  assert.match(bundle, /"event":"heartbeat"/);
});

test("bundle scrubs secret assignments and user paths from log lines", () => {
  const home = String.raw`C:\Users\svg15`;
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      diagnosticLog: [
        `{"event":"log.ready","file":"${home}\\AppData\\Roaming\\nan.log"}`,
        '{"event":"request","apiKey":"plaintextfixture"}',
      ].join("\n"),
      redactedPaths: [home],
    }),
  );
  assert.doesNotMatch(bundle, new RegExp(home.replace(/[\\]/g, "\\\\")));
  assert.doesNotMatch(bundle, /plaintextfixture/);
  assert.doesNotMatch(bundle, /svg15/);
  assert.match(bundle, /apiKey=\*{6}|apiKey":"\*{6}/);
});

test("bundle scrubs JSON-escaped and mixed-separator user path variants", () => {
  const home = String.raw`C:\Users\alice`;
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      diagnosticLog: [
        // JSON-escaped backslashes: each `\` doubled inside the JSON string.
        String.raw`{"event":"log.ready","file":"C:\\Users\\alice\\AppData\\Roaming\\nan.log"}`,
        // Escaped forward slashes.
        String.raw`{"event":"path","dir":"C:\/Users\/alice"}`,
        // Mixed casing and separators.
        String.raw`{"event":"misc","p":"c:/USERS/Alice/tmp"}`,
      ].join("\n"),
      redactedPaths: [home],
    }),
  );
  assert.doesNotMatch(bundle, /alice/i);
  assert.doesNotMatch(bundle, /Users/i);
  assert.match(bundle, /"file":"~/);
  assert.match(bundle, /"dir":"~"/);
});

test("bundle keeps scrubbing plain user paths (no regression)", () => {
  const home = String.raw`C:\Users\svg15`;
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      diagnosticLog: String.raw`{"event":"log.ready","file":"` + home + String.raw`\AppData\nan.log"}`,
      redactedPaths: [home],
    }),
  );
  assert.doesNotMatch(bundle, /svg15/);
  assert.match(bundle, /"file":"~\\/);
});

test("bundle includes only allowlisted settings and bounds the log", () => {
  const bundle = collectDiagnosticsBundle(
    bundleInput({
      configuration: stubConfiguration({
        discoveryMode: "auto",
        maxParallelRequests: 4,
        profiles: ["work"],
        reasoningEffortByModel: { "gpt-x": "high" },
      }),
      diagnosticLog: Array.from({ length: MAX_BUNDLE_LOG_LINES + 40 }, (_, i) =>
        JSON.stringify({ event: "heartbeat", n: i }),
      ).join("\n"),
    }),
  );
  assert.match(bundle, /- discoveryMode: auto/);
  assert.match(bundle, /- maxParallelRequests: 4/);
  assert.doesNotMatch(bundle, /work/);
  assert.doesNotMatch(bundle, /gpt-x/);
  assert.match(bundle, /40 older line\(s\) omitted/);
  // The oldest included heartbeat is n=40; n=0..39 were omitted.
  assert.doesNotMatch(bundle, /"n":0}/);
  assert.match(bundle, /"n":40}/);
});

test("bundle reports an absent diagnostics log without leaking state", () => {
  const bundle = collectDiagnosticsBundle(bundleInput({ diagnosticLog: undefined }));
  assert.match(bundle, /No diagnostics log available/);
});