# AUTONOMOUS-DECISION: a stale discovered catalog outranks the curated one, never a live discovery

> Decision 19 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #196 keeps the model picker usable while `/v1/models` is failing. Where should the last live list live, how old may it be, and what may it outrank?

**Options:**

- Keep only the curated catalog when discovery fails (the behaviour before #196).
- Persist the last live list in `globalState`, serve it first on failure, and re-validate every entry on read (chosen).
- Persist it in workspace settings or a file so it can be inspected and edited. Rejected: it is per-machine state, not configuration, and it must not enter a repository.

**Research:** The curated catalog is conservative by design and cannot know about models added to the gateway after the release, while the last live list is the only record of what the user's key could actually call. It is also the more likely list to be stale, so it may stand in only while a fresh discovery is failing. `globalState` is per-machine and never enters a workspace, which matches state that should not be shared or committed.

**Decision:** `src/modelPersistence.ts` defines the envelope under `PERSISTED_MODELS_KEY` (`nanBuilders.lastDiscoveredModels`) with `PERSISTED_MODELS_VERSION` 1 and `MAX_PERSISTED_MODEL_AGE_MS` of 30 days. `serializeModelList` rebuilds each entry through `parseDiscoveredModel`, so only ids and documented metadata fields are stored; `parsePersistedModelList` returns `undefined` for a non-string, unparsable JSON, an unknown version, a missing or out-of-range `savedAt` (including a future timestamp), or no valid entry, and drops individual malformed entries instead of the whole list. In `src/provider.ts`, `persistDiscoveredModels` writes only after a successful non-empty discovery and catches a storage failure as `models.persist.failed`, because persistence may never break the picker; `persistedCatalogModels` re-filters the parsed list with the current `includeUnknownModels` and `discoveryMode` settings and marks every model `persisted`, so `toModelInfo(metadata, fallback?)` renders `NaN Builders - not live-verified`. When discovery fails the order is persisted list, then the curated static catalog; a live discovery always replaces both, and `auto` mode never falls back to the curated catalog because it targets third-party endpoints.

**Follow-up:** If NaN ever ships model metadata in `/v1/models`, most of the curated catalog can go and the fallback age cap can be revisited once gateway outages are measured.
