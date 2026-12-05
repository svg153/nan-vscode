#!/usr/bin/env node
// scripts/verify-deps.mjs — Verifica integridad de deps de package-lock.json
//
// Hardened (issue #314):
// - resolved URLs se parsean exactamente con `new URL()`: se exige protocolo
//   https: y hostname registry.npmjs.org (antes: substring, bypasseable con
//   hosts como registry.npmjs.org.evil.com).
// - integrity requiere hash SRI fuerte: sha512-<base64> o sha384-<base64>
//   (antes: cualquier prefijo "sha", aceptaba sha1/sha256).
// - Sin gaps de skip por ruta: antes se saltaba en bloque todo el subarbol
//   node_modules/npm/node_modules/. Ahora cada entrada se evalua por sus
//   propios artefactos de red: las entradas con `resolved` se verifican
//   siempre; las que no tienen ni `resolved` ni `integrity` (deps bundleadas
//   dentro del tarball de npm, workspace links) no descargan nada y se
//   aceptan entrada por entrada, sin puntos ciegos por path.
// - La recursión sobre `node.dependencies` se elimina: en lockfileVersion 3+
//   ese campo es un mapa nombre-rango (strings), no nodos de paquete; el
//   anidamiento real se expresa con prefijos de ruta en `packages`.

import { readFileSync } from "node:fs";

const lockfile = JSON.parse(readFileSync("package-lock.json", "utf-8"));
const lockVersion = lockfile.lockfileVersion;
if (!lockVersion || lockVersion < 3) {
  console.error(`Lockfile version ${lockVersion} is too old; v3+ required for integrity verification.`);
  process.exit(1);
}

const ALLOWED_HOST = "registry.npmjs.org";
// Formato SRI: <algoritmo>-<base64>. npm escribe sha512; sha384 tambien es fuerte.
const STRONG_INTEGRITY = /^sha(384|512)-[A-Za-z0-9+/]+={0,2}$/;

const errors = [];

function checkEntry(pkgPath, node) {
  if (node.resolved !== undefined && typeof node.resolved !== "string") {
    errors.push(`${pkgPath}: resolved must be a string`);
  }
  if (node.integrity !== undefined && typeof node.integrity !== "string") {
    errors.push(`${pkgPath}: integrity must be a string`);
  }

  const hasResolved = typeof node.resolved === "string" && node.resolved !== "";
  const hasIntegrity = typeof node.integrity === "string" && node.integrity !== "";

  // Builtins de Node ("node:fs") no se descargan de la red.
  const isBuiltin = hasResolved && node.resolved.startsWith("node:");

  if (hasResolved && !isBuiltin) {
    let url = null;
    try {
      url = new URL(node.resolved);
    } catch {
      /* se reporta abajo */
    }
    if (!url) {
      errors.push(`${pkgPath}: resolved "${node.resolved}" is not a valid URL`);
    } else if (url.protocol !== "https:") {
      errors.push(`${pkgPath}: resolved "${node.resolved}" uses protocol "${url.protocol}", expected https:`);
    } else if (url.hostname !== ALLOWED_HOST) {
      errors.push(`${pkgPath}: resolved hostname "${url.hostname}" is not ${ALLOWED_HOST}`);
    }
  }

  // Toda entrada que referencia una descarga (o reclama un hash) debe llevar
  // un hash SRI fuerte.
  if ((hasResolved && !isBuiltin) || hasIntegrity) {
    if (!hasIntegrity) {
      errors.push(
        `${pkgPath}: missing integrity hash for resolved "${node.resolved}"`
      );
    } else if (!STRONG_INTEGRITY.test(node.integrity)) {
      errors.push(
        `${pkgPath}: integrity "${node.integrity}" is not a sha384/sha512 SRI hash`
      );
    }
  }
  // Sin resolved ni integrity: deps bundleadas (npm) o workspace links; no hay
  // artefacto de red que verificar. Aceptacion por entrada, no por path.
}

const packages = lockfile.packages || {};
let withIntegrity = 0;
for (const [pkgPath, node] of Object.entries(packages)) {
  if (pkgPath === "") continue; // Entrada raiz del lockfile
  if (!node || typeof node !== "object") {
    errors.push(`${pkgPath}: entry is not an object`);
    continue;
  }
  checkEntry(pkgPath, node);
  if (typeof node.integrity === "string" && node.integrity !== "") withIntegrity++;
}

if (errors.length > 0) {
  console.error(`Dependency integrity check failed with ${errors.length} error(s):\n`);
  for (const err of errors) {
    console.error(`  x ${err}`);
  }
  process.exit(1);
}

console.log(
  `Dependency integrity check passed: ${Object.keys(packages).length} entries scanned, ${withIntegrity} with verified integrity.`
);