#!/usr/bin/env node
"use strict";

// Emit a per-round markdown summary of Software Factory throughput
// (issues created, PRs open/merged, merge latency, test files touched).
// Reads the factory state.json and augments it with GitHub PR data via the
// `gh` CLI. Use --offline to skip GitHub lookups (latency/test counts show n/a).
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const TEST_FILE_PATTERN = /(^|\/)test\/|\.(test|spec)\.[cm]?[jt]sx?$/;

function usage() {
  return [
    "Usage: node scripts/factory-metrics.cjs [options]",
    "",
    "Options:",
    "  --state <path>  factory state.json (default: <repo>/.software-factory/state.json)",
    "  --out <path>    also write the markdown table to this file",
    "  --repo <slug>   override the repository slug from state.json",
    "  --offline       do not call gh; skip merge latency and test-file metrics",
    "  --help          show this help",
  ].join("\n");
}

function parseArgs(argv) {
  const options = { state: null, out: null, repo: null, offline: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--offline") {
      options.offline = true;
    } else if (arg === "--state" || arg === "--out" || arg === "--repo") {
      options[arg.slice(2)] = argv[++i];
      if (options[arg.slice(2)] === undefined) {
        throw new Error(`${arg} requires a value.`);
      }
    } else {
      throw new Error(`Unknown argument "${arg}".`);
    }
  }
  return options;
}

function defaultStatePath() {
  const repoRoot = path.resolve(__dirname, "..");
  return path.join(repoRoot, ".software-factory", "state.json");
}

function loadState(statePath) {
  if (!fs.existsSync(statePath)) {
    throw new Error(`state.json not found at ${statePath}. Pass --state <path>.`);
  }
  return JSON.parse(fs.readFileSync(statePath, "utf8"));
}

function prNumberFromTask(task) {
  const pr = task?.meta?.pr;
  if (!pr) return null;
  if (typeof pr.number === "number") return pr.number;
  const match = /\/pull\/(\d+)/.exec(String(pr.url ?? ""));
  return match ? Number(match[1]) : null;
}

function fetchPullRequest(repo, number) {
  const result = spawnSync(
    "gh",
    ["pr", "view", String(number), "--repo", repo, "--json", "state,createdAt,mergedAt,files"],
    { encoding: "utf8" },
  );
  if (result.status !== 0) {
    return null;
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    return null;
  }
}

function testFilesChanged(pr) {
  const files = Array.isArray(pr?.files) ? pr.files : [];
  return files.filter((file) => TEST_FILE_PATTERN.test(String(file?.path ?? file ?? ""))).length;
}

function mergeLatencyMinutes(pr) {
  if (!pr?.mergedAt || !pr?.createdAt) return null;
  const created = Date.parse(pr.createdAt);
  const merged = Date.parse(pr.mergedAt);
  if (Number.isNaN(created) || Number.isNaN(merged) || merged < created) return null;
  return (merged - created) / 60000;
}

function formatLatency(minutes) {
  if (minutes === null || minutes === undefined) return "n/a";
  if (minutes < 90) return `${Math.round(minutes)} min`;
  return `${(minutes / 60).toFixed(1)} h`;
}

function buildMetrics(state, pullRequests, failedPrs) {
  const failed = failedPrs instanceof Set ? failedPrs : new Set(failedPrs ?? []);
  const repo = state.repo ?? "unknown/unknown";
  const byRound = new Map();
  for (const task of state.tasks ?? []) {
    const round = task.round ?? 0;
    if (!byRound.has(round)) {
      byRound.set(round, { issues: 0, prs: new Set(), open: 0, merged: 0, latencies: [], testFiles: 0, unknownPrs: [] });
    }
    const entry = byRound.get(round);
    if (task.issue?.number) entry.issues += 1;
    const prNumber = prNumberFromTask(task);
    if (prNumber === null) continue;
    entry.prs.add(prNumber);
    const pr = pullRequests?.get(prNumber) ?? null;
    if (!pr) {
      entry.unknownPrs.push(prNumber);
      continue;
    }
    if (pr.state === "MERGED") {
      entry.merged += 1;
      const latency = mergeLatencyMinutes(pr);
      if (latency !== null) entry.latencies.push(latency);
    } else if (pr.state === "OPEN") {
      entry.open += 1;
    }
    entry.testFiles += testFilesChanged(pr);
  }
  const unknownPrs = [];
  const rows = [...byRound.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([round, entry]) => {
      unknownPrs.push(...entry.unknownPrs);
      return {
        round,
        issues: entry.issues,
        prs: entry.prs.size,
        open: entry.open,
        merged: entry.merged,
        avgLatency:
          entry.latencies.length > 0
            ? entry.latencies.reduce((sum, m) => sum + m, 0) / entry.latencies.length
            : null,
        testFiles: entry.testFiles,
        unknownPrs: entry.unknownPrs.length,
        unknownPrList: [...entry.unknownPrs],
      };
    });
  return {
    repo,
    round: state.round ?? rows.at(-1)?.round ?? 0,
    rows,
    unknownPrs,
    ghDegraded: failed.size > 0,
    failedPrs: [...failed],
  };
}

