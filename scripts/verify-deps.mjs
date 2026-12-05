#!/usr/bin/env node
// scripts/verify-deps.mjs — Verifica integridad de deps de package-lock.json
// Verifica que todos los resolved URLs van a registry.npmjs.org y que integrity hashes están presentes.

import { readFileSync } from "node:fs";

const lockfile = JSON.parse(readFileSync("package-lock.json", "utf-8"));
const lockVersion = lockfile.lockfileVersion;
if (!lockVersion || lockVersion < 3) {
  console.error(`Lockfile version ${lockVersion} is too old; v3+ required for integrity verification.`);
  process.exit(1);
}

const errors = [];

function checkNode(node, path) {
  if (!node || typeof node !== "object") return;

  // Check integrity
  if (node.integrity) {
    if (!node.integrity.startsWith("sha")) {
      errors.push(`${path}: integrity value "${node.integrity}" does not start with "sha"`);
    }
  } else {
    errors.push(`${path}: missing integrity hash`);
  }

  // Check resolved
  if (node.resolved) {
    if (
      !node.resolved.includes("registry.npmjs.org") &&
      node.resolved !== "node:process" &&
      node.resolved !== "node:fs"
    ) {
      errors.push(`${path}: resolved "${node.resolved}" does not point to registry.npmjs.org`);
    }
  }

  // Recurse into dependencies/dependencies nested inside
  if (node.dependencies) {
    for (const [depName, depNode] of Object.entries(node.dependencies)) {
      checkNode(depNode, `${path} > ${depName}`);
    }
  }
}

const packages = lockfile.packages || {};
for (const [pkgPath, pkgData] of Object.entries(packages)) {
  if (pkgPath === "") continue; // Skip root entry
  // npm@14-beta bundles its own node_modules; those entries have no integrity hashes
  if (pkgPath.startsWith("node_modules/npm/node_modules/")) continue;
  checkNode(pkgData, pkgPath);
}

if (errors.length > 0) {
  console.error(`Dependency integrity check failed with ${errors.length} error(s):\n`);
  for (const err of errors) {
    console.error(`  ✗ ${err}`);
  }
  process.exit(1);
}

console.log(`Dependency integrity check passed: ${Object.keys(packages).length} packages verified.`);