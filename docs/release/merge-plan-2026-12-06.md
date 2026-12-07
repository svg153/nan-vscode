# Plan de merge del stack de PRs abiertos (snapshot 2026-12-06)

> Snapshot fechado generado el **2026-12-06 (UTC)** a partir del estado real de GitHub.
> Los PRs se merguean o cierran a medida que avanzan: este documento es una foto, no una fuente viva.

## Propósito

Un único documento ejecutable con el **orden topológico de merge**, las **dependencias reales entre PRs**
(ya sea por rama base o por dependencias lógicas de la fábrica) y las **ramas que necesitan rebase o
refresco antes de mergear**. Sustituye a los planes parciales anteriores (ver más abajo).

Este documento implementa la issue #457.

## Qué sustituye

- Issue #268 ("coordinar orden de merge para PRs stacked del round 3") y su PR #278: documentaban el orden
  de los 8 PRs del round 3 dentro de `docs/DECISIONS.md`.
- Issue #283 ("coordinar el merge de los ~25 PRs stacked de los rounds 1-2") y su PR #289: documentaban 7
  stacks (A-G) también en `docs/DECISIONS.md`.

Ambos planes parciales cubrían solo rounds 1-3 y han quedado obsoletos: el stack ha crecido hasta 117 PRs
abiertos (rounds 1-12, con profundidades de pila de hasta 8 niveles). Este documento los sustituye: al
mergearlo, las secciones "Merge order" de `docs/DECISIONS.md` aportadas por #278/#289 deben marcarse como
sustituidas por este plan, y las issues #268/#283 pueden cerrarse como superseded. Hasta entonces, los
planes de #278/#289 siguen siendo la referencia para sus roundes concreto, pero **la tabla de este
documento manda en caso de conflicto**.

## Reglas de merge

1. **Orden**: mergear en el orden de la columna "Pos" de la tabla. Un PR solo es mergeable cuando todos los
   PRs de su columna "Depende de" estén ya mergeados a `main`.
2. **Retarget tras mergear la base**: cuando se mergea un PR que es base de otros (p. ej. #227 es base de
   #230/#231), la base de los PRs apilados debe retargetarse a `main` (GitHub lo hace automáticamente si se
   borra la rama head; si no, retarget manual) antes de mergearlos.
3. **Mergeable UNKNOWN**: los PRs #157 y #223-#229 aparecen con `mergeable: UNKNOWN` (GitHub aún no ha
   recalculado). Forzar refresco con un `git merge origin/main` vacío o el botón *Update branch* antes de
   confiar en que son mergeables.
4. **Conflictos**: #308 está en `CONFLICTING` y bloquea a su stack (#309). Requiere rebase/resolución de
   conflictos contra `main` antes de mergear. #444 arrastra ruido de merge-base desactualizado (~600 líneas
   de diff fantasma): conviene rebase para limpiar el diff antes de revisiones.
5. **No mergear nada desde este documento**: el orden es una recomendación; la decisión final la toman las
   policies de revisión humana del repo.

## Cómo regenerar el snapshot

