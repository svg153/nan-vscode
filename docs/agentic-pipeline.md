# Agentic feature pipeline

End-to-end automation for discovering, implementing, validating and shipping
features, built on [GitHub Agentic Workflows](https://github.github.com/gh-aw/)
(`gh aw`), the Copilot coding agent and Copilot code review. Every step that
can break a user's VS Code keeps a human gate.

```mermaid
graph LR
  A[feature-scout<br/>daily cron] -->|creates GSD issue| B[Issue triaged<br/>by maintainer]
  B -->|label agent:ready| C[copilot-triage<br/>assigns Copilot]
  C --> D[Copilot coding agent<br/>opens PR]
  D --> E[CI: compile, unit and extension tests<br/>plus VS Code Insiders integration]
  E --> F[Copilot code review]
  F -->|human approves| G[auto-merge squash]
  G --> H[semantic-release<br/>stable GitHub release]
  H --> I[preview job<br/>Marketplace pre-release<br/>+ rolling VSIX]
  I --> J[you validate the pre-release<br/>in VS Code]
  J --> K[publish-stable.yml<br/>1 click + env approval]
  K --> L[Marketplace stable]
```

## Components

| Piece | File | Trigger |
| --- | --- | --- |
| Feature discovery agent | `.github/workflows/feature-scout.md` | Daily (fuzzy) + manual |
| Copilot hand-off agent | `.github/workflows/copilot-triage.md` | Issue labeled `agent:ready` |
| Dependency updates | Renovate (`renovate.json`) + npm `min-release-age` (`.npmrc`) | Cooldown-gated, see below |
| Advisory gate on PRs | `.github/workflows/dependency-review.yml` | Every pull request |
| Marketplace pre-release | `.github/workflows/release.yml` (`preview` job) | Every merge to `main` that cuts a release |
| Preview VSIX (rolling) | `.github/workflows/release.yml` (`preview` job) | Same run, attached to the `preview` release |
| Stable promotion | `.github/workflows/publish-stable.yml` | Manual dispatch + environment approval |

- `feature-scout` scans merged PRs and open issues/PRs from the last 7 days
  and files **up to 3** new issues per run in the GSD format, deduplicating
  against **open PRs** so parallel work streams (e.g. provider UI + NaN
  builder endpoints) are never double-filed. It never labels issues
  `agent:ready`; that stays a human decision.
- `copilot-triage` validates a `agent:ready` issue (labels + acceptance
  criteria) and assigns the Copilot coding agent, which opens a linked PR in
  the cloud and reacts to review comments.
- CI is the "does it break VS Code" gate: it compiles, runs unit and extension
  tests, launches a real VS Code Insiders integration host
  (`scripts/run-insiders-integration.cjs`) as its own step, and
  `npm run package` proves the VSIX builds. The headless-safe `npm run check`
  (clean → compile → verify:workflows → lint → unit → extension) does not require
  Insiders.

## Release channels and versioning

`semantic-release` owns the version. It does not commit version bumps, so
`package.json` in the repository always lags the last tag.

| Channel | Version | How a user gets it |
| --- | --- | --- |
| Stable | `v1.12.0` (the release tag) | Normal Marketplace install/update |
| Pre-release | `1.12.1000` (tag + 1000 patches) | *Switch to Pre-Release Version*, or the `preview` release VSIX |

The Marketplace **does not accept semver prerelease tags** (`1.12.1-preview.3`
is rejected), which is why the preview channel publishes a plain numeric version
instead of a suffixed one; `scripts/marketplace-version.cjs` derives it from the
tag. It also requires pre-release and regular versions to **differ**, so the
preview lane sits 1000 patches above the tag (`PREVIEW_PATCH_OFFSET`): the
preview of `v1.12.0` is `1.12.1000` and the preview of `v1.12.1` is
`1.12.1001`.

Publishing "tag + 1 patch" would be wrong: the preview of `v1.12.0` (`1.12.1`)
and the stable build of the next fix release (`1.12.1`) would be the same
number, and `vsce publish --skip-duplicate` compares version and target — not
channel — so the validated stable artifact would be skipped as a duplicate. The
offset keeps the lanes disjoint and monotonic (`1.12.1001 < 1.13.1000`), the
same shape as the Marketplace's own even/odd-minor recommendation. Because the
pre-release is numerically higher, pre-release users are never silently
downgraded when a stable version ships, and they keep getting previews until
they switch back. Publishing `1.12.0` as stable while `1.12.1000` exists as a
pre-release is explicitly allowed by the Marketplace.

### Release workflow concurrency

The automatic release workflow uses the repository-wide `marketplace-release`
concurrency group with `cancel-in-progress: false`. This serializes
`semantic-release`, the Marketplace preview publish, and the rolling `preview`
GitHub Release update as one operation. If several pushes arrive while a run is
active, GitHub keeps only the newest pending run; that run sees the accumulated
commits on `main`. An in-flight publish is never cancelled by a newer push.

Stable promotion uses a separate `marketplace-stable-promotion` group, so two
manual promotions cannot publish concurrently. The two groups are intentionally
independent: stable promotion remains protected by the `marketplace` environment
approval and is not coupled to the automatic preview queue. These controls do
not change either Trusted Publishing policy because workflow filenames and the
stable environment remain unchanged.

## Billing and model provider

An agentic run has two independent costs: GitHub Actions minutes and AI
inference. This repository is **public** and owned by a **user account**, which
decides how each one is billed.

| Cost | Public repository | Private repository |
| --- | --- | --- |
| Standard GitHub-hosted runner (`ubuntu-latest`) | Free and unlimited | Draws from included compute usage (~$0.006/min Linux) |
| Copilot inference | Billed in **AI Credits** (1 AIC = $0.01) against the PAT owner's Copilot allowance | Same |
| NaN Builders gateway inference (draft) | Billed in NaN credits to the NaN account | Same |

Being public makes the **runner minutes** free. It does **not** make inference
free: both workflows call Copilot, and Copilot usage is measured in AI Credits
on every repository, public or private. The only genuinely free path is a
deterministic workflow that never invokes an agent.

### Model selection

Both workflows pin no model, and gh-aw v1.3.x would answer that by routing the
model per task (`goal: cost`, `mode: auto`) on Copilot inference. The workloads
here are narrow and their budgets are hand-sized, so the frontmatter keeps the
pre-v1.3 behavior instead:

```yaml
engine:
  id: copilot
  model-routing: false
```

That leaves one fixed engine and model per workflow, overridable at run time
with the `GH_AW_MODEL_AGENT_COPILOT` (agent) or `GH_AW_DEFAULT_MODEL_COPILOT`
(default) repository variables. `engine.model-routing: false` needs the
`model-routing` key under an object-form `engine:` block; a bare `engine:
model-routing: false` fails to compile.

### Cost guardrails

Both workflows therefore declare a budget instead of inheriting the 1000 AIC
($10) default per run:

| Workflow | `max-ai-credits` (main agent) | `max-daily-ai-credits` |
| --- | --- | --- |
| `copilot-triage` | 150 | 300 |
| `feature-scout` | 400 | 400 |

`max-ai-credits` is the AWF budget for a single run; AWF warns the agent at
80/90/95/99%. `max-daily-ai-credits` sums the previous 24 hours of the same
workflow and skips the agent job once the threshold is crossed. Both are
top-level frontmatter fields, so recompile with `gh aw compile --strict` after
changing them.

Two details matter before reading 150/400 AIC as a per-run ceiling:

**The cap covers the main agent, not the whole run.** Threat detection runs in
its own job with a separate allowance that defaults to 400 AIC. Both lock files
read it from the same repository-variable override in the detection job:

```yaml
GH_AW_MAX_AI_CREDITS: ${{ vars.GH_AW_DEFAULT_DETECTION_MAX_AI_CREDITS || '400' }}
```

So a run that emits safe outputs can consume the agent budget
(`150` for `copilot-triage`, `400` for `feature-scout`) **plus** up to 400 AIC
of detection. To tighten the detection side, set the
`GH_AW_DEFAULT_DETECTION_MAX_AI_CREDITS` repository variable; there is no
per-workflow frontmatter field for it, so `gh aw compile` will not preserve a
hand edit to the lock file.

**Manual dispatch bypasses the daily guardrail.** In the pinned gh-aw v1.3.1
runtime the daily AIC guardrail is skipped for `workflow_dispatch`, and
`feature-scout` exposes that trigger next to its daily `schedule`. A maintainer
can therefore keep launching scout runs after the 400 AIC daily threshold is
crossed; those runs still enforce the per-run `max-ai-credits` limit on the
agent, but the 24-hour sum stops being a hard stop. `copilot-triage` only
listens to `issues`, so it has no manual escape hatch.

**The guardrail fails closed when GitHub's API quota is exhausted.** gh-aw
v1.3.x reports a `quota_blocked` guardrail status when it cannot finish
accounting the previous 24 hours of runs, and both workflows gate the agent job
on that status, so an unverifiable daily sum stops the run instead of letting it
spend unmeasured. The same fail-closed path applies to threat detection, which
is deferred rather than counted as a pass when AWF attestation verification
cannot complete.

Inference auth stays on the `COPILOT_GITHUB_TOKEN` PAT. The
`permissions: copilot-requests: write` alternative authenticates with
`${{ github.token }}` and needs no secret, but it bills inference to an
**organization** Copilot tenant, so it does not apply to this user-owned
repository.

### Monitoring spend

```powershell
gh aw logs feature-scout --last 5          # AIC, duration, turns per run
gh aw audit <run-id>                       # tokens, tool calls, AIC detail
gh aw logs --start-date -30d --json | jq '.runs[] | {workflow: .workflow_name, aic: .aic}'
```

The AIC figure is computed from AWF pricing data and can differ from the
provider invoice; confirm real charges in the billing dashboard.

### Swapping the model provider (draft)

The alternative provider is our own gateway, the same OpenAI-compatible API the
extension talks to, not a third-party vendor account.

| Field | Value |
| --- | --- |
| Endpoint | `https://api.nan.builders/v1` |
| Engine | `codex` (gh-aw's OpenAI route) |
| Model | any NaN model id: `deepseek-v4-flash`, `glm5.3`, `qwen3.8-flash`, `kimi-k3.1-pro`, ... |
| Repository secret | `OPENAI_API_KEY` (or `CODEX_API_KEY`) holding a NaN API key |
| Network | `api.nan.builders` must be allowed |
| Billing | NaN credits against the NaN account, not Copilot AI Credits |

`feature-scout.md` carries this draft as a comment block:

```yaml
network:
  allowed: [defaults, api.nan.builders]

engine:
  id: codex
  model: deepseek-v4-flash
  api-target: api.nan.builders
  env:
    OPENAI_BASE_URL: https://api.nan.builders/v1
```

That frontmatter was compiled in a throwaway workflow to confirm it is real
rather than aspirational. The generated job pins
`"model_provider":"openai-proxy"` with `"wire_api":"responses"`, routes the
`openai` proxy target to `api.nan.builders`, validates `CODEX_API_KEY` or
`OPENAI_API_KEY` before the agent starts, and passes `deepseek-v4-flash`
through unchanged because `OPENAI_BASE_URL` disables model fallback.

**The one real blocker: the Responses API.** The Codex engine speaks
`/v1/responses`, not Chat Completions, and the extension only uses
`/v1/chat/completions`. Working through the extension does not prove the
gateway serves the Responses API, so verify it before enabling:

```bash
curl -sS -X POST https://api.nan.builders/v1/responses \
  -H "Authorization: Bearer $NAN_API_KEY" -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4-flash","input":"ping"}'
```

A 404 or 405 means the gateway needs a Responses-compatible bridge; until then
the swap stays blocked and the workflows stay on Copilot.

Rules for enabling the draft:

1. Store the NaN API key as the repository secret first; activation fails
   without it.
2. Replace `network: defaults`, do not add a second `network:` key, then run
   `gh aw compile <workflow> --strict`. The lock file is what actually runs.
3. `feature-scout` only. `copilot-triage` hands work to the Copilot coding
   agent through `safe-outputs: assign-to-agent`, so Copilot is load-bearing
   there.
4. Do not use a provider-keyed engine on a `pull_request`/fork trigger:
   workflows from fork PRs receive no secrets.
5. `max-ai-credits` keeps working (AWF meters whatever model is routed), but
   the NaN account is the authoritative invoice. `GET /v1/usage` with the same
   key shows the real spend.
6. Treat the NaN key as a billing credential: repository secret only, never in
   a workflow body or log, rotated from the NaN Cloud API keys page.

## Dependency updates & supply chain

Renovate (Mend app, `app/renovate`) is the single version-update bot for npm
and GitHub Actions. `.github/dependabot.yml` was removed to avoid two bots
filing competing bump PRs. Three layers keep brand-new (possibly malicious)
releases out of the codebase:

1. **Renovate cooldowns** (`renovate.json`, via `security:minimumReleaseAgeNpm`
   + rules): update PRs only appear once the release is **3 days** old (patch),
   **7 days** (minor, and GitHub Actions bumps), or **14 days** (major).
   Renovate marks pending updates with a "pending" status check instead of
   opening the PR early.
2. **npm install guard** (`.npmrc` `min-release-age=3`): even for manual
   `npm install` / lockfile refreshes — including transitive dependencies
   Renovate can't see — npm refuses versions younger than 3 days. `npm ci`
   (CI) installs the vetted lockfile unchanged, so builds never break.
   One-off exceptions: `npm install --min-release-age-exclude=pkg`.
   Requires npm >= 11.10 (Node 26 bundles 11.20; older npm ignores the key).
3. **Advisory gate** (`.github/workflows/dependency-review.yml`): every PR is
   diffed against `main` and fails if it *introduces* a package version with a
   known GitHub Advisory (severity >= moderate). The pre-existing audit
   baseline stays non-blocking per [`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md).

**Security fast lane (no delay):** Renovate's `:enableVulnerabilityAlerts`
(from `config:recommended`) raises fix PRs as soon as an advisory exists —
the cooldown explicitly does not apply to `vulnerabilityAlert` updates. For
transitive-only advisories you can additionally enable *Dependabot security
updates* in *Settings → Code security*; unlike version updates these open
immediately and don't conflict with Renovate.

**Nothing auto-merges today:** Renovate's `automerge` is off in
`config:recommended`, so every bump PR still needs the normal CI gauntlet
(the full `npm run check:full` suite including the VS Code Insiders smoke test + 
dependency review) and
your approval. If you later want low-risk churn removed, set
`"automerge": true` + `"automergeType": "branch"` for patch/minor in a
`packageRule` — the cooldowns and the advisory gate are what make that safe.

### Dependency Dashboard (issue #6)

Renovate keeps one long-lived issue — **issue #6, "Dependency Dashboard"** —
that lists every update it detected and its state. It is *bot-owned*: Renovate
rewrites the body on each run, so never hand-edit it and never close it as
"done" (Renovate reopens it). It is an intake surface, not a code deliverable —
the actionable output is the individual bump PRs it links to.

How to read each section:

- **Repository Problems** — errors from the last Renovate run. A recurring one
  here is `WARN: Branch not created because artifact update failed`: Renovate
  could not regenerate `package-lock.json` for that update, usually because it
  collides with an [`overrides`](../package.json) pin documented in
  [`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md) (e.g. `test-exclude.glob` or the
  `minimatch` pins). Do not force the branch; reconcile the lockfile locally
  (`npm install <pkg>@<ver> --min-release-age-exclude=<pkg>`, then
  `npm ls <pkg> --all` + `npm run check`) and let Renovate pick the update up,
  or record it as an exception in the audit doc.
- **Pending Status Checks** — updates held by the cooldown layers above. Check
  a box to force the PR now only when the release has genuinely aged out of the
  window; otherwise leave it pending.
- **Other Branches** — updates Renovate prepared but did not open as PRs; the
  checkboxes force-convert them into PRs.
- **Open** — the live bump PRs (each links to its PR). Use the per-branch or
  "rebase all open PRs" checkboxes to retrigger CI, not to change the diff.
- **Detected Dependencies** — the manager-by-manager inventory (dockerfile,
  github-actions, npm). It explains *why* an update exists; the
  `.github/workflows/*.lock.yml` exclusions in `renovate.json` keep the
  compiled gh-aw locks out of scope (see [agentic pipeline](#dependency-updates--supply-chain)).

Factory triage: when the dashboard is picked up as a work order, treat it as
informational. Open or advance concrete work only against a specific linked
bump PR or a `Repository Problems` warning; otherwise document the disposition
here and in [`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md) rather than editing the
issue body. The final `manual job` checkbox re-runs Renovate on demand — use it
after a lockfile or `renovate.json` change so the dashboard reflects the new
state.

## One-time repository setup (owner only)

1. **Install the CLI** (maintainers editing workflows):
   `gh extension install github/gh-aw --pin v1.3.1` — v1.3.1 is a prerelease, so
   a plain install still resolves to the older `latest` (v1.2.2) and would
   recompile the locks against the wrong runtime.
2. **Create the queue label:**
   ```powershell
   gh label create agent:ready --repo svg153/nan-vscode `
     --color "0E8A16" --description "Approved for Copilot coding agent implementation"
   ```
3. **Enable Copilot agents** in repo *Settings → Copilot → Agent workflows*:
   - Coding agent: allow repository access, "Allow access by agents" enabled.
   - Code review: enable for this repository.
4. **Branch protection on `main`** (*Settings → Branches* or rulesets):
   - Require a pull request before merging.
   - Require status checks: `test` (CI) — this includes the Insiders smoke
     test — and the Conventional Commit lint.
   - Require review from a code owner or at least 1 approving review.
     Do **not** bypass stale approvals when new commits are pushed; the
     coding agent addresses Copilot review comments automatically.
5. **Allow auto-merge**: *Settings → General → Pull Requests → Allow auto-merge*
   and *merge queue*. With it, once you approve, the agent-merge flow fixes
   any CI flake/conflict and squash-merges unattended.
6. **Marketplace credentials** (*Settings → Secrets and variables → Actions*):
   - Until at least one method below exists, the pre-release job **skips**
     publishing with a warning annotation and a job-summary note instead of
     failing; the rolling `preview` release still carries the VSIX.
   - `VSCE_PAT` at **repository** level (not only inside an environment): the
     pre-release publish runs unattended for release-producing merges and cannot wait for a
     deployment approval. Scope the token to the `svg153` publisher.
   - **Preferred: trusted publishing (OIDC).** Azure DevOps global PATs are
     retired on 2026-12-01. In the
     [publisher management portal](https://marketplace.visualstudio.com/manage)
     → *Trusted publishing*, add one policy per publishing workflow:

     | Workflow | Environment |
     | --- | --- |
     | `.github/workflows/release.yml` (pre-release) | *(leave empty)* |
     | `.github/workflows/publish-stable.yml` (stable) | `marketplace` |

     Then set the repository variable `MARKETPLACE_TRUSTED_PUBLISHING=true`.
     Both workflows authenticate with `vsce publish --oidc` (a 15-minute
     credential, no PAT) and `VSCE_PAT` can be deleted.
7. **Environments** (*Settings → Environments*):
   - `marketplace`: **create it explicitly and add your user under Required
     reviewers.** GitHub silently auto-creates an unprotected environment the
     first time a workflow references a missing one, which would remove the
     approval gate entirely — so create it *before* the first promotion. That
     review is the manual gate for *stable* publishing; the pre-release
     channel is automatic and does not use an environment.
   - `COPILOT_GITHUB_TOKEN` is **required**: both compiled agentic locks
     validate it during activation and use it for Copilot inference, so
     without it even feature discovery fails (it is not just an optional
     assignment credential).
   - `GH_AW_AGENT_TOKEN` (the assignment PAT used by `assign-to-agent`) is
     optional: set it only if `gh aw doctor` reports it is needed for your
     plan.
8. **Dependency guards**: add `dependency-review` (and keep `test`) to the
   required status checks on `main`. Optionally enable *Dependabot security
   updates* (Settings → Code security and analysis) for transitive advisory
   fixes; keep *Dependabot version updates* off so Renovate stays the only
   bump bot.

## Daily operation

- **Review discoveries**: `gh issue list --label type:feature` — scout issues
  arrive pre-filled; edit scope if needed.
- **Queue work**: `gh issue edit <n> --add-label agent:ready` → Copilot opens
  the PR on its own. Multiple ready issues run as parallel cloud sessions;
  dedup happens at PR time because each PR must pass required checks.
- **Merge**: approve the Copilot code review, then
  `gh pr merge <n> --auto --squash` (or click *Enable auto-merge*).
- **Validate a build**: a merge that cuts a release publishes the pre-release to the
  Marketplace once credentials are configured (before that, the job warns and
  skips). To test the exact artifact without
  changing your channel, download the VSIX from the
  [`preview` release](https://github.com/svg153/nan-vscode/releases/tag/preview)
  and use *Extensions: Install from VSIX…* (or
  `code --install-extension nan-builders-vscode-preview.vsix`).
- **Promote to Marketplace** (the manual gate, one click after validation):
  1. Confirm the pre-release (or the stable release VSIX) behaves.
  2. *Actions → Publish stable to Marketplace → Run workflow*. Leave the tag
     empty to promote the latest stable release, or pass one (e.g. `v1.12.0`)
     to promote an older one.
  3. Approve the pending `marketplace` deployment review. That approval is the
     "validated" signal; the VSIX published is the one `main` built.
  The release is resolved and pinned *before* the approval gate (the `resolve`
  job has no environment), so the deployment shows the exact tag it will
  publish: a release published while the approval is pending can never be
  promoted by mistake.
  The stable version is the release tag (`1.12.0`), not the pre-release version
  (`1.12.1000`), which is what keeps pre-release users on pre-releases.

## Detection Runs tracker

GitHub Agentic Workflows keeps one permanent auto-managed issue that collects every
run whose threat detection produced a warning or failure. It is self-describing and
must never be closed or assigned by hand; new runs post comments and stale entries
expire on their own.

Each comment carries one structured outcome:

- `threat_finding` — the detector flagged a real concern of a detector-defined type
  (prompt injection, secret leak, or malicious patch). This is the only category that
  calls for a security response: inspect the referenced run, confirm or dismiss it, and
  remediate the underlying workflow or input if it is genuine.
- `detector_execution_failure`, `detector_result_invalid`, `detection_outcome_unknown` —
  the detector could not complete or could not be understood. These leave the security
  assessment *incomplete*; they are neither a threat nor a clean result, so they are a
  detector-health signal, not a vulnerability.

Whether a problem blocks safe outputs depends on the workflow frontmatter:
`safe-outputs.threat-detection.continue-on-error: true` (the default) downgrades these
to warnings and lets safe outputs proceed, while `false` blocks them entirely.

**Triaging `detector_execution_failure`.** In this repository the failures recorded on
the tracker traced back to Copilot inference being unavailable — the detector agent
cannot produce a result without a valid `COPILOT_GITHUB_TOKEN` (see #123), so runs
during that window register as `agent_failure`. A separate 400 AIC detection budget is
documented in [Cost guardrails](#cost-guardrails) and was not the cause. The remedy is
operational, not a workflow edit: restore the secret, and subsequent scheduled runs
record clean detections while older entries age out. Only escalate to a code change
when the tracker shows a genuine `threat_finding`, or when detector failures persist
after inference and the detection budget are confirmed healthy.

## Marketplace publication verification

After either publishing workflow runs `vsce publish`, it queries the public
Visual Studio Marketplace Gallery extension-query endpoint:

`POST https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery?api-version=7.2-preview.1`

The request filters by the exact extension identifier (`filterType: 7`) and
requests the published version list (`flags: 1`). The verifier checks for the
exact version built for the channel; a successful `vsce publish` exit code by
itself is not treated as proof that the Gallery exposes that version.

Marketplace propagation can lag behind a successful upload. The workflow
retries up to 12 times with a 15-second delay (about three minutes), then fails
with the versions returned by the Gallery. HTTP client errors are not retried,
except rate limiting (429); transient server/network errors are retried.
`MARKETPLACE_VERIFY_ATTEMPTS` and `MARKETPLACE_VERIFY_DELAY_MS` can override
the defaults for controlled diagnostics.

The Gallery endpoint is a public Marketplace query API also used by Microsoft's
Azure DevOps client library. It is an availability check, not a guarantee that
every client/CDN edge has finished propagating the version. See the
[Gallery client implementation](https://github.com/microsoft/azure-devops-node-api/blob/master/src/Gallery/GalleryClient.ts).

## Editing agentic workflows

1. Edit the `.md` file under `.github/workflows/` (never the `.lock.yml`).
2. `gh aw compile` and commit both files.
3. `gh aw status` / `gh aw logs feature-scout` for health and run logs.

## Safety properties

- Issues created by the scout always need a human `agent:ready` label.
- The pre-release channel is automatic, but it can never publish a stable
  version: `vsce publish --pre-release` only updates the pre-release channel,
  and promoting needs the separate, environment-gated workflow.
- Locked Actions/images pin the compiled workflows (see the `gh-aw-manifest`
  header in each `*.lock.yml`).
