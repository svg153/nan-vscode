import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { isLoopbackHost } from "./loopback.mjs";
import { classifyBaseUrl } from "./nan.mjs";

// Canonical loopback contract (see docs/DECISIONS.md, D-269). Both the plugin
// classifier and the VS Code extension guard must agree on this set so a host
// is never trusted in one component and rejected in the other.
const LOOPBACK_HOSTS = [
  "localhost",
  "localhost.",
  "myapp.localhost",
  "sub.svc.localhost",
  "127.0.0.1",
  "127.0.0.2",
  "127.8.9.10",
  "127.255.255.254",
  "::1",
  "0:0:0:0:0:0:0:1",
  "::ffff:127.0.0.1",
  "::ffff:127.5.5.5",
  "0:0:0:0:0:ffff:7f00:1",
];

const NON_LOOPBACK_HOSTS = [
  "example.com",
  "api.nan.builders",
  // Substring traps: must NOT be treated as loopback.
  "127.0.0.1.example.test",
  "localhost.example.test",
  "notlocalhost",
  "evil.localhost.example.test",
  "128.0.0.1",
  "10.0.0.1",
  "::ffff:8.8.8.8",
  "2001:db8::1",
];

const httpUrl = (host) =>
  host.includes(":") ? `http://[${host}]:8787/v1` : `http://${host}:8787/v1`;

test("isLoopbackHost accepts the full canonical loopback set", () => {
  for (const host of LOOPBACK_HOSTS) {
    assert.equal(isLoopbackHost(host), true, host);
  }
});

test("isLoopbackHost rejects remote hosts and substring-trap names", () => {
  for (const host of NON_LOOPBACK_HOSTS) {
    assert.equal(isLoopbackHost(host), false, host);
  }
  assert.equal(isLoopbackHost(""), false);
  assert.equal(isLoopbackHost(undefined), false);
});

test("isLoopbackHost normalizes bracketed IPv6 and case", () => {
  assert.equal(isLoopbackHost("[::1]"), true);
  assert.equal(isLoopbackHost("[::FFFF:127.0.0.1]"), true);
  assert.equal(isLoopbackHost("LOCALHOST"), true);
  assert.equal(isLoopbackHost("MyApp.LocalHost"), true);
});

test("classifyBaseUrl routes every canonical loopback host to http-loopback", () => {
  for (const host of LOOPBACK_HOSTS) {
    assert.equal(classifyBaseUrl(httpUrl(host)), "http-loopback", host);
  }
  for (const host of NON_LOOPBACK_HOSTS) {
    assert.equal(classifyBaseUrl(httpUrl(host)), "http-insecure", host);
  }
});

// Cross-component consistency: the plugin classifier and the VS Code extension
// guard (src/httpEndpointGuard.ts -> remoteHttpEndpoint) must classify the same
// set of http hosts as loopback. remoteHttpEndpoint returns undefined for
// loopback http (consent skipped) and the normalized endpoint otherwise.
//
// NOTE: This test auto-skips when the extension is not compiled (out/ directory
// missing). This is expected in plugin-only runs. In CI, ensure `npm run compile`
// runs before tests so the cross-component check is not silently skipped.
test("plugin classifier and extension guard agree on loopback hosts", (t) => {
  const require = createRequire(import.meta.url);
  let guard;
  try {
    guard = require("../../../../out/src/httpEndpointGuard.js");
  } catch {
    t.skip("extension not compiled (run `npm run compile` first); skipped in plugin-only runs");
    return;
  }
  const { remoteHttpEndpoint } = guard;
  if (typeof remoteHttpEndpoint !== "function" || !existsSync(require.resolve("../../../../out/src/httpEndpointGuard.js"))) {
    t.skip("compiled extension guard unavailable");
    return;
  }

  for (const host of [...LOOPBACK_HOSTS, ...NON_LOOPBACK_HOSTS]) {
    const url = httpUrl(host);
    const pluginLoopback = classifyBaseUrl(url) === "http-loopback";
    const extensionLoopback = remoteHttpEndpoint(url) === undefined;
    assert.equal(
      extensionLoopback,
      pluginLoopback,
      `loopback divergence for ${url}: extension=${extensionLoopback} plugin=${pluginLoopback}`,
    );
  }
});
