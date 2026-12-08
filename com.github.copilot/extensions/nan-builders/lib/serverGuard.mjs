/**
 * Request checks for the plugin's local canvas server (#627).
 *
 * The canvas is served by this process and is same-origin with it, so a browser
 * never needs to send an Origin header. Any Origin present means a different
 * page is driving the request — including POST /api/key and POST /api/base-url,
 * which have no auth — so it is rejected by design. Previously a web page was
 * blocked only because the required JSON Content-Type triggered a CORS preflight
 * the server never answered.
 */

/** True when the request comes from an origin other than this server. */
export function crossOriginRejected(request, selfOrigin) {
  const origin = request?.headers?.origin;
  if (typeof origin !== "string" || origin === "") {
    return false;
  }
  return origin !== selfOrigin;
}

/** True when the Host header is not a loopback name on any port. */
export function nonLoopbackHost(host) {
  return !/^(\[::1\]|127\.0\.0\.1|localhost)(:\d+)?$/.test(String(host ?? ""));
}
