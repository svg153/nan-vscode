#!/usr/bin/env node
"use strict";

/**
 * Regenerates docs/release/merge-plan-2026-12-06.md from the live PR graph
 * (#503, #512):
 *
 * - the open-PR table between `merge-plan:start`/`merge-plan:end`;
 * - the root→leaf stack list between `merge-plan-chains:start`/`end`;
 * - the dated footer line.
 *
 * A PR X depends on PR Y when X.baseRefName === Y.headRefName; the order is a
 * deterministic topological sort (Kahn), ties by ascending PR number.
 *
 * Usage:
 *   node scripts/merge-plan.cjs            # rewrite the document
 *   node scripts/merge-plan.cjs --check    # exit 1 when table/chains are stale
 *   node scripts/merge-plan.cjs --dry      # print the table, write nothing
 *   node scripts/merge-plan.cjs --repo=owner/repo
 */

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const DOC = path.join("docs", "release", "merge-plan-2026-12-06.md");
const START = "<!-- merge-plan:start -->";
const END = "<!-- merge-plan:end -->";
const CHAINS_START = "<!-- merge-plan-chains:start -->";
const CHAINS_END = "<!-- merge-plan-chains:end -->";
const HEADING = /^## Tabla de PRs abiertos \(\d+, orden topológico\)$/m;
const FOOTER = /^\*Generado por .*\*$/m;
const TITLE_LIMIT = 90;

/** `owner/repo` only: the value reaches the gh argv, never a shell. */
function validateRepo(repo) {
  if (repo !== undefined && !/^[\w.-]+\/[\w.-]+$/.test(repo)) {
    throw new Error('--repo debe ser "owner/repo", recibido: "' + repo + '"');
  }
  return repo;
}

