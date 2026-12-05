// Canonical loopback-host definition shared by the plugin's provider URL
// classifier. Kept intentionally aligned with the extension-side guard in
// src/httpEndpointGuard.ts (see docs/DECISIONS.md, D-269): both treat the full
// loopback set as trusted — "localhost", any "*.localhost" name, the whole
// 127.0.0.0/8 IPv4 range, "::1" (in any textual form) and IPv4-mapped
// "::ffff:127.x.x.x" addresses. This is a correctness alignment, not a
// security expansion: none of these addresses are reachable off the host.

import { isIP } from "node:net";

function parseIpv6Section(section) {
  if (!section) {
    return [];
  }
  const words = section.split(":");
  if (words.some((word) => !/^[\da-f]{1,4}$/i.test(word))) {
    return undefined;
  }
  return words.map((word) => Number.parseInt(word, 16));
}

function parseIpv6Words(hostname) {
  const ipv4Tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(hostname);
  let address = hostname;
  if (ipv4Tail) {
    if (isIP(ipv4Tail[1]) !== 4) {
      return undefined;
    }
    const octets = ipv4Tail[1].split(".").map(Number);
    const high = ((octets[0] << 8) | octets[1]).toString(16);
    const low = ((octets[2] << 8) | octets[3]).toString(16);
    address = `${hostname.slice(0, -ipv4Tail[1].length)}${high}:${low}`;
  }

  const sections = address.split("::");
  if (sections.length > 2) {
    return undefined;
  }
  const left = parseIpv6Section(sections[0]);
  const right = parseIpv6Section(sections[1] ?? "");
  if (!left || !right) {
    return undefined;
  }

  const zeroCount = 8 - left.length - right.length;
  if ((sections.length === 1 && zeroCount !== 0) || (sections.length === 2 && zeroCount < 1)) {
    return undefined;
  }
  return [...left, ...Array.from({ length: zeroCount }, () => 0), ...right];
}

/**
 * True when the (already URL-parsed) hostname refers to this machine.
 * Accepts bracketed IPv6 literals (e.g. "[::1]") and normalizes case/trailing dot.
 */
export function isLoopbackHost(rawHostname) {
  const hostname = String(rawHostname ?? "").replace(/^\[|\]$/g, "").toLowerCase();
  if (!hostname) {
    return false;
  }
  if (
    hostname === "localhost" ||
    hostname === "localhost." ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".localhost.")
  ) {
    return true;
  }

  const family = isIP(hostname);
  if (family === 4) {
    return Number(hostname.split(".", 1)[0]) === 127;
  }
  if (family === 6) {
    const words = parseIpv6Words(hostname);
    return Boolean(
      words &&
        ((words.slice(0, 7).every((word) => word === 0) && words[7] === 1) ||
          (words.slice(0, 5).every((word) => word === 0) &&
            words[5] === 0xffff &&
            (words[6] >> 8) === 127)),
    );
  }
  return false;
}
