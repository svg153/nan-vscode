# AI-assisted development workflow

How work flows through this repository when it is driven by AI agents (the
maintainer's own agents, the Copilot coding agent, and the Software Factory
loop). This document is the standalone reference: a new contributor or agent
should be able to follow the loop without any chat context.

Related documents: [`CONTRIBUTING.md`](../CONTRIBUTING.md) (human contribution
rules), [`AGENTS.md`](../AGENTS.md) (agent contract and issue format),
[`docs/agentic-pipeline.md`](agentic-pipeline.md) (the GitHub Actions side of
the pipeline), and
[`.codex/skills/gsd-issues/SKILL.md`](../.codex/skills/gsd-issues/SKILL.md)
(the reusable GSD skill).

## The GSD issue loop

Every piece of work is one issue with one user-visible outcome:

1. **Search first.** Check open and closed issues for the same outcome before
   creating a new one (`gh issue list --search "..."`).
2. **Write the issue** in the GSD format (see [`AGENTS.md`](../AGENTS.md)):
   Conventional Commit title `type(scope): imperative outcome` and body
   headings `Context / Goal / Scope / Non-goals / Acceptance criteria /
   Validation / Dependencies / Definition of done`. Acceptance criteria are
   testable Given/When/Then checkboxes.
3. **Label it** with exactly one type label (`type:feature`, `type:bug`,
   `type:docs`, `type:chore`, `type:research`), one area label (`area:provider`,
   `area:usage`, `area:completion`, `area:docs`, `area:release`,
   `area:governance`), and one priority (`priority:p1`–`priority:p3`).
4. **Implement** on a branch, one issue per branch.
5. **Open a PR** that links the issue with `Closes #<n>`, uses a Conventional
   Commit title, and includes test evidence. The issue body stays the source of
   truth for scope.

## Branches, commits, and PRs

- Branch per issue: `codex/<short-topic>` for manual/agent work,
  `task/issue-<n>` for Software Factory work orders.
- Commit messages and PR titles must pass Conventional Commits validation
  (Husky + commitlint locally, CI on the PR). Types: `feat`, `fix`, `docs`,
  `chore`, `ci`, `refactor`, `perf`, `test`, `build`. The `subject-case`
  rule is disabled in `.commitlintrc.json` so Dependabot's capitalized
  `Bump ...` commit subjects pass validation; keep manual subjects lowercase.
- Small commits, one logical change each. Squash merge keeps the PR title and
  description as the resulting commit.
- Never commit API keys, session cookies, tokens, or real user data — not in
  code, issues, tests, screenshots, or logs.
- PRs are opened, reviewed, and merged through the repository ruleset:
  PR-only changes, required checks, resolved review threads, human approval.
  Agents never merge their own PRs.

## Validation gates

Run these before requesting review:

```bash
npm ci
npm run check     # clean + tsc + unit + extension + VS Code Insiders tests
npm run package   # vsce package --no-dependencies (VSIX build)
```

`npm run check` includes the Insiders integration suite (~2 minutes).
Docs-only changes still compile via the pre-commit hook (`tsc`). Test layout:
`test/*.test.ts` compiles to `out/test/*.test.js`; unit tests run with
`node --test out/test/*.test.js`.

## The Software Factory loop

The Software Factory (`.software-factory/` state, runner at
`~/.copilot/extensions/software-factory/runner/sf.mjs`) orchestrates rounds of
autonomous improvement. State lives only in `.software-factory/` (gitignored).
Phases, in order:

| Phase | What happens |
| --- | --- |
| `discover` | 10 prioritized weaknesses with `file:line` evidence, read-only. |
| `plan` | 6–12 issues drafted in `.software-factory/issues-draft.json`, organized in dependency waves (`id` + `depends_on`). |
| `grill` | Self-critique of the draft: objections, answers, recommended option; dependency-graph audit (no cycles, topological order). |
| `issues` | Mechanical: the runner creates the drafted issues with `gh issue create`, adopts existing issue numbers, and resolves the dependency graph. |
| `implement` | One work order per claimable issue (dependencies first, as waves). Each order: branch `task/issue-<n>`, implement, gates, PR with `Closes #n`, register the PR with `sf.mjs pr`, consume review feedback, write the result file, `sf.mjs complete`. |
| `review` | Code-review and security-review subagents over the round's PRs; new opportunities go to the next round's draft; verdict to continue or stop. |

Runner commands (from the repository root):

```bash
node <runner>/sf.mjs start  <repo>    # begin (or resume) the loop
node <runner>/sf.mjs next   <repo>    # claimable work orders for the current phase
node <runner>/sf.mjs complete <repo> <taskId>   # mark a work order done
node <runner>/sf.mjs pr     <repo> <taskId> <url>  # register the PR so feedback is consumed
```

Blocked work orders (unmet dependencies) are returned in the `next` payload's
`blocked` array and are only issued once their dependencies complete. Stack a
branch on `origin/task/issue-<dep>` when the dependency is not yet in the base
branch, and note the stacking in the PR description.

## Review subagents

Two specialized review passes are used, mainly in the factory `review` phase
and for high-risk changes:

- **code-review** — reads the staged/unstaged changes or branch diff and looks
  for high-confidence bugs and logic errors. Its findings are triaged: valid
  and in-scope findings are fixed on the PR branch; out-of-scope suggestions
  are answered with a reasoned rejection and queued as `deferred-feedback`
  draft items for the next round.
- **security-review** — invoked for vulnerability requests or security-focused
  changes even without a diff. Findings are reported with severity, file, and
  lines; secrets are never quoted in reports.

Feedback consumption is a mandatory step per PR: read reviews and comments,
list unresolved review threads, fix or defer each finding in one pass, and
record the outcome in the work order's result file
(`.software-factory/results/<taskId>.md`).

## Safety limits

- No merging without the repository's ruleset and human approval.
- `gh` permission failures are recorded on the work order (`complete --fail`),
  never silently skipped.
- The factory never works outside `.software-factory/` state plus the tracked
  repository files; the repo's `.gitignore` must keep `.software-factory/` out
  of commits.
- Maximum rounds are capped by the factory configuration; `pause` stops
  recruitment after the current work order.