#!/usr/bin/env node
"use strict";

/**
 * Guard for .github/workflows: every `uses:` is pinned to a full 40-character
 * commit SHA, every workflow declares a top-level `permissions:` block, and
 * security workflows only grant the writes their job needs.
 *
 * Usage: node scripts/verify-workflows.cjs [workflowDir]
 */

const fs = require("node:fs");
const path = require("node:path");

const SHA_PINNED = /@[0-9a-f]{40}$/;
/** `uses` in block, flow and reusable-workflow positions, quoted or not. */
const USES_REF = /(?:^|[\s{,[-])["']?uses["']?\s*:\s*(?:"([^"]+)"|'([^']+)'|([^,\s}\]#]+))/g;
const LOCAL_ACTION = /^\.\//;
const DOCKER_ACTION = /^docker:\/\//;
const SECURITY_WORKFLOW = /(?:security|scorecard|dependency-review|codeql)/i;
const SECURITY_WRITE_SCOPES = new Set(["security-events", "id-token"]);

function readWorkflowDir(dir) {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map((entry) => path.join(dir, entry.name))
    .sort();
}

function verifyWorkflowText(name, text) {
  const problems = [];
  const lines = text.split(/\r?\n/);
  let hasTopLevelPermissions = false;
  let securityWriteScopes = [];
  // The scope check used to key on the workflow FILENAME, so the `codeql` job
  // inside ci.yml was invisible to it and could gain a wider write scope
  // unnoticed. Track the current job id as well (#625).
  let currentJob;
  let inJobs = false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const lineNo = index + 1;

    // Any spelling of the key: block sequence (`- uses:`), flow mapping
    // (`{uses: ...}`), reusable-workflow job (`jobs.<id>.uses`) and even
    // `uses :` (YAML allows a space before the colon) is matched here. Comment
    // lines are skipped; quoting is unwrapped before the SHA check.
    if (!line.trimStart().startsWith("#")) {
      for (const match of line.matchAll(USES_REF)) {
        const ref = match[1] ?? match[2] ?? match[3];
        if (ref === undefined) {
          continue;
        }
        if (!LOCAL_ACTION.test(ref) && !DOCKER_ACTION.test(ref) && !SHA_PINNED.test(ref)) {
          problems.push(`${name}:${lineNo}: uses "${ref}" is not pinned to a full 40-char commit SHA`);
        }
      }
    }

    if (line.startsWith("permissions:")) {
      hasTopLevelPermissions = true;
    }
    if (line.startsWith("jobs:")) {
      inJobs = true;
    } else if (inJobs) {
      const job = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
      if (job) {
        currentJob = job[1];
      }
    }
    if (/^\s*permissions:\s*write-all/.test(line)) {
      problems.push(`${name}:${lineNo}: write-all grants every scope; grant the scopes the job needs`);
    }

    const scope = /^\s+([a-z-]+):\s*(read|write|none)\s*(?:#.*)?$/.exec(line);
    const isSecurityContext =
      SECURITY_WORKFLOW.test(name) || (currentJob !== undefined && SECURITY_WORKFLOW.test(currentJob));
    if (scope && isSecurityContext && scope[2] === "write") {
      securityWriteScopes.push({ scope: scope[1], lineNo });
    }
  }

  if (!hasTopLevelPermissions) {
    problems.push(
      `${name}: declares no top-level permissions: block, so new jobs inherit the default token scopes`,
    );
  }

  for (const entry of securityWriteScopes) {
    if (!SECURITY_WRITE_SCOPES.has(entry.scope)) {
      problems.push(
        `${name}:${entry.lineNo}: security workflow grants "${entry.scope}: write"; only ` +
          `${[...SECURITY_WRITE_SCOPES].join(", ")} may be written`,
      );
    }
  }

  return problems;
}

function verifyWorkflows(dir) {
  const problems = [];
  const files = readWorkflowDir(dir);
  if (files.length === 0) {
    return [`${dir}: no workflow files found`];
  }
  for (const file of files) {
    problems.push(...verifyWorkflowText(path.basename(file), fs.readFileSync(file, "utf8")));
  }
  return problems;
}

function main(argv) {
  const dir = argv[0] || path.join(process.cwd(), ".github", "workflows");
  let problems;
  try {
    problems = verifyWorkflows(dir);
  } catch (error) {
    console.error(`verify-workflows: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
  if (problems.length > 0) {
    console.error("Workflow guard failed:");
    for (const problem of problems) {
      console.error(`  - ${problem}`);
    }
    return 1;
  }
  console.log(`Workflow guard passed (${readWorkflowDir(dir).length} files).`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { verifyWorkflowText, verifyWorkflows };