La tabla se regenera con `node scripts/merge-plan.cjs` (escribe entre los
marcadores `<!-- merge-plan:start -->
| Pos | PR | Título | Base | Base PR | Depende de | Mergeable |
|-----|----|--------|------|---------|------------|-----------|
| 1 | [#157](https://github.com/svg153/nan-vscode/pull/157) | feat(usage): expose reported token usage to supported VS Code Chat hosts | `main` | main | — | MERGEABLE |
| 2 | [#223](https://github.com/svg153/nan-vscode/pull/223) | feat(usage): add clear local usage history command with confirmation | `main` | main | — | MERGEABLE |
| 3 | [#224](https://github.com/svg153/nan-vscode/pull/224) | feat(completion): show inline completion status in the status bar | `main` | main | — | MERGEABLE |
| 4 | [#225](https://github.com/svg153/nan-vscode/pull/225) | feat(completion): make inline completion context size configurable | `main` | main | — | MERGEABLE |
| 5 | [#226](https://github.com/svg153/nan-vscode/pull/226) | feat(completion): add a command to toggle inline completions without losing the model set… | `main` | main | — | MERGEABLE |
| 6 | [#227](https://github.com/svg153/nan-vscode/pull/227) | fix(lint): wire oxlint into npm scripts, CI, and Dockerfile | `main` | main | — | MERGEABLE |
| 7 | [#228](https://github.com/svg153/nan-vscode/pull/228) | chore(repo): ignore factory artifacts and declare engines.node | `main` | main | — | MERGEABLE |
| 8 | [#229](https://github.com/svg153/nan-vscode/pull/229) | ci(deps): fail dependency audit on critical advisories | `main` | main | — | MERGEABLE |
| 9 | [#230](https://github.com/svg153/nan-vscode/pull/230) | ci(plugin): lint the Copilot App plugin with oxlint in CI | `task/issue-217` | #227 | #227 | MERGEABLE |
| 10 | [#231](https://github.com/svg153/nan-vscode/pull/231) | refactor(extension): decompose extension.ts into command modules | `task/issue-217` | #227 | #227 | MERGEABLE |
| 11 | [#232](https://github.com/svg153/nan-vscode/pull/232) | test(coverage): raise coverage ratchet to 80% and cover split modules | `task/issue-221` | #231 | #231 | MERGEABLE |
| 12 | [#241](https://github.com/svg153/nan-vscode/pull/241) | fix(config): scope completion tuning settings to machine | `task/issue-211` | #225 | #225 | MERGEABLE |
| 13 | [#242](https://github.com/svg153/nan-vscode/pull/242) | fix(usage): align hasHistory with the full clearHistory scope | `task/issue-208` | #223 | #223 | MERGEABLE |
| 14 | [#243](https://github.com/svg153/nan-vscode/pull/243) | fix(completion): refresh status bar when inline completions are paused | `task/issue-209` | #224 | #224 | MERGEABLE |
| 15 | [#244](https://github.com/svg153/nan-vscode/pull/244) | chore(repo): align engines.node with the repo CI node versions (#236) | `task/issue-218` | #228 | #228 | MERGEABLE |
| 16 | [#245](https://github.com/svg153/nan-vscode/pull/245) | test(coverage): lift coverage of the split command modules (#237) | `task/issue-222` | #232 | #232 | MERGEABLE |
| 17 | [#246](https://github.com/svg153/nan-vscode/pull/246) | chore(governance): link and sync the factory GitHub Project board (#240) | `task/issue-218` | #228 | #228 | MERGEABLE |
| 18 | [#247](https://github.com/svg153/nan-vscode/pull/247) | refactor(completion): extract pure command logic with dependency injection | `task/issue-237` | #245 | #245 | MERGEABLE |
| 19 | [#256](https://github.com/svg153/nan-vscode/pull/256) | fix(provider): restore pre-split key prompt copy in addProfile flow | `task/issue-239` | #247 | #247 | MERGEABLE |
| 20 | [#257](https://github.com/svg153/nan-vscode/pull/257) | chore(usage): remove dead errorRow spread in buildAccountItems | `task/issue-239` | #247 | #247 | MERGEABLE |
| 21 | [#259](https://github.com/svg153/nan-vscode/pull/259) | docs(docs): document Node version governance in CONTRIBUTING | `main` | main | — | MERGEABLE |
| 22 | [#260](https://github.com/svg153/nan-vscode/pull/260) | fix(completion): declare completionModel with machine scope | `task/issue-233` | #241 | #241 | MERGEABLE |
| 23 | [#261](https://github.com/svg153/nan-vscode/pull/261) | fix(completion): declare the inline pause as per-window in docs | `task/issue-235` | #243 | #243 | MERGEABLE |
| 24 | [#262](https://github.com/svg153/nan-vscode/pull/262) | feat(provider): port pause toggle into refactored provider menu | `task/issue-239` | #247 | #247 | MERGEABLE |
| 25 | [#263](https://github.com/svg153/nan-vscode/pull/263) | chore(release): raise line coverage ratchet from 80 to 93 | `task/issue-237` | #245 | #245 | MERGEABLE |
| 26 | [#264](https://github.com/svg153/nan-vscode/pull/264) | docs(provider): document the http consent policy for apiBaseUrl | `task/issue-251` | #260 | #260 | MERGEABLE |
| 27 | [#270](https://github.com/svg153/nan-vscode/pull/270) | docs(governance): document how to triage the Renovate Dependency Dashboard | `main` | main | — | MERGEABLE |
| 28 | [#271](https://github.com/svg153/nan-vscode/pull/271) | docs(integration): recommend the VS Code extension in NaN docs | `main` | main | — | MERGEABLE |
| 29 | [#272](https://github.com/svg153/nan-vscode/pull/272) | docs(governance): document triage of the Detection Runs tracker | `main` | main | — | MERGEABLE |
| 30 | [#273](https://github.com/svg153/nan-vscode/pull/273) | docs(deps): triaje de PRs de Renovate obsoletos (#210, #213-#216, #166) | `main` | main | — | MERGEABLE |
| 31 | [#274](https://github.com/svg153/nan-vscode/pull/274) | test(openai): add unit tests for openai/request.ts | `main` | main | — | MERGEABLE |
| 32 | [#275](https://github.com/svg153/nan-vscode/pull/275) | chore(provider): alinear loopback set entre extensión y plugin | `main` | main | — | MERGEABLE |
| 33 | [#277](https://github.com/svg153/nan-vscode/pull/277) | refactor(extension): rework the split decomposition onto the feature stack (#238) | `task/issue-235` | #243 | #243 | MERGEABLE |
| 34 | [#278](https://github.com/svg153/nan-vscode/pull/278) | docs(release): document merge order for stacked PRs (#268) | `task/issue-253` | #262 | #262 | MERGEABLE |
| 35 | [#286](https://github.com/svg153/nan-vscode/pull/286) | fix(docs): correct inline completions claim in NAN-DOCS-INTEGRATION | `task/issue-19` | #271 | #271 | MERGEABLE |
| 36 | [#287](https://github.com/svg153/nan-vscode/pull/287) | test(decomposition): add toggleInlineCompletions to PUBLIC_COMMANDS guard | `task/issue-238` | #277 | #277 | MERGEABLE |
| 37 | [#288](https://github.com/svg153/nan-vscode/pull/288) | docs(test): document loopback test auto-skip behavior | `task/issue-269-align` | #275 | #275 | MERGEABLE |
| 38 | [#289](https://github.com/svg153/nan-vscode/pull/289) | docs(release): document merge order for stacked PRs rounds 1-2 | `main` | main | — | MERGEABLE |
| 39 | [#290](https://github.com/svg153/nan-vscode/pull/290) | docs(governance): document dependency automation status post-Renovate triage | `task/issue-266` | #273 | #273 | MERGEABLE |
| 40 | [#295](https://github.com/svg153/nan-vscode/pull/295) | fix(deps): add npm overrides to remediate Dependabot alerts (#291) | `main` | main | — | MERGEABLE |
| 41 | [#296](https://github.com/svg153/nan-vscode/pull/296) | chore(deps): add security overrides for Dependabot alerts | `main` | main | — | MERGEABLE |
| 42 | [#305](https://github.com/svg153/nan-vscode/pull/305) | docs(deps): add DEPENDENCY-OVERRIDES.md | `main` | main | — | MERGEABLE |
| 43 | [#306](https://github.com/svg153/nan-vscode/pull/306) | docs(provider): add PLUGIN-PARITY.md | `main` | main | — | MERGEABLE |
| 44 | [#307](https://github.com/svg153/nan-vscode/pull/307) | chore(ci): add dependency integrity verification | `main` | main | — | MERGEABLE |
| 45 | [#308](https://github.com/svg153/nan-vscode/pull/308) | feat(ci): add oxlint for static analysis (#300) | `main` | main | — | MERGEABLE |
| 46 | [#309](https://github.com/svg153/nan-vscode/pull/309) | test(provider): add edge-case coverage for model discovery (#302) | `task/issue-300-oxlint` | #308 | #308 | MERGEABLE |
| 47 | [#315](https://github.com/svg153/nan-vscode/pull/315) | fix(docs): corregir DEPENDENCY-OVERRIDES.md para referenciar overrides reales | `task/issue-301` | #305 | #305 | MERGEABLE |
| 48 | [#319](https://github.com/svg153/nan-vscode/pull/319) | fix(ci): ejecutar verify-deps antes de npm ci | `task/issue-304` | #307 | #307 | MERGEABLE |
| 49 | [#320](https://github.com/svg153/nan-vscode/pull/320) | chore(usage): extraer datos de cuota a modulo de datos | `main` | main | — | MERGEABLE |
| 50 | [#321](https://github.com/svg153/nan-vscode/pull/321) | chore(ci): añadir análisis estático de seguridad (CodeQL) | `main` | main | — | MERGEABLE |
| 51 | [#332](https://github.com/svg153/nan-vscode/pull/332) | chore(deps): update dependency minimatch to v11.0.10 [security] | `main` | main | — | MERGEABLE |
| 52 | [#333](https://github.com/svg153/nan-vscode/pull/333) | chore(deps-dev): bump cross-spawn from 7.0.6 to 7.1.2 in the npm_and_yarn group across 1 … | `main` | main | — | MERGEABLE |
| 53 | [#334](https://github.com/svg153/nan-vscode/pull/334) | feat(completion): add keybindings for inline toggle, provider status and diagnostics | `main` | main | — | MERGEABLE |
| 54 | [#335](https://github.com/svg153/nan-vscode/pull/335) | docs(security): add SECURITY.md with disclosure policy and README link | `main` | main | — | MERGEABLE |
| 55 | [#336](https://github.com/svg153/nan-vscode/pull/336) | chore(ci): run actionlint over GitHub workflows | `main` | main | — | MERGEABLE |
| 56 | [#337](https://github.com/svg153/nan-vscode/pull/337) | chore(deps): configure Dependabot for npm and github-actions | `main` | main | — | MERGEABLE |
| 57 | [#338](https://github.com/svg153/nan-vscode/pull/338) | docs(security): triage first CodeQL findings and document justifications | `main` | main | — | MERGEABLE |
| 58 | [#339](https://github.com/svg153/nan-vscode/pull/339) | fix(ci): run verify-deps before npm ci in the CI pipeline | `main` | main | — | MERGEABLE |
| 59 | [#340](https://github.com/svg153/nan-vscode/pull/340) | feat(docs): add onboarding walkthrough for first use | `main` | main | — | MERGEABLE |
| 60 | [#341](https://github.com/svg153/nan-vscode/pull/341) | feat(provider): add profiling command with latency and token breakdown | `main` | main | — | MERGEABLE |
| 61 | [#342](https://github.com/svg153/nan-vscode/pull/342) | docs(provider): add MCP registration spike design doc | `main` | main | — | MERGEABLE |
| 62 | [#360](https://github.com/svg153/nan-vscode/pull/360) | chore(ci): wire verify-deps-test into npm scripts and CI | `task/issue-327` | #339 | #339 | MERGEABLE |
| 63 | [#361](https://github.com/svg153/nan-vscode/pull/361) | feat(export): add conversation export to Markdown command | `main` | main | — | MERGEABLE |
| 64 | [#362](https://github.com/svg153/nan-vscode/pull/362) | test(retry): add unit tests for retryDelayMs and waitForRetry | `task/issue-347` | #361 | #361 | MERGEABLE |
| 65 | [#363](https://github.com/svg153/nan-vscode/pull/363) | fix(provider): add configurable connection timeout to model discovery | `main` | main | — | MERGEABLE |
| 66 | [#364](https://github.com/svg153/nan-vscode/pull/364) | docs: split DECISIONS.md into per-decision ADR files | `main` | main | — | MERGEABLE |
| 67 | [#365](https://github.com/svg153/nan-vscode/pull/365) | docs(README): add Troubleshooting/FAQ section | `main` | main | — | MERGEABLE |
| 68 | [#366](https://github.com/svg153/nan-vscode/pull/366) | docs(agents): document the AI-assisted development workflow | `main` | main | — | MERGEABLE |
| 69 | [#367](https://github.com/svg153/nan-vscode/pull/367) | chore(lint): add oxlint script and CI gate, fix 6 pre-existing errors | `main` | main | — | MERGEABLE |
| 70 | [#368](https://github.com/svg153/nan-vscode/pull/368) | test(deps): add shared API contract fixtures for extension and plugin parity | `main` | main | — | MERGEABLE |
| 71 | [#369](https://github.com/svg153/nan-vscode/pull/369) | feat(chat): add prompt template library with quick insert | `main` | main | — | MERGEABLE |
| 72 | [#370](https://github.com/svg153/nan-vscode/pull/370) | test(extension): add activation smoke test with mocked vscode API | `main` | main | — | MERGEABLE |
| 73 | [#371](https://github.com/svg153/nan-vscode/pull/371) | feat(provider): add /help pseudo-command with local capability overview | `main` | main | — | MERGEABLE |
| 74 | [#372](https://github.com/svg153/nan-vscode/pull/372) | test(provider): cover profiler.record integration in streamChat | `task/issue-330` | #341 | #341 | MERGEABLE |
| 75 | [#373](https://github.com/svg153/nan-vscode/pull/373) | feat(provider): add deny-by-default MCP server definition provider | `task/issue-331` | #342 | #342 | MERGEABLE |
| 76 | [#374](https://github.com/svg153/nan-vscode/pull/374) | feat(provider): persist profiler window and add latency trends | `task/issue-330` | #341 | #341 | MERGEABLE |
| 77 | [#375](https://github.com/svg153/nan-vscode/pull/375) | chore(config): activate setReasoningEffort command and normalize package.json indentation | `task/issue-351` | #367 | #367 | MERGEABLE |
| 78 | [#376](https://github.com/svg153/nan-vscode/pull/376) | feat(provider): harden MCP server resolution with secret indirection, consent and audit | `task/issue-345` | #373 | #373 | MERGEABLE |
| 79 | [#386](https://github.com/svg153/nan-vscode/pull/386) | fix(mcp): dedup in-flight consent prompts and audit unresolved secret placeholders | `task/issue-346` | #376 | #376 | MERGEABLE |
| 80 | [#387](https://github.com/svg153/nan-vscode/pull/387) | docs(security): record http-only consent decision for HttpEndpointGuard | `task/issue-377` | #386 | #386 | MERGEABLE |
| 81 | [#388](https://github.com/svg153/nan-vscode/pull/388) | fix(export): broaden redactSensitive to GitHub PATs, JWTs and base64 secrets | `task/issue-353` | #362 | #362 | MERGEABLE |
| 82 | [#389](https://github.com/svg153/nan-vscode/pull/389) | feat(mcp): add a command to revoke persisted MCP server trust | `task/issue-377` | #386 | #386 | MERGEABLE |
| 83 | [#390](https://github.com/svg153/nan-vscode/pull/390) | feat(profiler): wire Profiler.clear() to a palette command | `task/issue-350` | #374 | #374 | MERGEABLE |
| 84 | [#391](https://github.com/svg153/nan-vscode/pull/391) | fix(provider): make discovery timeout follow connectTimeoutSeconds | `task/issue-354` | #363 | #363 | MERGEABLE |
| 85 | [#392](https://github.com/svg153/nan-vscode/pull/392) | test(extension): assert MCP provider registration in activation smoke | `task/issue-346` | #376 | #376 | MERGEABLE |
| 86 | [#393](https://github.com/svg153/nan-vscode/pull/393) | feat(export): gate conversation recording behind a setting and document retention | `task/issue-379` | #388 | #388 | MERGEABLE |
| 87 | [#403](https://github.com/svg153/nan-vscode/pull/403) | fix(deps): pin cross-spawn override ^7.1.1 and triage bundled advisories | `main` | main | — | MERGEABLE |
| 88 | [#404](https://github.com/svg153/nan-vscode/pull/404) | perf(export): replace quadratic base64 lookahead with single-pass match | `task/issue-384` | #393 | #393 | MERGEABLE |
| 89 | [#405](https://github.com/svg153/nan-vscode/pull/405) | fix(security): redact query strings and secret shapes in diagnostic sink | `task/issue-380` | #389 | #389 | MERGEABLE |
| 90 | [#406](https://github.com/svg153/nan-vscode/pull/406) | test(export): assert recording is skipped when recordConversations is off | `task/issue-384` | #393 | #393 | MERGEABLE |
| 91 | [#407](https://github.com/svg153/nan-vscode/pull/407) | docs: clarify recordConversations retention wording and fix test hygiene (#402) | `task/issue-384` | #393 | #393 | MERGEABLE |
| 92 | [#408](https://github.com/svg153/nan-vscode/pull/408) | feat(export): extend redactSensitive to Azure connection strings and key=value secrets (#… | `task/issue-395` | #404 | #404 | MERGEABLE |
| 93 | [#409](https://github.com/svg153/nan-vscode/pull/409) | fix(mcp): close the revoke-vs-in-flight-consent race in persistTrust (#400) | `task/issue-397` | #405 | #405 | MERGEABLE |
| 94 | [#410](https://github.com/svg153/nan-vscode/pull/410) | test(security): add regression suite for secret leakage in audit, logs and trust (#399) | `task/issue-397` | #405 | #405 | MERGEABLE |
| 95 | [#411](https://github.com/svg153/nan-vscode/pull/411) | chore(mcp): dedup the secretStoreMissing audit event per server label (#401) | `task/issue-400` | #409 | #409 | MERGEABLE |
| 96 | [#421](https://github.com/svg153/nan-vscode/pull/421) | chore(governance): add round metrics summary script to factory results | `main` | main | — | MERGEABLE |
| 97 | [#422](https://github.com/svg153/nan-vscode/pull/422) | feat(chat): search exported conversation Markdown files | `main` | main | — | MERGEABLE |
| 98 | [#423](https://github.com/svg153/nan-vscode/pull/423) | test(activation): make extension activation smoke self-contained | `main` | main | — | MERGEABLE |
| 99 | [#424](https://github.com/svg153/nan-vscode/pull/424) | feat(mcp): add audit-events command to show recent MCP lifecycle events | `main` | main | — | MERGEABLE |
| 100 | [#425](https://github.com/svg153/nan-vscode/pull/425) | feat(diagnostics): export a sanitized diagnostics bundle for support requests | `main` | main | — | MERGEABLE |
| 101 | [#426](https://github.com/svg153/nan-vscode/pull/426) | fix(diagnostics): preserve trailing punctuation after redacted URLs | `task/issue-397` | #405 | #405 | MERGEABLE |
| 102 | [#427](https://github.com/svg153/nan-vscode/pull/427) | feat(export): add dedicated redaction rules for SAS tokens and AccountKey values | `task/issue-396` | #408 | #408 | MERGEABLE |
| 103 | [#428](https://github.com/svg153/nan-vscode/pull/428) | docs(mcp): correct the revocation-authoritative claim for in-flight consent | `task/issue-400` | #409 | #409 | MERGEABLE |
| 104 | [#429](https://github.com/svg153/nan-vscode/pull/429) | test(security): add seeded property-based fuzz for redaction functions | `task/issue-415-base` | main | — | MERGEABLE |
| 105 | [#440](https://github.com/svg153/nan-vscode/pull/440) | fix(mcp): remove residual 'always detected' claim in revoke inline comment | `task/issue-414` | #428 | #428 | MERGEABLE |
| 106 | [#441](https://github.com/svg153/nan-vscode/pull/441) | test(ci): stabilize the Insiders integration usage-history assertion | `main` | main | — | MERGEABLE |
| 107 | [#442](https://github.com/svg153/nan-vscode/pull/442) | fix(export): redact full quoted multi-word secret values in redactSensitive | `task/issue-396` | #408 | #408 | MERGEABLE |
| 108 | [#443](https://github.com/svg153/nan-vscode/pull/443) | fix(diagnostics): scrub JSON-escaped user paths in the diagnostics bundle | `task/issue-420` | #425 | #425 | MERGEABLE |
| 109 | [#444](https://github.com/svg153/nan-vscode/pull/444) | docs(readme): document round-10 export, audit, and diagnostics-bundle commands | `task/issue-420` | #425 | #425 | MERGEABLE |
| 110 | [#445](https://github.com/svg153/nan-vscode/pull/445) | feat(metrics): surface unknownPrs and gh degradation in factory-metrics | `task/issue-418` | #421 | #421 | MERGEABLE |
| 111 | [#446](https://github.com/svg153/nan-vscode/pull/446) | perf(search): add cancellation and bounded lazy reads to exported conversation search | `task/issue-417` | #422 | #422 | MERGEABLE |
| 112 | [#447](https://github.com/svg153/nan-vscode/pull/447) | test(activation): cover round-10 command handlers end-to-end (#432) | `task/issue-432-integration` | main | — | MERGEABLE |
| 113 | [#448](https://github.com/svg153/nan-vscode/pull/448) | feat(audit): persist audit events across sessions with label and date filters | `task/issue-416` | #424 | #424 | MERGEABLE |
| 114 | [#458](https://github.com/svg153/nan-vscode/pull/458) | test(release): compute the usage-history date once in the stabilized test | `task/issue-439` | #441 | #441 | MERGEABLE |
| 115 | [#459](https://github.com/svg153/nan-vscode/pull/459) | fix(provider): remove dead restore guard in setAuditPersistence | `task/issue-435` | #448 | #448 | MERGEABLE |
| 116 | [#460](https://github.com/svg153/nan-vscode/pull/460) | fix(provider): enforce the documented 1-10240 clamp on exportSearchFileCapKb | `task/issue-433` | #446 | #446 | MERGEABLE |
| 117 | [#461](https://github.com/svg153/nan-vscode/pull/461) | fix(provider): evitar que un secreto tras el marcador [REDACTED] sobreviva a la redacción | `task/issue-430` | #442 | #442 | MERGEABLE |
| 118 | [#462](https://github.com/svg153/nan-vscode/pull/462) | chore(release): clear critical cross-spawn alert and triage Dependabot baseline (#450) | `main` | main | — | MERGEABLE |
| 119 | [#463](https://github.com/svg153/nan-vscode/pull/463) | ci(test): decouple test:insiders from npm run check gate | `main` | main | — | MERGEABLE |
| 120 | [#464](https://github.com/svg153/nan-vscode/pull/464) | chore(governance): add dated merge plan for the open PR stack (#457) | `main` | main | — | MERGEABLE |
| 121 | [#465](https://github.com/svg153/nan-vscode/pull/465) | fix(governance): align manifest activationEvents with PUBLIC_COMMANDS | `main` | main | — | MERGEABLE |
| 122 | [#466](https://github.com/svg153/nan-vscode/pull/466) | test(governance): add window.withProgress to the harness vscode mock | `task/issue-451` | #460 | #460 | MERGEABLE |
| 123 | [#475](https://github.com/svg153/nan-vscode/pull/475) | docs(deps): correct audit high/critical counts and Dependabot totals (#469) | `task/issue-450` | #462 | #462 | MERGEABLE |
| 124 | [#476](https://github.com/svg153/nan-vscode/pull/476) | ci(security): add OpenSSF Scorecard weekly workflow with minimal permissions | `main` | main | — | MERGEABLE |
| 125 | [#477](https://github.com/svg153/nan-vscode/pull/477) | docs(ci): correct stale merge-gate reference in copilot-triage.md | `main` | main | — | MERGEABLE |
| 126 | [#478](https://github.com/svg153/nan-vscode/pull/478) | fix(governance): extend PUBLIC_COMMANDS guard to onCommand registrations in extension.ts | `task/issue-455` | #465 | #465 | MERGEABLE |
| 127 | [#479](https://github.com/svg153/nan-vscode/pull/479) | feat(export): exportar conversaciones a HTML con estilos embebidos | `task/issue-430` | #442 | #442 | MERGEABLE |
| 128 | [#480](https://github.com/svg153/nan-vscode/pull/480) | docs(security): decide marker-less key: value secret redaction policy | `main` | main | — | MERGEABLE |
| 129 | [#481](https://github.com/svg153/nan-vscode/pull/481) | docs(release): add dated drain report for wave 1 of the PR stack (#474) | `task/issue-457` | #464 | #464 | MERGEABLE |
| 130 | [#482](https://github.com/svg153/nan-vscode/pull/482) | feat(ui): show active model and context usage in the status bar | `main` | main | — | MERGEABLE |
| 131 | [#491](https://github.com/svg153/nan-vscode/pull/491) | test(provider): pin complete redaction of multiple credential query params | `main` | main | — | MERGEABLE |
| 132 | [#492](https://github.com/svg153/nan-vscode/pull/492) | ci(governance): guard workflow uses pinning and minimal permissions | `main` | main | — | MERGEABLE |
| 133 | [#493](https://github.com/svg153/nan-vscode/pull/493) | test(export): cover the export commands around the save dialog | `task/issue-471` | #479 | #479 | MERGEABLE |
| 134 | [#494](https://github.com/svg153/nan-vscode/pull/494) | ci(security): keep the two scorecard destinations distinct | `task/issue-473` | #476 | #476 | MERGEABLE |
| 135 | [#495](https://github.com/svg153/nan-vscode/pull/495) | fix(ui): seed the model status bar from completionModel at activation | `task/issue-472` | #482 | #482 | MERGEABLE |
| 136 | [#496](https://github.com/svg153/nan-vscode/pull/496) | fix(security): redact credentials embedded in URLs in exports | `task/issue-471` | #479 | #479 | MERGEABLE |
| 137 | [#497](https://github.com/svg153/nan-vscode/pull/497) | fix(governance): sync PUBLIC_COMMANDS with the export stack | `task/issue-474` | #481 | #481 | MERGEABLE |
| 138 | [#498](https://github.com/svg153/nan-vscode/pull/498) | docs(deps): renew the 2026-12-02 redaction exceptions to 2027-01-06 | `task/issue-469` | #475 | #475 | MERGEABLE |
| 139 | [#505](https://github.com/svg153/nan-vscode/pull/505) | test(governance): close the workflow guard syntax gaps | `task/issue-490` | #492 | #492 | MERGEABLE |
| 140 | [#506](https://github.com/svg153/nan-vscode/pull/506) | ci(security): align scorecard triggers with the OSSF template | `task/issue-473` | #476 | #476 | MERGEABLE |
| 141 | [#507](https://github.com/svg153/nan-vscode/pull/507) | docs(readme): document what the export redactor covers | `task/issue-471` | #479 | #479 | MERGEABLE |
| 142 | [#508](https://github.com/svg153/nan-vscode/pull/508) | chore(release): regenerate the merge plan with a script | `task/issue-474` | #481 | #481 | MERGEABLE |
| 143 | [#509](https://github.com/svg153/nan-vscode/pull/509) | test(security): make the redaction ADR corpus executable | `task/issue-489` | #496 | #496 | MERGEABLE |
| 144 | [#510](https://github.com/svg153/nan-vscode/pull/510) | feat(security): implement the ADR V2 shape-gated redaction | `task/issue-501` | #509 | #509 | MERGEABLE |
<!-- merge-plan:end -->`).
`--check` sale en 1 si la tabla no coincide con las PRs abiertas, y `--dry`
imprime la tabla sin tocar el documento. El script solo necesita `gh`
autenticado en el repo.