function fetchOpenPullRequests(repo) {
  validateRepo(repo);
  const args = [
    "pr", "list", "--state", "open", "--limit", "500",
    "--json", "number,title,baseRefName,headRefName,isDraft,mergeable,url",
  ];
  if (repo) {
    args.push("--repo", repo);
  }
  const raw = execFileSync("gh", args, { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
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
  return value.length <= limit ? value : value.slice(0, limit - 1) + "…";
}

/** Root→leaf stacks from the same graph the table uses; every leaf path is emitted. */
function renderChains(pullRequests) {
  const byHead = new Map(pullRequests.map((pr) => [pr.headRefName, pr.number]));
  const byNumber = new Map(pullRequests.map((pr) => [pr.number, pr]));
  const children = new Map();
  for (const pr of pullRequests) {
    const parent = byHead.get(pr.baseRefName);
    if (parent === undefined || parent === pr.number) {
      continue;
    }
    const list = children.get(parent) ?? [];
    list.push(pr.number);
    children.set(parent, list);
  }

  const roots = orderPullRequests(pullRequests).filter((number) => {
    const pr = byNumber.get(number);
    const parent = byHead.get(pr.baseRefName);
    return parent === undefined || parent === number;
  });

  const lines = [];
  const listed = new Set();
  const walk = (number, trail) => {
    const kids = (children.get(number) ?? []).slice().sort((a, b) => a - b);
    trail.push(number);
    if (kids.length === 0) {
      // A lone root is not a stack: it stays out of the list and out of `listed`.
      if (trail.length > 1) {
        lines.push("- " + trail.map((value) => "#" + value).join(" → "));
        for (const value of trail) {
          listed.add(value);
        }
      }
    } else {
      for (const kid of kids) {
        if (!trail.includes(kid)) {
          walk(kid, trail);
        }
      }
    }
    trail.pop();
  };
  for (const root of roots) {
    walk(root, []);
  }
  const loose = pullRequests.length - listed.size;

  return [
    CHAINS_START,
    "Las pilas más largas, de raíz a hoja (leer: mergear en este orden). " +
      loose + " PR(s) sin dependientes no se listan.",
    "",
    ...lines,
    CHAINS_END,
  ].join("\n");
}

function renderFooter(count, now = new Date()) {
  return (
    "*Generado por `scripts/merge-plan.cjs` el " + now.toISOString().slice(0, 10) +
    " a partir de " + count + " PRs abiertos. Documentación: los cambios de este documento no tocan código.*"
  );
}

function renderTable(pullRequests) {
  const byNumber = new Map(pullRequests.map((pr) => [pr.number, pr]));
  const byHead = new Map(pullRequests.map((pr) => [pr.headRefName, pr.number]));
  const ordered = orderPullRequests(pullRequests);
  const rows = ordered.map((number, index) => {
    const pr = byNumber.get(number);
    const parent = byHead.get(pr.baseRefName);
    return [
      "| " + (index + 1),
      "[#" + pr.number + "](" + pr.url + ")",
      escapeCell(truncate(pr.title, TITLE_LIMIT)),
      "`" + escapeCell(pr.baseRefName) + "`",
      parent === undefined ? "main" : "#" + parent,
      parent === undefined ? "—" : "#" + parent,
      pr.mergeable ?? "UNKNOWN",
    ].join(" | ") + " |";
  });
  return {
    ordered,
    heading: "## Tabla de PRs abiertos (" + ordered.length + ", orden topológico)",
    body: [
      START,
      "| Pos | PR | Título | Base | Base PR | Depende de | Mergeable |",
      "|-----|----|--------|------|---------|------------|-----------|",
      ...rows,
      END,
    ].join("\n"),
  };
}

function blockPattern(start, end) {
  const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(escape(start) + "[\\s\\S]*?" + escape(end));
}

function replaceBlock(document, table) {
  const headingUpdated = document.replace(HEADING, table.heading);
  if (!headingUpdated.includes(START) || !headingUpdated.includes(END)) {
    throw new Error("faltan los marcadores " + START + " / " + END + " en " + DOC);
  }
  return headingUpdated.replace(blockPattern(START, END), table.body);
}

function replaceChains(document, pullRequests) {
  if (!document.includes(CHAINS_START) || !document.includes(CHAINS_END)) {
    throw new Error("faltan los marcadores " + CHAINS_START + " / " + CHAINS_END + " en " + DOC);
  }
  return document.replace(blockPattern(CHAINS_START, CHAINS_END), renderChains(pullRequests));
}

function replaceFooter(document, count, now) {
  if (!FOOTER.test(document)) {
    throw new Error("falta el pie \"*Generado por ...*\" en " + DOC);
  }
  return document.replace(FOOTER, renderFooter(count, now));
}

function main(argv) {
  const check = argv.includes("--check");
  const dry = argv.includes("--dry");
  const repo = argv.find((arg) => arg.startsWith("--repo="))?.slice("--repo=".length);
  const now = new Date();
  let pullRequests;
  try {
    pullRequests = fetchOpenPullRequests(validateRepo(repo));
  } catch (error) {
    console.error((error instanceof Error ? error.message : String(error)));
    return 1;
  }
  const table = renderTable(pullRequests);
  const document = fs.readFileSync(DOC, "utf8");

  if (check) {
    const currentHeading = HEADING.exec(document)?.[0];
    const block = blockPattern(START, END).exec(document)?.[0] ?? "";
    const listed = [...block.matchAll(/\| \d+ \| \[#(\d+)\]/g)].map((match) => Number(match[1]));
    if (currentHeading !== table.heading) {
      console.error('merge-plan desactualizado: cabecera "' + (currentHeading ?? "?") + '", esperada "' + table.heading + '"');
      return 1;
    }
    if (listed.length !== table.ordered.length || listed.some((number, index) => number !== table.ordered[index])) {
      const firstDiff = table.ordered.findIndex((number, index) => listed[index] !== number);
      console.error(
        "merge-plan desactualizado: orden/PRs distintos en la posicion " + (firstDiff + 1) +
          " (documento #" + (listed[firstDiff] ?? "—") + " vs GitHub #" + (table.ordered[firstDiff] ?? "—") + ").",
      );
      return 1;
    }
    const currentChains = blockPattern(CHAINS_START, CHAINS_END).exec(document)?.[0];
    if (currentChains !== renderChains(pullRequests)) {
      console.error("merge-plan desactualizado: la seccion de cadenas no coincide con el grafo actual.");
      return 1;
    }
    const currentFooter = FOOTER.exec(document)?.[0];
    if (currentFooter === undefined) {
      console.error("merge-plan desactualizado: falta el pie \"*Generado por ...*\".");
      return 1;
    }
    const withoutDate = (value) => value.replace(/\d{4}-\d{2}-\d{2}/g, "<date>");
    if (withoutDate(currentFooter) !== withoutDate(renderFooter(table.ordered.length, now))) {
      console.error("merge-plan desactualizado: el pie no coincide con el recuento de PRs.");
      return 1;
    }
    console.log("merge-plan al dia (" + table.ordered.length + " PRs abiertos).");
    return 0;
  }

  if (dry) {
    console.log(table.heading);
    console.log(table.body);
    return 0;
  }

  const output = replaceFooter(
    replaceChains(replaceBlock(document, table), pullRequests),
    table.ordered.length,
    now,
  ).replace(/\s*$/, "\n");
  fs.writeFileSync(DOC, output);
  console.log("merge-plan regenerado (" + table.ordered.length + " PRs abiertos).");
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { orderPullRequests, renderChains, renderFooter, renderTable, validateRepo };
