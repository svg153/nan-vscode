#!/usr/bin/env node
"use strict";

/**
 * Regenerates the open-PR table in docs/release/merge-plan-2026-12-06.md
 * between the `merge-plan:start` / `merge-plan:end` markers (#503).
 *
 * A PR X depends on PR Y when X.baseRefName === Y.headRefName (the stack
 * relationship). The order is a deterministic topological sort (Kahn), ties by
 * ascending PR number, so base PRs come before their dependents.
 *
 * Usage:
 *   node scripts/merge-plan.cjs            # rewrite the table in place
 *   node scripts/merge-plan.cjs --check    # exit 1 when the table is stale
 *   node scripts/merge-plan.cjs --dry      # print the table instead of writing
 */

const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const DOC = path.join("docs", "release", "merge-plan-2026-12-06.md");
const START = "<!-- merge-plan:start -->";
const END = "<!-- merge-plan:end -->";
const HEADING = /^## Tabla de PRs abiertos \(\d+, orden topológico\)$/m;
const TITLE_LIMIT = 90;

function fetchOpenPullRequests(repo) {
  const raw = execSync(
    `gh pr list${repo ? ` --repo ${repo}` : ""} --state open --limit 500 ` +
      "--json number,title,baseRefName,headRefName,isDraft,mergeable,url",
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 },
  );
  return JSON.parse(raw);
}

/** Topological order: a PR whose base is another open PR's head comes after it. */
function orderPullRequests(pullRequests) {
  const byHead = new Map();
  for (const pr of pullRequests) {
    byHead.set(pr.headRefName, pr.number);
  }
  const parents = new Map();
  const children = new Map();
  for (const pr of pullRequests) {
    const parent = byHead.get(pr.baseRefName);
    if (parent !== undefined && parent !== pr.number) {
      parents.set(pr.number, parent);
    }
    const list = children.get(parent) ?? [];
    list.push(pr.number);
    children.set(parent, list);
  }

  const indegree = new Map(pullRequests.map((pr) => [pr.number, parents.has(pr.number) ? 1 : 0]));
  const ready = pullRequests
    .filter((pr) => indegree.get(pr.number) === 0)
    .map((pr) => pr.number)
    .sort((a, b) => a - b);
  const ordered = [];
  while (ready.length > 0) {
    const next = ready.shift();
    ordered.push(next);
    for (const child of (children.get(next) ?? []).sort((a, b) => a - b)) {
      indegree.set(child, indegree.get(child) - 1);
      if (indegree.get(child) === 0) {
        ready.push(child);
        ready.sort((a, b) => a - b);
      }
    }
  }

  // A cycle cannot happen with Git branches, but never drop a row silently.
  const seen = new Set(ordered);
  for (const pr of pullRequests) {
    if (!seen.has(pr.number)) {
      ordered.push(pr.number);
    }
  }
  return ordered;
}

function escapeCell(text) {
  return String(text).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function truncate(text, limit) {
  const value = String(text);
  return value.length <= limit ? value : `${value.slice(0, limit - 1)}…`;
}

function renderTable(pullRequests) {
  const byNumber = new Map(pullRequests.map((pr) => [pr.number, pr]));
  const byHead = new Map(pullRequests.map((pr) => [pr.headRefName, pr.number]));
  const ordered = orderPullRequests(pullRequests);
  const rows = ordered.map((number, index) => {
    const pr = byNumber.get(number);
    const parent = byHead.get(pr.baseRefName);
    return [
      `| ${index + 1}`,
      `[#${pr.number}](${pr.url})`,
      escapeCell(truncate(pr.title, TITLE_LIMIT)),
      `\`${escapeCell(pr.baseRefName)}\``,
      parent === undefined ? "main" : `#${parent}`,
      parent === undefined ? "—" : `#${parent}`,
      pr.mergeable ?? "UNKNOWN",
    ].join(" | ") + " |";
  });
  return {
    ordered,
    heading: `## Tabla de PRs abiertos (${ordered.length}, orden topológico)`,
    body: [
      START,
      "| Pos | PR | Título | Base | Base PR | Depende de | Mergeable |",
      "|-----|----|--------|------|---------|------------|-----------|",
      ...rows,
      END,
    ].join("\n"),
  };
}

function replaceBlock(document, table) {
  const headingUpdated = document.replace(HEADING, table.heading);
  if (!headingUpdated.includes(START) || !headingUpdated.includes(END)) {
    throw new Error(`faltan los marcadores ${START} / ${END} en ${DOC}`);
  }
  const pattern = new RegExp(
    `${START.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}[\\s\\S]*?${END.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
  );
  return headingUpdated.replace(pattern, table.body);
}

function main(argv) {
  const check = argv.includes("--check");
  const dry = argv.includes("--dry");
  const repo = argv.find((arg) => arg.startsWith("--repo="))?.slice("--repo=".length);
  const pullRequests = fetchOpenPullRequests(repo);
  const table = renderTable(pullRequests);
  const document = fs.readFileSync(DOC, "utf8");

  if (check) {
    const currentHeading = HEADING.exec(document)?.[0];
    const block = /<!-- merge-plan:start -->([\s\S]*?)<!-- merge-plan:end -->/.exec(document)?.[1] ?? "";
    const listed = [...block.matchAll(/\| \d+ \| \[#(\d+)\]/g)].map((match) => Number(match[1]));
    if (currentHeading !== table.heading) {
      console.error(`merge-plan desactualizado: cabecera "${currentHeading ?? "?"}", esperada "${table.heading}"`);
      return 1;
    }
    if (listed.length !== table.ordered.length || listed.some((number, index) => number !== table.ordered[index])) {
      const firstDiff = table.ordered.findIndex((number, index) => listed[index] !== number);
      console.error(
        `merge-plan desactualizado: orden/PRs distintos en la posicion ${firstDiff + 1} ` +
          `(documento #${listed[firstDiff] ?? "—"} vs GitHub #${table.ordered[firstDiff] ?? "—"}).`,
      );
      return 1;
    }
    console.log(`merge-plan al dia (${table.ordered.length} PRs abiertos).`);
    return 0;
  }

  if (dry) {
    console.log(table.heading);
    console.log(table.body);
    return 0;
  }

  const output = replaceBlock(document, table).replace(/\s*$/, "\n");
  fs.writeFileSync(DOC, output);
  console.log(`merge-plan regenerado (${table.ordered.length} PRs abiertos).`);
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { orderPullRequests, renderTable };