Manualmente, el plan es regenerable con el estado real de GitHub:

```bash
gh pr list --repo svg153/nan-vscode --state open --limit 500 \
  --json number,title,baseRefName,headRefName,isDraft,mergeable,createdAt,url
```

A partir de ese JSON, un PR X "depende" de un PR Y cuando `X.baseRefName === Y.headRefName` (pila sobre la
rama de otro PR abierto). El orden es una ordenación topológica (Kahn) determinista: primero los PRs con
base `main`, y dentro de cada nivel, por número de PR ascendente. Los PRs renovate/dependabot con base
`main` son independientes entre sí y pueden mergearse en cualquier orden relativo.

## Tabla de PRs abiertos (144, orden topológico)

<!-- merge-plan:start -->
| Pos | PR | Título | Base | Base PR | Depende de | Mergeable |
|-----|----|--------|------|---------|------------|-----------|
| 1 | [#157](https://github.com/svg153/nan-vscode/pull/157) | feat(usage): expose reported token usage to supported VS Code Chat hosts | `main` | main | — | MERGEABLE |
| 2 | [#223](https://github.com/svg153/nan-vscode/pull/223) | feat(usage): add clear local usage history command with confirmation | `main` | main | — | MERGEABLE |
| 3 | [#224](https://github.com/svg153/nan-vscode/pull/224) | feat(completion): show inline completion status in the status bar | `main` | main | — | MERGEABLE |
| 4 | [#225](https://github.com/svg153/nan-vscode/pull/225) | feat(completion): make inline completion context size configurable | `main` | main | — | MERGEABLE |
| 5 | [#226](https://github.com/svg153/nan-vscode/pull/226) | feat(completion): add a command to toggle inline completions without losing the model set… | `main` | main | — | MERGEABLE |
| 6 | [#227](https://github.com/svg153/nan-vscode/pull/227) | fix(lint): wire oxlint into npm scripts, CI, and Dockerfile | `main` | main | — | MERGEABLE |
| 7 | [#228](https://github.com/svg153/nan-vscode/pull/228) | chore(repo): ignore factory artifacts and declare engines.node | `main` | main | — | MERGEABLE |
| 8 | [#229](https://github.com/svg153/nan-vscode/pull/229) | ci(deps): fail dependency audit on critical advisories | `main` | main | — | MERGEABLE |
| 9 | [#230](https://github.com/svg153/nan-vscode/pull/230) | ci(plugin): lint the Copilot App plugin with oxlint in CI | `task/issue-217` | #227 | #227 | MERGEABLE |
| 10 | [#231](https://github.com/svg153/nan-vscode/pull/231) | refactor(extension): decompose extension.ts into command modules | `task/issue-217` | #227 | #227 | MERGEABLE |
| 11 | [#232](https://github.com/svg153/nan-vscode/pull/232) | test(coverage): raise coverage ratchet to 80% and cover split modules | `task/issue-221` | #231 | #231 | MERGEABLE |
| 12 | [#241](https://github.com/svg153/nan-vscode/pull/241) | fix(config): scope completion tuning settings to machine | `task/issue-211` | #225 | #225 | MERGEABLE |
| 13 | [#242](https://github.com/svg153/nan-vscode/pull/242) | fix(usage): align hasHistory with the full clearHistory scope | `task/issue-208` | #223 | #223 | MERGEABLE |
| 14 | [#243](https://github.com/svg153/nan-vscode/pull/243) | fix(completion): refresh status bar when inline completions are paused | `task/issue-209` | #224 | #224 | MERGEABLE |
| 15 | [#244](https://github.com/svg153/nan-vscode/pull/244) | chore(repo): align engines.node with the repo CI node versions (#236) | `task/issue-218` | #228 | #228 | MERGEABLE |
| 16 | [#245](https://github.com/svg153/nan-vscode/pull/245) | test(coverage): lift coverage of the split command modules (#237) | `task/issue-222` | #232 | #232 | MERGEABLE |
| 17 | [#246](https://github.com/svg153/nan-vscode/pull/246) | chore(governance): link and sync the factory GitHub Project board (#240) | `task/issue-218` | #228 | #228 | MERGEABLE |
| 18 | [#247](https://github.com/svg153/nan-vscode/pull/247) | refactor(completion): extract pure command logic with dependency injection | `task/issue-237` | #245 | #245 | MERGEABLE |
| 19 | [#256](https://github.com/svg153/nan-vscode/pull/256) | fix(provider): restore pre-split key prompt copy in addProfile flow | `task/issue-239` | #247 | #247 | MERGEABLE |
| 20 | [#257](https://github.com/svg153/nan-vscode/pull/257) | chore(usage): remove dead errorRow spread in buildAccountItems | `task/issue-239` | #247 | #247 | MERGEABLE |
| 21 | [#259](https://github.com/svg153/nan-vscode/pull/259) | docs(docs): document Node version governance in CONTRIBUTING | `main` | main | — | MERGEABLE |
| 22 | [#260](https://github.com/svg153/nan-vscode/pull/260) | fix(completion): declare completionModel with machine scope | `task/issue-233` | #241 | #241 | MERGEABLE |
| 23 | [#261](https://github.com/svg153/nan-vscode/pull/261) | fix(completion): declare the inline pause as per-window in docs | `task/issue-235` | #243 | #243 | MERGEABLE |
| 24 | [#262](https://github.com/svg153/nan-vscode/pull/262) | feat(provider): port pause toggle into refactored provider menu | `task/issue-239` | #247 | #247 | MERGEABLE |
| 25 | [#263](https://github.com/svg153/nan-vscode/pull/263) | chore(release): raise line coverage ratchet from 80 to 93 | `task/issue-237` | #245 | #245 | MERGEABLE |
| 26 | [#264](https://github.com/svg153/nan-vscode/pull/264) | docs(provider): document the http consent policy for apiBaseUrl | `task/issue-251` | #260 | #260 | MERGEABLE |
| 27 | [#270](https://github.com/svg153/nan-vscode/pull/270) | docs(governance): document how to triage the Renovate Dependency Dashboard | `main` | main | — | MERGEABLE |
| 28 | [#271](https://github.com/svg153/nan-vscode/pull/271) | docs(integration): recommend the VS Code extension in NaN docs | `main` | main | — | MERGEABLE |
| 29 | [#272](https://github.com/svg153/nan-vscode/pull/272) | docs(governance): document triage of the Detection Runs tracker | `main` | main | — | MERGEABLE |
| 30 | [#273](https://github.com/svg153/nan-vscode/pull/273) | docs(deps): triaje de PRs de Renovate obsoletos (#210, #213-#216, #166) | `main` | main | — | MERGEABLE |
| 31 | [#274](https://github.com/svg153/nan-vscode/pull/274) | test(openai): add unit tests for openai/request.ts | `main` | main | — | MERGEABLE |
| 32 | [#275](https://github.com/svg153/nan-vscode/pull/275) | chore(provider): alinear loopback set entre extensión y plugin | `main` | main | — | MERGEABLE |
| 33 | [#277](https://github.com/svg153/nan-vscode/pull/277) | refactor(extension): rework the split decomposition onto the feature stack (#238) | `task/issue-235` | #243 | #243 | MERGEABLE |
| 34 | [#278](https://github.com/svg153/nan-vscode/pull/278) | docs(release): document merge order for stacked PRs (#268) | `task/issue-253` | #262 | #262 | MERGEABLE |
| 35 | [#286](https://github.com/svg153/nan-vscode/pull/286) | fix(docs): correct inline completions claim in NAN-DOCS-INTEGRATION | `task/issue-19` | #271 | #271 | MERGEABLE |
| 36 | [#287](https://github.com/svg153/nan-vscode/pull/287) | test(decomposition): add toggleInlineCompletions to PUBLIC_COMMANDS guard | `task/issue-238` | #277 | #277 | MERGEABLE |
| 37 | [#288](https://github.com/svg153/nan-vscode/pull/288) | docs(test): document loopback test auto-skip behavior | `task/issue-269-align` | #275 | #275 | MERGEABLE |
| 38 | [#289](https://github.com/svg153/nan-vscode/pull/289) | docs(release): document merge order for stacked PRs rounds 1-2 | `main` | main | — | MERGEABLE |
| 39 | [#290](https://github.com/svg153/nan-vscode/pull/290) | docs(governance): document dependency automation status post-Renovate triage | `task/issue-266` | #273 | #273 | MERGEABLE |
| 40 | [#295](https://github.com/svg153/nan-vscode/pull/295) | fix(deps): add npm overrides to remediate Dependabot alerts (#291) | `main` | main | — | MERGEABLE |
| 41 | [#296](https://github.com/svg153/nan-vscode/pull/296) | chore(deps): add security overrides for Dependabot alerts | `main` | main | — | MERGEABLE |
| 42 | [#305](https://github.com/svg153/nan-vscode/pull/305) | docs(deps): add DEPENDENCY-OVERRIDES.md | `main` | main | — | MERGEABLE |
| 43 | [#306](https://github.com/svg153/nan-vscode/pull/306) | docs(provider): add PLUGIN-PARITY.md | `main` | main | — | MERGEABLE |
| 44 | [#307](https://github.com/svg153/nan-vscode/pull/307) | chore(ci): add dependency integrity verification | `main` | main | — | MERGEABLE |
| 45 | [#308](https://github.com/svg153/nan-vscode/pull/308) | feat(ci): add oxlint for static analysis (#300) | `main` | main | — | MERGEABLE |
| 46 | [#309](https://github.com/svg153/nan-vscode/pull/309) | test(provider): add edge-case coverage for model discovery (#302) | `task/issue-300-oxlint` | #308 | #308 | MERGEABLE |
| 47 | [#315](https://github.com/svg153/nan-vscode/pull/315) | fix(docs): corregir DEPENDENCY-OVERRIDES.md para referenciar overrides reales | `task/issue-301` | #305 | #305 | MERGEABLE |
| 48 | [#319](https://github.com/svg153/nan-vscode/pull/319) | fix(ci): ejecutar verify-deps antes de npm ci | `task/issue-304` | #307 | #307 | MERGEABLE |
| 49 | [#320](https://github.com/svg153/nan-vscode/pull/320) | chore(usage): extraer datos de cuota a modulo de datos | `main` | main | — | MERGEABLE |
| 50 | [#321](https://github.com/svg153/nan-vscode/pull/321) | chore(ci): añadir análisis estático de seguridad (CodeQL) | `main` | main | — | MERGEABLE |
| 51 | [#332](https://github.com/svg153/nan-vscode/pull/332) | chore(deps): update dependency minimatch to v11.0.10 [security] | `main` | main | — | MERGEABLE |
| 52 | [#333](https://github.com/svg153/nan-vscode/pull/333) | chore(deps-dev): bump cross-spawn from 7.0.6 to 7.1.2 in the npm_and_yarn group across 1 … | `main` | main | — | MERGEABLE |
| 53 | [#334](https://github.com/svg153/nan-vscode/pull/334) | feat(completion): add keybindings for inline toggle, provider status and diagnostics | `main` | main | — | MERGEABLE |
| 54 | [#335](https://github.com/svg153/nan-vscode/pull/335) | docs(security): add SECURITY.md with disclosure policy and README link | `main` | main | — | MERGEABLE |
| 55 | [#336](https://github.com/svg153/nan-vscode/pull/336) | chore(ci): run actionlint over GitHub workflows | `main` | main | — | MERGEABLE |
| 56 | [#337](https://github.com/svg153/nan-vscode/pull/337) | chore(deps): configure Dependabot for npm and github-actions | `main` | main | — | MERGEABLE |
| 57 | [#338](https://github.com/svg153/nan-vscode/pull/338) | docs(security): triage first CodeQL findings and document justifications | `main` | main | — | MERGEABLE |
| 58 | [#339](https://github.com/svg153/nan-vscode/pull/339) | fix(ci): run verify-deps before npm ci in the CI pipeline | `main` | main | — | MERGEABLE |
| 59 | [#340](https://github.com/svg153/nan-vscode/pull/340) | feat(docs): add onboarding walkthrough for first use | `main` | main | — | MERGEABLE |
| 60 | [#341](https://github.com/svg153/nan-vscode/pull/341) | feat(provider): add profiling command with latency and token breakdown | `main` | main | — | MERGEABLE |
| 61 | [#342](https://github.com/svg153/nan-vscode/pull/342) | docs(provider): add MCP registration spike design doc | `main` | main | — | MERGEABLE |
| 62 | [#360](https://github.com/svg153/nan-vscode/pull/360) | chore(ci): wire verify-deps-test into npm scripts and CI | `task/issue-327` | #339 | #339 | MERGEABLE |
| 63 | [#361](https://github.com/svg153/nan-vscode/pull/361) | feat(export): add conversation export to Markdown command | `main` | main | — | MERGEABLE |
| 64 | [#362](https://github.com/svg153/nan-vscode/pull/362) | test(retry): add unit tests for retryDelayMs and waitForRetry | `task/issue-347` | #361 | #361 | MERGEABLE |
| 65 | [#363](https://github.com/svg153/nan-vscode/pull/363) | fix(provider): add configurable connection timeout to model discovery | `main` | main | — | MERGEABLE |
| 66 | [#364](https://github.com/svg153/nan-vscode/pull/364) | docs: split DECISIONS.md into per-decision ADR files | `main` | main | — | MERGEABLE |
| 67 | [#365](https://github.com/svg153/nan-vscode/pull/365) | docs(README): add Troubleshooting/FAQ section | `main` | main | — | MERGEABLE |
| 68 | [#366](https://github.com/svg153/nan-vscode/pull/366) | docs(agents): document the AI-assisted development workflow | `main` | main | — | MERGEABLE |
| 69 | [#367](https://github.com/svg153/nan-vscode/pull/367) | chore(lint): add oxlint script and CI gate, fix 6 pre-existing errors | `main` | main | — | MERGEABLE |
| 70 | [#368](https://github.com/svg153/nan-vscode/pull/368) | test(deps): add shared API contract fixtures for extension and plugin parity | `main` | main | — | MERGEABLE |
| 71 | [#369](https://github.com/svg153/nan-vscode/pull/369) | feat(chat): add prompt template library with quick insert | `main` | main | — | MERGEABLE |
| 72 | [#370](https://github.com/svg153/nan-vscode/pull/370) | test(extension): add activation smoke test with mocked vscode API | `main` | main | — | MERGEABLE |
| 73 | [#371](https://github.com/svg153/nan-vscode/pull/371) | feat(provider): add /help pseudo-command with local capability overview | `main` | main | — | MERGEABLE |
| 74 | [#372](https://github.com/svg153/nan-vscode/pull/372) | test(provider): cover profiler.record integration in streamChat | `task/issue-330` | #341 | #341 | MERGEABLE |
| 75 | [#373](https://github.com/svg153/nan-vscode/pull/373) | feat(provider): add deny-by-default MCP server definition provider | `task/issue-331` | #342 | #342 | MERGEABLE |
| 76 | [#374](https://github.com/svg153/nan-vscode/pull/374) | feat(provider): persist profiler window and add latency trends | `task/issue-330` | #341 | #341 | MERGEABLE |
| 77 | [#375](https://github.com/svg153/nan-vscode/pull/375) | chore(config): activate setReasoningEffort command and normalize package.json indentation | `task/issue-351` | #367 | #367 | MERGEABLE |
| 78 | [#376](https://github.com/svg153/nan-vscode/pull/376) | feat(provider): harden MCP server resolution with secret indirection, consent and audit | `task/issue-345` | #373 | #373 | MERGEABLE |
| 79 | [#386](https://github.com/svg153/nan-vscode/pull/386) | fix(mcp): dedup in-flight consent prompts and audit unresolved secret placeholders | `task/issue-346` | #376 | #376 | MERGEABLE |
| 80 | [#387](https://github.com/svg153/nan-vscode/pull/387) | docs(security): record http-only consent decision for HttpEndpointGuard | `task/issue-377` | #386 | #386 | MERGEABLE |
| 81 | [#388](https://github.com/svg153/nan-vscode/pull/388) | fix(export): broaden redactSensitive to GitHub PATs, JWTs and base64 secrets | `task/issue-353` | #362 | #362 | MERGEABLE |
| 82 | [#389](https://github.com/svg153/nan-vscode/pull/389) | feat(mcp): add a command to revoke persisted MCP server trust | `task/issue-377` | #386 | #386 | MERGEABLE |
| 83 | [#390](https://github.com/svg153/nan-vscode/pull/390) | feat(profiler): wire Profiler.clear() to a palette command | `task/issue-350` | #374 | #374 | MERGEABLE |
| 84 | [#391](https://github.com/svg153/nan-vscode/pull/391) | fix(provider): make discovery timeout follow connectTimeoutSeconds | `task/issue-354` | #363 | #363 | MERGEABLE |
| 85 | [#392](https://github.com/svg153/nan-vscode/pull/392) | test(extension): assert MCP provider registration in activation smoke | `task/issue-346` | #376 | #376 | MERGEABLE |
| 86 | [#393](https://github.com/svg153/nan-vscode/pull/393) | feat(export): gate conversation recording behind a setting and document retention | `task/issue-379` | #388 | #388 | MERGEABLE |
| 87 | [#403](https://github.com/svg153/nan-vscode/pull/403) | fix(deps): pin cross-spawn override ^7.1.1 and triage bundled advisories | `main` | main | — | MERGEABLE |
| 88 | [#404](https://github.com/svg153/nan-vscode/pull/404) | perf(export): replace quadratic base64 lookahead with single-pass match | `task/issue-384` | #393 | #393 | MERGEABLE |
| 89 | [#405](https://github.com/svg153/nan-vscode/pull/405) | fix(security): redact query strings and secret shapes in diagnostic sink | `task/issue-380` | #389 | #389 | MERGEABLE |
| 90 | [#406](https://github.com/svg153/nan-vscode/pull/406) | test(export): assert recording is skipped when recordConversations is off | `task/issue-384` | #393 | #393 | MERGEABLE |
| 91 | [#407](https://github.com/svg153/nan-vscode/pull/407) | docs: clarify recordConversations retention wording and fix test hygiene (#402) | `task/issue-384` | #393 | #393 | MERGEABLE |
| 92 | [#408](https://github.com/svg153/nan-vscode/pull/408) | feat(export): extend redactSensitive to Azure connection strings and key=value secrets (#… | `task/issue-395` | #404 | #404 | MERGEABLE |
| 93 | [#409](https://github.com/svg153/nan-vscode/pull/409) | fix(mcp): close the revoke-vs-in-flight-consent race in persistTrust (#400) | `task/issue-397` | #405 | #405 | MERGEABLE |
| 94 | [#410](https://github.com/svg153/nan-vscode/pull/410) | test(security): add regression suite for secret leakage in audit, logs and trust (#399) | `task/issue-397` | #405 | #405 | MERGEABLE |
| 95 | [#411](https://github.com/svg153/nan-vscode/pull/411) | chore(mcp): dedup the secretStoreMissing audit event per server label (#401) | `task/issue-400` | #409 | #409 | MERGEABLE |
| 96 | [#421](https://github.com/svg153/nan-vscode/pull/421) | chore(governance): add round metrics summary script to factory results | `main` | main | — | MERGEABLE |
| 97 | [#422](https://github.com/svg153/nan-vscode/pull/422) | feat(chat): search exported conversation Markdown files | `main` | main | — | MERGEABLE |
| 98 | [#423](https://github.com/svg153/nan-vscode/pull/423) | test(activation): make extension activation smoke self-contained | `main` | main | — | MERGEABLE |
| 99 | [#424](https://github.com/svg153/nan-vscode/pull/424) | feat(mcp): add audit-events command to show recent MCP lifecycle events | `main` | main | — | MERGEABLE |
| 100 | [#425](https://github.com/svg153/nan-vscode/pull/425) | feat(diagnostics): export a sanitized diagnostics bundle for support requests | `main` | main | — | MERGEABLE |
| 101 | [#426](https://github.com/svg153/nan-vscode/pull/426) | fix(diagnostics): preserve trailing punctuation after redacted URLs | `task/issue-397` | #405 | #405 | MERGEABLE |
| 102 | [#427](https://github.com/svg153/nan-vscode/pull/427) | feat(export): add dedicated redaction rules for SAS tokens and AccountKey values | `task/issue-396` | #408 | #408 | MERGEABLE |
| 103 | [#428](https://github.com/svg153/nan-vscode/pull/428) | docs(mcp): correct the revocation-authoritative claim for in-flight consent | `task/issue-400` | #409 | #409 | MERGEABLE |
| 104 | [#429](https://github.com/svg153/nan-vscode/pull/429) | test(security): add seeded property-based fuzz for redaction functions | `task/issue-415-base` | main | — | MERGEABLE |
| 105 | [#440](https://github.com/svg153/nan-vscode/pull/440) | fix(mcp): remove residual 'always detected' claim in revoke inline comment | `task/issue-414` | #428 | #428 | MERGEABLE |
| 106 | [#441](https://github.com/svg153/nan-vscode/pull/441) | test(ci): stabilize the Insiders integration usage-history assertion | `main` | main | — | MERGEABLE |
| 107 | [#442](https://github.com/svg153/nan-vscode/pull/442) | fix(export): redact full quoted multi-word secret values in redactSensitive | `task/issue-396` | #408 | #408 | MERGEABLE |
| 108 | [#443](https://github.com/svg153/nan-vscode/pull/443) | fix(diagnostics): scrub JSON-escaped user paths in the diagnostics bundle | `task/issue-420` | #425 | #425 | MERGEABLE |
| 109 | [#444](https://github.com/svg153/nan-vscode/pull/444) | docs(readme): document round-10 export, audit, and diagnostics-bundle commands | `task/issue-420` | #425 | #425 | MERGEABLE |
| 110 | [#445](https://github.com/svg153/nan-vscode/pull/445) | feat(metrics): surface unknownPrs and gh degradation in factory-metrics | `task/issue-418` | #421 | #421 | MERGEABLE |
| 111 | [#446](https://github.com/svg153/nan-vscode/pull/446) | perf(search): add cancellation and bounded lazy reads to exported conversation search | `task/issue-417` | #422 | #422 | MERGEABLE |
| 112 | [#447](https://github.com/svg153/nan-vscode/pull/447) | test(activation): cover round-10 command handlers end-to-end (#432) | `task/issue-432-integration` | main | — | MERGEABLE |
| 113 | [#448](https://github.com/svg153/nan-vscode/pull/448) | feat(audit): persist audit events across sessions with label and date filters | `task/issue-416` | #424 | #424 | MERGEABLE |
| 114 | [#458](https://github.com/svg153/nan-vscode/pull/458) | test(release): compute the usage-history date once in the stabilized test | `task/issue-439` | #441 | #441 | MERGEABLE |
| 115 | [#459](https://github.com/svg153/nan-vscode/pull/459) | fix(provider): remove dead restore guard in setAuditPersistence | `task/issue-435` | #448 | #448 | MERGEABLE |
| 116 | [#460](https://github.com/svg153/nan-vscode/pull/460) | fix(provider): enforce the documented 1-10240 clamp on exportSearchFileCapKb | `task/issue-433` | #446 | #446 | MERGEABLE |
| 117 | [#461](https://github.com/svg153/nan-vscode/pull/461) | fix(provider): evitar que un secreto tras el marcador [REDACTED] sobreviva a la redacción | `task/issue-430` | #442 | #442 | MERGEABLE |
| 118 | [#462](https://github.com/svg153/nan-vscode/pull/462) | chore(release): clear critical cross-spawn alert and triage Dependabot baseline (#450) | `main` | main | — | MERGEABLE |
| 119 | [#463](https://github.com/svg153/nan-vscode/pull/463) | ci(test): decouple test:insiders from npm run check gate | `main` | main | — | MERGEABLE |
| 120 | [#464](https://github.com/svg153/nan-vscode/pull/464) | chore(governance): add dated merge plan for the open PR stack (#457) | `main` | main | — | MERGEABLE |
| 121 | [#465](https://github.com/svg153/nan-vscode/pull/465) | fix(governance): align manifest activationEvents with PUBLIC_COMMANDS | `main` | main | — | MERGEABLE |
| 122 | [#466](https://github.com/svg153/nan-vscode/pull/466) | test(governance): add window.withProgress to the harness vscode mock | `task/issue-451` | #460 | #460 | MERGEABLE |
| 123 | [#475](https://github.com/svg153/nan-vscode/pull/475) | docs(deps): correct audit high/critical counts and Dependabot totals (#469) | `task/issue-450` | #462 | #462 | MERGEABLE |
| 124 | [#476](https://github.com/svg153/nan-vscode/pull/476) | ci(security): add OpenSSF Scorecard weekly workflow with minimal permissions | `main` | main | — | MERGEABLE |
| 125 | [#477](https://github.com/svg153/nan-vscode/pull/477) | docs(ci): correct stale merge-gate reference in copilot-triage.md | `main` | main | — | MERGEABLE |
| 126 | [#478](https://github.com/svg153/nan-vscode/pull/478) | fix(governance): extend PUBLIC_COMMANDS guard to onCommand registrations in extension.ts | `task/issue-455` | #465 | #465 | MERGEABLE |
| 127 | [#479](https://github.com/svg153/nan-vscode/pull/479) | feat(export): exportar conversaciones a HTML con estilos embebidos | `task/issue-430` | #442 | #442 | MERGEABLE |
| 128 | [#480](https://github.com/svg153/nan-vscode/pull/480) | docs(security): decide marker-less key: value secret redaction policy | `main` | main | — | MERGEABLE |
| 129 | [#481](https://github.com/svg153/nan-vscode/pull/481) | docs(release): add dated drain report for wave 1 of the PR stack (#474) | `task/issue-457` | #464 | #464 | MERGEABLE |
| 130 | [#482](https://github.com/svg153/nan-vscode/pull/482) | feat(ui): show active model and context usage in the status bar | `main` | main | — | MERGEABLE |
| 131 | [#491](https://github.com/svg153/nan-vscode/pull/491) | test(provider): pin complete redaction of multiple credential query params | `main` | main | — | MERGEABLE |
| 132 | [#492](https://github.com/svg153/nan-vscode/pull/492) | ci(governance): guard workflow uses pinning and minimal permissions | `main` | main | — | MERGEABLE |
| 133 | [#493](https://github.com/svg153/nan-vscode/pull/493) | test(export): cover the export commands around the save dialog | `task/issue-471` | #479 | #479 | MERGEABLE |
| 134 | [#494](https://github.com/svg153/nan-vscode/pull/494) | ci(security): keep the two scorecard destinations distinct | `task/issue-473` | #476 | #476 | MERGEABLE |
| 135 | [#495](https://github.com/svg153/nan-vscode/pull/495) | fix(ui): seed the model status bar from completionModel at activation | `task/issue-472` | #482 | #482 | MERGEABLE |
| 136 | [#496](https://github.com/svg153/nan-vscode/pull/496) | fix(security): redact credentials embedded in URLs in exports | `task/issue-471` | #479 | #479 | MERGEABLE |
| 137 | [#497](https://github.com/svg153/nan-vscode/pull/497) | fix(governance): sync PUBLIC_COMMANDS with the export stack | `task/issue-474` | #481 | #481 | MERGEABLE |
| 138 | [#498](https://github.com/svg153/nan-vscode/pull/498) | docs(deps): renew the 2026-12-02 redaction exceptions to 2027-01-06 | `task/issue-469` | #475 | #475 | MERGEABLE |
| 139 | [#505](https://github.com/svg153/nan-vscode/pull/505) | test(governance): close the workflow guard syntax gaps | `task/issue-490` | #492 | #492 | MERGEABLE |
| 140 | [#506](https://github.com/svg153/nan-vscode/pull/506) | ci(security): align scorecard triggers with the OSSF template | `task/issue-473` | #476 | #476 | MERGEABLE |
| 141 | [#507](https://github.com/svg153/nan-vscode/pull/507) | docs(readme): document what the export redactor covers | `task/issue-471` | #479 | #479 | MERGEABLE |
<!-- merge-plan:end -->

## Cadenas (stacks) principales

Las pilas más largas, de raíz a hoja (leer: mergear en este orden):

- **Round 1-2 core**: #227 → #231 → #232 → #245 → #247 → (#256, #257, #262, #263); #227 → #230; #232 → #245 → #247 → #263; #225 → #241 → #260 → #264; #224 → #243 → (#261, #277 → #287); #223 → #242; #228 → (#244, #246).
- **Round 3**: cubierto por la cadena anterior (#256-#264); su plan parcial vive en #278 (issue #268).
- **Deps/CI**: #305 → #315; #307 → #319; #339 → #360; #308 → #309; #273 → #290; #271 → #286; #275 → #288.
- **MCP/security**: #342 → #373 → #376 → (#386 → (#387, #389 → #405 → (#409 → (#411, #428 → #440), #410), #426), #392).
- **Export/redaction**: #361 → #362 → #388 → #393 → (#404 → #408 → (#427, #442 → #461), #406, #407).
- **Profiler**: #341 → (#372, #374 → #390).
- **Round 10 (metrics/audit/diagnostics)**: #421 → #445; #424 → #448 → #459; #425 → (#443, #444); #422 → #446 → #460; #441 → #458.

## Verificación de coherencia

Comprobación rápida de que la tabla sigue siendo coherente con GitHub:

```bash
# todo PR abierto debe aparecer en la tabla y su base debe coincidir
gh pr list --repo svg153/nan-vscode --state open --limit 500 --json number,baseRefName \
  --jq '.[] | "#\(.number) base=\(.baseRefName)"'
```

Si aparecen PRs nuevos (p. ej. los `task/issue-*` de la ronda 12: #458-#461 ya están incluidos), regenerar
el snapshot con el comando de arriba y actualizar este documento en un PR nuevo.

---

*Generado por la Software Factory (round 12, issue #457). Documentación: sin cambios de código.*
