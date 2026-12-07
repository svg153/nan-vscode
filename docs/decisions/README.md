# Architecture Decision Records

One file per decision. Decisions were originally recorded in [docs/DECISIONS.md](../DECISIONS.md);
that file remains as an index so existing links keep working.

| # | Decision | File |
|---|----------|------|
| 1 | [native provider, not a second chat UI](001-native-provider-not-a-second-chat-ui.md) | `001-native-provider-not-a-second-chat-ui.md` |
| 2 | [`/v1/models` is authoritative for availability](002-v1models-is-authoritative-for-availability.md) | `002-v1models-is-authoritative-for-availability.md` |
| 3 | [use SecretStorage](003-use-secretstorage.md) | `003-use-secretstorage.md` |
| 4 | [do not reuse the nan-cli web session](004-do-not-reuse-the-nan-cli-web-session.md) | `004-do-not-reuse-the-nan-cli-web-session.md` |
| 5 | [credits UI parity items from a sibling project](005-credits-ui-parity-items-from-a-sibling-project.md) | `005-credits-ui-parity-items-from-a-sibling-project.md` |
| 6 | [Marketplace branding remains community-scoped](006-marketplace-branding-remains-community-scoped.md) | `006-marketplace-branding-remains-community-scoped.md` |
| 7 | [gateway errors map to a shared taxonomy](007-gateway-errors-map-to-a-shared-taxonomy.md) | `007-gateway-errors-map-to-a-shared-taxonomy.md` |
| 8 | [agentic workflows stay on Copilot with explicit budget caps](008-agentic-workflows-stay-on-copilot-with-explicit-budget-caps.md) | `008-agentic-workflows-stay-on-copilot-with-explicit-budget-caps.md` |
| 9 | [November model reasoning ladders follow the published bullets](009-november-model-reasoning-ladders-follow-the-published-bullets.md) | `009-november-model-reasoning-ladders-follow-the-published-bullets.md` |
| 10 | [vendor id stays `nan-builders` as an immutable contract](010-vendor-id-stays-nan-builders-as-an-immutable-contract.md) | `010-vendor-id-stays-nan-builders-as-an-immutable-contract.md` |
| 11 | [trim history in atomic units, middle-out](011-trim-history-in-atomic-units-middle-out.md) | `011-trim-history-in-atomic-units-middle-out.md` |
| 12 | [queue requests per API key at the gateway limit](012-queue-requests-per-api-key-at-the-gateway-limit.md) | `012-queue-requests-per-api-key-at-the-gateway-limit.md` |
| 13 | [one key per profile, routed by `profile::model`](013-one-key-per-profile-routed-by-profilemodel.md) | `013-one-key-per-profile-routed-by-profilemodel.md` |
| 14 | [multi-key rotation stays off; fixed routing, opt-in failover only](014-multi-key-rotation-stays-off-fixed-routing-opt-in-failover-only.md) | `014-multi-key-rotation-stays-off-fixed-routing-opt-in-failover-only.md` |
| 15 | [retry transient failures before the stream starts, on the same key](015-retry-transient-failures-before-the-stream-starts-on-the-same-key.md) | `015-retry-transient-failures-before-the-stream-starts-on-the-same-key.md` |
| 16 | [choose the inline completion model from a command, without touching the request](016-choose-the-inline-completion-model-from-a-command-without-touching-the-request.md) | `016-choose-the-inline-completion-model-from-a-command-without-touching-the-request.md` |
| 17 | [the profile picker is a pure module and reuses the settings listener](017-the-profile-picker-is-a-pure-module-and-reuses-the-settings-listener.md) | `017-the-profile-picker-is-a-pure-module-and-reuses-the-settings-listener.md` |
| 18 | [a small glob matcher and a zero-cost exclusion guard](018-a-small-glob-matcher-and-a-zero-cost-exclusion-guard.md) | `018-a-small-glob-matcher-and-a-zero-cost-exclusion-guard.md` |
| 19 | [a stale discovered catalog outranks the curated one, never a live discovery](019-a-stale-discovered-catalog-outranks-the-curated-one-never-a-live-discovery.md) | `019-a-stale-discovered-catalog-outranks-the-curated-one-never-a-live-discovery.md` |
| 20 | [one redacted report behind show and copy](020-one-redacted-report-behind-show-and-copy.md) | `020-one-redacted-report-behind-show-and-copy.md` |
| 21 | [the available-models picker reports live metadata and never moves the chat model](021-the-available-models-picker-reports-live-metadata-and-never-moves-the-chat-model.md) | `021-the-available-models-picker-reports-live-metadata-and-never-moves-the-chat-model.md` |
| 22 | [the fill-in-the-middle suffix is session-scoped and blamed only when the retry works](022-the-fill-in-the-middle-suffix-is-session-scoped-and-blamed-only-when-the-retry-works.md) | `022-the-fill-in-the-middle-suffix-is-session-scoped-and-blamed-only-when-the-retry-works.md` |
