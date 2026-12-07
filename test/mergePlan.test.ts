import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

interface PullRequestLike {
  number: number;
  title: string;
  baseRefName: string;
  headRefName: string;
  isDraft?: boolean;
  mergeable?: string;
  url: string;
}

interface MergePlan {
  orderPullRequests(pullRequests: PullRequestLike[]): number[];
  renderChains(pullRequests: PullRequestLike[]): string;
  renderFooter(count: number, now?: Date): string;
  renderTable(pullRequests: PullRequestLike[]): { ordered: number[]; heading: string; body: string };
  validateRepo(repo: string | undefined): string | undefined;
}

const mergePlan = createRequire(__filename)("../../scripts/merge-plan.cjs") as MergePlan;

function pullRequest(number: number, baseRefName: string, headRefName = `task/issue-${number}`): PullRequestLike {
  return {
    number,
    title: `PR ${number}`,
    baseRefName,
    headRefName,
    mergeable: "MERGEABLE",
    url: `https://github.com/svg153/nan-vscode/pull/${number}`,
  };
}

test("orderPullRequests puts a base PR before the PR stacked on its head", () => {
  const ordered = mergePlan.orderPullRequests([
    pullRequest(10, "task/issue-2"),
    pullRequest(2, "main"),
    pullRequest(3, "main"),
  ]);

  assert.deepEqual(ordered, [2, 3, 10]);
});

test("orderPullRequests resolves a three-level stack and keeps main PRs by number", () => {
  const ordered = mergePlan.orderPullRequests([
    pullRequest(30, "task/issue-20"),
    pullRequest(20, "task/issue-10"),
    pullRequest(10, "main"),
    pullRequest(5, "main"),
  ]);

  assert.deepEqual(ordered, [5, 10, 20, 30]);
});

test("orderPullRequests never drops a PR whose base is not an open PR", () => {
  const ordered = mergePlan.orderPullRequests([
    pullRequest(7, "task/issue-999"),
    pullRequest(8, "main"),
  ]);

  assert.deepEqual([...ordered].sort((a, b) => a - b), [7, 8]);
  assert.equal(ordered.length, 2);
});

test("renderTable reports the count, dependency and mergeable state", () => {
  const table = mergePlan.renderTable([pullRequest(10, "task/issue-2"), pullRequest(2, "main")]);

  assert.equal(table.heading, "## Tabla de PRs abiertos (2, orden topológico)");
  assert.match(table.body, /^\| Pos \| PR \| Título \| Base \| Base PR \| Depende de \| Mergeable \|$/m);
  assert.match(table.body, /^\| 1 \| \[#2\]\(.*\/2\) \| PR 2 \| `main` \| main \| — \| MERGEABLE \|$/m);
  assert.match(table.body, /^\| 2 \| \[#10\]\(.*\/10\) \| PR 10 \| `task\/issue-2` \| #2 \| #2 \| MERGEABLE \|$/m);
});

test("renderChains lists root-to-leaf stacks and counts loose PRs", () => {
  const chains = mergePlan.renderChains([
    pullRequest(10, "task/issue-2"),
    pullRequest(2, "main"),
    pullRequest(5, "main"),
  ]);

  assert.match(chains, /^<!-- merge-plan-chains:start -->$/m);
  assert.match(chains, /^- #2 → #10$/m);
  assert.match(chains, /1 PR\(s\) sin dependientes no se listan\./);
  assert.equal(chains.includes("#5 →"), false, "a single PR is not a chain");
  assert.match(chains, /^<!-- merge-plan-chains:end -->$/m);
});

test("renderChains follows every branch when a PR has two stacked children", () => {
  const chains = mergePlan.renderChains([
    pullRequest(100, "main"),
    pullRequest(200, "task/issue-100"),
    pullRequest(300, "task/issue-100"),
    pullRequest(400, "task/issue-300"),
  ]);

  assert.match(chains, /^- #100 → #200$/m, "short branch is emitted");
  assert.match(chains, /^- #100 → #300 → #400$/m, "long branch is emitted");
  assert.match(chains, /0 PR\(s\) sin dependientes no se listan\./);
});

test("renderChains counts every PR as listed or unlisted, never both", () => {
  const pullRequests = [
    pullRequest(1, "main"),
    pullRequest(2, "main"),
    pullRequest(3, "main"),
    pullRequest(9, "main"),
    pullRequest(11, "task/issue-1"),
    pullRequest(12, "task/issue-1"),
    pullRequest(21, "task/issue-2"),
    pullRequest(31, "task/issue-3"),
  ];
  const chains = mergePlan.renderChains(pullRequests);
  const listed = new Set(
    [...chains.matchAll(/#(\d+)/g)].map((match) => Number(match[1])),
  );
  const reported = Number(/^.*?(\d+) PR\(s\) sin dependientes no se listan\.$/m.exec(chains)?.[1]);

  assert.equal(listed.size + reported, pullRequests.length);
  assert.equal(reported, 1);
});

test("validateRepo accepts owner/repo and rejects shell metacharacters", () => {
  assert.equal(mergePlan.validateRepo("svg153/nan-vscode"), "svg153/nan-vscode");
  assert.equal(mergePlan.validateRepo(undefined), undefined);
  assert.throws(() => mergePlan.validateRepo("a/b; echo pwned"), /owner\/repo/);
  assert.throws(() => mergePlan.validateRepo("a/b && rm -rf /"), /owner\/repo/);
  assert.throws(() => mergePlan.validateRepo("a/b|c"), /owner\/repo/);
});

test("renderFooter records the date and the PR count", () => {
  const footer = mergePlan.renderFooter(7, new Date("2026-12-07T10:00:00Z"));

  assert.match(footer, /scripts\/merge-plan\.cjs/);
  assert.match(footer, /2026-12-07/);
  assert.match(footer, /7 PRs abiertos/);
  assert.match(footer, /^\*.*\*$/);
});