function renderTable(metrics) {
  const lines = [];
  lines.push(`# Factory metrics — round ${metrics.round} (${metrics.repo})`);
  lines.push("");
  lines.push("| Round | Issues | PRs | Open | Merged | Avg merge latency | Test files changed | Unknown PRs |");
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const row of metrics.rows) {
    lines.push(
      `| ${row.round} | ${row.issues} | ${row.prs} | ${row.open} | ${row.merged} | ${formatLatency(row.avgLatency)} | ${row.testFiles} | ${row.unknownPrs ?? 0} |`,
    );
  }
  const totalIssues = metrics.rows.reduce((sum, r) => sum + r.issues, 0);
  const totalPrs = metrics.rows.reduce((sum, r) => sum + r.prs, 0);
  const totalOpen = metrics.rows.reduce((sum, r) => sum + r.open, 0);
  const totalMerged = metrics.rows.reduce((sum, r) => sum + r.merged, 0);
  const totalTests = metrics.rows.reduce((sum, r) => sum + r.testFiles, 0);
  const totalUnknown = metrics.rows.reduce((sum, r) => sum + (r.unknownPrs ?? 0), 0);
  lines.push(
    `| **Total** | **${totalIssues}** | **${totalPrs}** | **${totalOpen}** | **${totalMerged}** | — | **${totalTests}** | **${totalUnknown}** |`,
  );
  const unknownPrs = metrics.unknownPrs ?? [];
  if (unknownPrs.length > 0) {
    lines.push("");
    lines.push(`Unknown PRs: ${unknownPrs.map((n) => `#${n}`).join(", ")}`);
  }
  if (metrics.ghDegraded) {
    const failedList = (metrics.failedPrs ?? []).map((n) => `#${n}`).join(", ");
    lines.push(`⚠ gh source degraded: PR data unavailable${failedList ? ` for ${failedList}` : ""} (gh call failed; check \`gh auth status\`).`);
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const options = parseArgs(argv);
  if (options.help) {
    process.stdout.write(`${usage()}\n`);
    return 0;
  }
  const statePath = options.state ?? defaultStatePath();
  const state = loadState(statePath);
  const repo = options.repo ?? state.repo ?? null;
  const pullRequests = new Map();
  const failedPrs = new Set();
  if (!options.offline) {
    if (!repo) throw new Error("Repository slug unknown; pass --repo <owner/name>.");
    const numbers = new Set();
    for (const task of state.tasks ?? []) {
      const prNumber = prNumberFromTask(task);
      if (prNumber !== null) numbers.add(prNumber);
    }
    for (const number of numbers) {
      const pr = fetchPullRequest(repo, number);
      if (pr === null) failedPrs.add(number);
      pullRequests.set(number, pr);
    }
  }
  const metrics = buildMetrics(state, pullRequests, failedPrs);
  const table = renderTable(metrics);
  process.stdout.write(table);
  if (options.out) {
    fs.mkdirSync(path.dirname(path.resolve(options.out)), { recursive: true });
    fs.writeFileSync(options.out, table, "utf8");
  }
  return 0;
}

if (require.main === module) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`${error?.message ?? error}\n`);
    process.exitCode = 1;
  }
}

module.exports = { buildMetrics, renderTable, formatLatency, mergeLatencyMinutes, parseArgs, prNumberFromTask, usage };