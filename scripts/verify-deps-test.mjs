#!/usr/bin/env node
// Prueba negativa/positiva del script hardened verify-deps.mjs (issue #314).
// Uso: npm run test:deps  (o node scripts/verify-deps-test.mjs [ruta-a-verify-deps.mjs])
// Forma parte de la suite: se ejecuta en CI tras la verificación de integridad (issue #344).

import { writeFileSync, mkdirSync, cpSync, rmSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

// Rutas resueltas relativo a la raíz del repo, no al cwd (funciona desde cualquier directorio).
const REPO_ROOT = resolve(fileURLToPath(new URL(".", import.meta.url)), "..");
const SCRIPT = process.argv[2]
  ? resolve(process.cwd(), process.argv[2])
  : join(REPO_ROOT, "scripts/verify-deps.mjs");
const TMP = join(tmpdir(), "vd-test-" + Date.now());

const REAL_LOCK = JSON.parse(readFileSync(join(REPO_ROOT, "package-lock.json"), "utf8"));
const SHA512 = "sha512-" + "A".repeat(86) + "==";
const SHA384 = "sha384-" + "B".repeat(64);

const CASES = [
  { name: "evil-substring-host", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org.evil.com/x.tgz", integrity: SHA512 } } },
  { name: "query-trick-host", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "https://evil.com/?registry.npmjs.org", integrity: SHA512 } } },
  { name: "sha1-integrity", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org/x.tgz", integrity: "sha1-abc" } } },
  { name: "sha256-integrity", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org/x.tgz", integrity: "sha256-abc" } } },
  { name: "missing-integrity-with-resolved", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org/x.tgz" } } },
  { name: "http-protocol", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "http://registry.npmjs.org/x.tgz", integrity: SHA512 } } },
  { name: "invalid-url", expect: "fail", packages: { "": {}, "node_modules/x": { resolved: "not a url", integrity: SHA512 } } },
  { name: "weak-integrity-under-npm-subtree", expect: "fail", packages: { "": {}, "node_modules/npm/node_modules/y": { resolved: "https://registry.npmjs.org/y.tgz", integrity: "sha1-abc" } } },
  { name: "valid-sha512", expect: "pass", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org/x.tgz", integrity: SHA512 } } },
  { name: "valid-sha384", expect: "pass", packages: { "": {}, "node_modules/x": { resolved: "https://registry.npmjs.org/x.tgz", integrity: SHA384 } } },
  { name: "bundled-noartifacts", expect: "pass", packages: { "": {}, "node_modules/npm/node_modules/y": {} } },
  { name: "workspace-link-entry", expect: "pass", packages: { "": {}, "packages/foo": { name: "foo", link: true } } },
  { name: "real-lockfile", expect: "pass", packages: REAL_LOCK }
];

mkdirSync(TMP, { recursive: true });
try {
  cpSync(SCRIPT, join(TMP, "verify-deps.mjs"));

  let ok = 0;
  let bad = 0;
  for (const t of CASES) {
    const lock = t.packages === undefined ? REAL_LOCK : (t.packages.lockfileVersion ? t.packages : { lockfileVersion: 3, packages: t.packages });
    writeFileSync(join(TMP, "package-lock.json"), JSON.stringify(lock));
    let code = 0;
    try {
      execFileSync("node", [join(TMP, "verify-deps.mjs")], { stdio: "pipe", cwd: TMP });
    } catch {
      code = 1;
    }
    const good = (t.expect === "pass" && code === 0) || (t.expect === "fail" && code !== 0);
    console.log((good ? "OK " : "BAD") + " " + t.name + ": exit=" + code + " expect=" + t.expect);
    good ? ok++ : bad++;
  }
  console.log("\n" + ok + "/" + CASES.length + " tests OK" + (bad ? ", " + bad + " BROKEN" : ""));
  process.exit(bad > 0 ? 1 : 0);
} finally {
  rmSync(TMP, { recursive: true, force: true });
}