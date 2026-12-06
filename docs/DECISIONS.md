# Product and implementation decisions

The marker `AUTONOMOUS-DECISION` is used for decisions made during implementation that are useful to revisit later.

> **This file is now an index.** Full decision text lives in [docs/decisions/](decisions/README.md), one file per decision.
> Headings are preserved so existing links and anchors keep working.

## AUTONOMOUS-DECISION: native provider, not a second chat UI

Full text: [docs/decisions/001-native-provider-not-a-second-chat-ui.md](decisions/001-native-provider-not-a-second-chat-ui.md)

## AUTONOMOUS-DECISION: `/v1/models` is authoritative for availability

Full text: [docs/decisions/002-v1models-is-authoritative-for-availability.md](decisions/002-v1models-is-authoritative-for-availability.md)

## AUTONOMOUS-DECISION: use SecretStorage

Full text: [docs/decisions/003-use-secretstorage.md](decisions/003-use-secretstorage.md)

## AUTONOMOUS-DECISION: do not reuse the nan-cli web session

Full text: [docs/decisions/004-do-not-reuse-the-nan-cli-web-session.md](decisions/004-do-not-reuse-the-nan-cli-web-session.md)

## AUTONOMOUS-DECISION: credits UI parity items from a sibling project

Full text: [docs/decisions/005-credits-ui-parity-items-from-a-sibling-project.md](decisions/005-credits-ui-parity-items-from-a-sibling-project.md)

## AUTONOMOUS-DECISION: Marketplace branding remains community-scoped

Full text: [docs/decisions/006-marketplace-branding-remains-community-scoped.md](decisions/006-marketplace-branding-remains-community-scoped.md)

## AUTONOMOUS-DECISION: gateway errors map to a shared taxonomy

Full text: [docs/decisions/007-gateway-errors-map-to-a-shared-taxonomy.md](decisions/007-gateway-errors-map-to-a-shared-taxonomy.md)

## AUTONOMOUS-DECISION: agentic workflows stay on Copilot with explicit budget caps

Full text: [docs/decisions/008-agentic-workflows-stay-on-copilot-with-explicit-budget-caps.md](decisions/008-agentic-workflows-stay-on-copilot-with-explicit-budget-caps.md)

## AUTONOMOUS-DECISION: November model reasoning ladders follow the published bullets

Full text: [docs/decisions/009-november-model-reasoning-ladders-follow-the-published-bullets.md](decisions/009-november-model-reasoning-ladders-follow-the-published-bullets.md)

## AUTONOMOUS-DECISION: vendor id stays `nan-builders` as an immutable contract

Full text: [docs/decisions/010-vendor-id-stays-nan-builders-as-an-immutable-contract.md](decisions/010-vendor-id-stays-nan-builders-as-an-immutable-contract.md)

## AUTONOMOUS-DECISION: trim history in atomic units, middle-out

Full text: [docs/decisions/011-trim-history-in-atomic-units-middle-out.md](decisions/011-trim-history-in-atomic-units-middle-out.md)

## AUTONOMOUS-DECISION: queue requests per API key at the gateway limit

Full text: [docs/decisions/012-queue-requests-per-api-key-at-the-gateway-limit.md](decisions/012-queue-requests-per-api-key-at-the-gateway-limit.md)

## AUTONOMOUS-DECISION: one key per profile, routed by `profile::model`

Full text: [docs/decisions/013-one-key-per-profile-routed-by-profilemodel.md](decisions/013-one-key-per-profile-routed-by-profilemodel.md)

## AUTONOMOUS-DECISION: multi-key rotation stays off; fixed routing, opt-in failover only

Full text: [docs/decisions/014-multi-key-rotation-stays-off-fixed-routing-opt-in-failover-only.md](decisions/014-multi-key-rotation-stays-off-fixed-routing-opt-in-failover-only.md)

## AUTONOMOUS-DECISION: retry transient failures before the stream starts, on the same key

Full text: [docs/decisions/015-retry-transient-failures-before-the-stream-starts-on-the-same-key.md](decisions/015-retry-transient-failures-before-the-stream-starts-on-the-same-key.md)

## AUTONOMOUS-DECISION: choose the inline completion model from a command, without touching the request

Full text: [docs/decisions/016-choose-the-inline-completion-model-from-a-command-without-touching-the-request.md](decisions/016-choose-the-inline-completion-model-from-a-command-without-touching-the-request.md)

## AUTONOMOUS-DECISION: the profile picker is a pure module and reuses the settings listener

Full text: [docs/decisions/017-the-profile-picker-is-a-pure-module-and-reuses-the-settings-listener.md](decisions/017-the-profile-picker-is-a-pure-module-and-reuses-the-settings-listener.md)

## AUTONOMOUS-DECISION: a small glob matcher and a zero-cost exclusion guard

Full text: [docs/decisions/018-a-small-glob-matcher-and-a-zero-cost-exclusion-guard.md](decisions/018-a-small-glob-matcher-and-a-zero-cost-exclusion-guard.md)

## AUTONOMOUS-DECISION: a stale discovered catalog outranks the curated one, never a live discovery

Full text: [docs/decisions/019-a-stale-discovered-catalog-outranks-the-curated-one-never-a-live-discovery.md](decisions/019-a-stale-discovered-catalog-outranks-the-curated-one-never-a-live-discovery.md)

## AUTONOMOUS-DECISION: one redacted report behind show and copy

Full text: [docs/decisions/020-one-redacted-report-behind-show-and-copy.md](decisions/020-one-redacted-report-behind-show-and-copy.md)

## AUTONOMOUS-DECISION: the available-models picker reports live metadata and never moves the chat model

Full text: [docs/decisions/021-the-available-models-picker-reports-live-metadata-and-never-moves-the-chat-model.md](decisions/021-the-available-models-picker-reports-live-metadata-and-never-moves-the-chat-model.md)

## AUTONOMOUS-DECISION: the fill-in-the-middle suffix is session-scoped and blamed only when the retry works

Full text: [docs/decisions/022-the-fill-in-the-middle-suffix-is-session-scoped-and-blamed-only-when-the-retry-works.md](decisions/022-the-fill-in-the-middle-suffix-is-session-scoped-and-blamed-only-when-the-retry-works.md)
