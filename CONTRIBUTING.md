# Contributing

Thanks for helping improve NaN Builders for VS Code. This repository is community-maintained; please keep changes small, reviewable, and focused on one outcome.

## Before you start

1. Search [open issues](https://github.com/svg153/nan-vscode/issues) before creating a duplicate.
2. For a new outcome, create or update an issue using the repository's [GSD issue skill](.codex/skills/gsd-issues/SKILL.md).
3. Read [`AGENTS.md`](AGENTS.md) for the issue, branch, validation, and PR conventions.

The reusable agent instructions live in `.codex/skills/gsd-issues/SKILL.md`. They define the issue headings, labels, acceptance criteria, and definition of done used by this repository.

## Development workflow

```bash
npm ci
npm run check
npm run package
```

`npm run check` runs the headless-safe gates only (clean, compile, workflow verification, lint, unit and extension tests), so it passes on machines without VS Code Insiders. The Insiders integration is opt-in: run `npm run test:insiders`, or `npm run check:full` for `check` plus Insiders. CI runs the Insiders host as its own step.

`npm run package` ships exactly what `.vscodeignore` permits: the compiled `out/**`, `media/**`, `walkthrough/**` and the manifest. Operational directories (`.software-factory/**`, `.github/**`, `docs/**`, `scripts/**`, `src/**`, `test/**`) must stay listed there; `test/vscodeignore.test.ts` fails when one is removed (#591).

For interactive extension work, open the repository in VS Code and press `F5` to launch an Extension Development Host.

CI publishes a lockfile-based dependency audit report with package, severity, dependency type, and installed path. Existing advisories are non-blocking while maintainers triage the baseline; see [`docs/DEPENDENCY-AUDIT.md`](docs/DEPENDENCY-AUDIT.md). Separately, the Dependency review workflow blocks PRs that **introduce new** vulnerable versions, and dependency updates themselves arrive through Renovate with supply-chain cooldowns (3/7/14 days by semver bump) plus npm's `min-release-age` guard on lockfile regeneration — see [`docs/agentic-pipeline.md`](docs/agentic-pipeline.md#dependency-updates--supply-chain).

Create a branch named `codex/<short-topic>` and keep commits small. Commit messages and PR titles must follow [Conventional Commits](https://www.conventionalcommits.org/); Husky validates local commits and CI validates the complete PR.

## Node.js versions

`package.json` declares `engines.vscode` but no `engines.node`; the Node version is governed by CI:

- First-party workflows — `.github/workflows/ci.yml`, `conventional-commits.yml`, `release.yml`, and `publish-stable.yml` — pin `node-version: 26` via `actions/setup-node`. That is the single tested version and the source of truth for local development (`npm run check`).
- Generated lock workflows (`copilot-triage.lock.yml`, `feature-scout.lock.yml`) are pinned to Node 24 by their generator; do not edit them by hand.

To change the Node version, update `node-version` in the first-party workflow files above. If `engines.node` is ever added to `package.json`, it must stay at or below the lowest version tested in CI.

## Pull requests

- Link the issue with `Fixes #N` or `Refs #N`.
- Explain the user-visible result and list validation commands.
- Update README or `docs/` when behavior, configuration, or limitations change.
- Do not include API keys, cookies, personal data, or generated secrets.
- Keep the PR mergeable with the repository ruleset: PR-only changes, required checks, resolved review threads, and squash merge.

All files are covered by `.github/CODEOWNERS`. The repository owner reviews external contributions; the owner may use the configured ruleset bypass for self-authored PRs.

## Releases and documentation

Releases are automated by Semantic Release from `main`. The generated [`CHANGELOG.md`](CHANGELOG.md) records release notes from Conventional Commits; do not edit generated release entries by hand. The version is always read from the package being built; never hard-code a release number.

### Marketplace publishing

After validating the preview (Install from VSIX in a disposable profile, see below), the maintainer promotes a stable release manually: **Actions → Publish stable to Marketplace → Run workflow** with the release tag (e.g. `v1.6.0`). The job is bound to the `marketplace` GitHub Environment; configure required reviewers there so publishing also needs an explicit approval click. The repository variable `MARKETPLACE_PUBLISH_ENABLED` and the old automatic publishing job were removed; delete the variable if it still exists.

- A repository administrator must create the `marketplace` environment, add required reviewers, and disable administrator bypass where repository policy allows. The workflow reference alone does not configure or enforce those environment rules.
- `VSCE_PAT` must be an Azure DevOps personal access token with the **Marketplace: Manage** scope for the `svg153` publisher (`vsce verify-pat svg153` runs first). The value is masked in logs and must never be committed or printed.
- Microsoft Entra ID workload identity federation (`vsce publish --azure-credential`) is the preferred long-term credential once the publisher is linked to Entra ID; global Azure DevOps PATs are scheduled for retirement on 2026-12-01.
- The listing is a community publication under `svg153`; keep README and Marketplace wording accurate about ownership and support.

### Rollback

To withdraw a bad Marketplace release, unpublish that exact version and ship a fix through the normal flow:

```bash
npx vsce unpublish svg153.nan-builders-vscode@<version>
```

Keep the GitHub Release in place as the artifact and audit trail. Never rewrite or delete published Marketplace versions by re-tagging old commits.

### Manual VSIX validation

```bash
npm run check
npm run package
npx vsce ls --no-dependencies
```

Confirm the file list contains only runtime output, branding, README, LICENSE, and `package.json`—no source, tests, CI files, or editor config.

### Disposable-profile smoke test

Install the candidate VSIX into a throwaway profile instead of your daily one:

```bash
code --user-data-dir "$TEMP/nan-vscode-profile" --extensions-dir "$TEMP/nan-vscode-exts" --install-extension nan-builders-vscode-<version>.vsix
```

In that window verify activation, **NaN Builders: Manage Provider**, Chat/Agent model selection, remote-host fallback, and uninstall/reinstall. Delete both temp directories afterwards.

Project policy and research live in [`docs/`](docs/):

- [`docs/REPOSITORY.md`](docs/REPOSITORY.md): merge policy, ruleset, topics, and labels.
- [`docs/AI-DEV-WORKFLOW.md`](docs/AI-DEV-WORKFLOW.md): the AI-assisted development loop (GSD issues, factory phases, gates, review subagents).
- [`docs/agentic-pipeline.md`](docs/agentic-pipeline.md): automated discovery → Copilot PR → preview → promote pipeline.
- [`docs/VALIDATION.md`](docs/VALIDATION.md): local validation checklist.
- [`docs/PROVIDER-RESEARCH.md`](docs/PROVIDER-RESEARCH.md): provider and VS Code API research.
- [`docs/DECISIONS.md`](docs/DECISIONS.md): implementation decisions.
