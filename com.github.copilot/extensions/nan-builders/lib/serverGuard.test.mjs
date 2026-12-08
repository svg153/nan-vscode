import test from "node:test";
import assert from "node:assert/strict";
import { crossOriginRejected, nonLoopbackHost } from "./serverGuard.mjs";

test("a browser Origin from another page is rejected by design (#627)", () => {
  // The canvas is same-origin with the server, so it never needs an Origin
  // header. Anything else means a different page is driving /api/key or
  // /api/base-url, which have no auth.
  assert.equal(crossOriginRejected({}, "http://127.0.0.1:9"), false);
  assert.equal(crossOriginRejected({ headers: {} }, "http://127.0.0.1:9"), false);
  assert.equal(crossOriginRejected({ headers: { origin: "" } }, "http://127.0.0.1:9"), false);
  assert.equal(
    crossOriginRejected({ headers: { origin: "http://127.0.0.1:9" } }, "http://127.0.0.1:9"),
    false,
    "the canvas itself is allowed",
  );
  assert.equal(
    crossOriginRejected({ headers: { origin: "https://evil.example" } }, "http://127.0.0.1:9"),
    true,
  );
  // A near-miss on the port is still a different origin.
  assert.equal(
    crossOriginRejected({ headers: { origin: "http://127.0.0.1:10" } }, "http://127.0.0.1:9"),
    true,
  );
});

test("only loopback Host headers reach the canvas server (#627)", () => {
  for (const host of ["127.0.0.1:9", "localhost:3000", "[::1]:8080", "localhost", "[::1]"]) {
    assert.equal(nonLoopbackHost(host), false, `${host} is loopback`);
  }
  for (const host of ["evil.example", "127.0.0.1.evil.example", "localhost.evil.example", "", "0.0.0.0:80"]) {
    assert.equal(nonLoopbackHost(host), true, `${host} must be rejected`);
  }
});
