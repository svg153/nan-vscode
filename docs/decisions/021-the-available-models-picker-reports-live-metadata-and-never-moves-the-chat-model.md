# AUTONOMOUS-DECISION: the available-models picker reports live metadata and never moves the chat model

> Decision 21 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #190 adds a command that lists the models the configured key can call. Which numbers may the list show, and should selecting a row apply that model to the chat?

**Options:**

- Show every field the extension can produce, including curated values for models the live response did not describe.
- Show `maxOutputTokens` and the capability flags only when they came from a live `/v1/models` response, and make selecting a row a read-only copy instead of a model switch (chosen).
- Let the row selection call `selectChatModels`, so the command doubles as a model switcher. Rejected: a lookup the user ran to inspect their key would silently change the conversation they are in.

**Research:** The curated catalog in `src/modelCatalog.ts` is a release-time guess: it cannot know the output ceiling, the modalities, or the tool support of the key that is actually configured, so rendering those fields as if they had been observed would be a promise the extension cannot keep. `provideLanguageModelChatInformation({ silent: true })` already returns the live list behind the same cache the chat picker fills, so the command reads a value it already has instead of adding a second request path.

**Decision:** `src/provider.ts` records the live response in `lastDiscoveryMetadata` and exposes it through `cachedModelMetadata()`. The field is set only by a successful discovery and cleared on a base URL change, a key change, a discovery failure, the curated static fallback, and `refresh()`, so it cannot outlive the state it described and `undefined` means "these models are not live-verified". `src/availableModelPicker.ts` imports no `vscode` and exports `AvailableModelOption`, `AvailableModelPickItem`, `buildAvailableModelPickItems` and `formatTokenCount`; rows are deduplicated by id, the first occurrence of a duplicate wins, and the capability line is rendered from the same option the numbers come from. `showAvailableModels` in `src/extension.ts` builds the options through `toAvailableModelOptions` and refuses to show a list at all when `cachedModelMetadata()` is `undefined` — no live proof, no picker — rather than advertising curated numbers for a key nobody has verified. Selecting a row writes the model id to the clipboard and confirms it, so neither the chat model selection, the `profile::model` routing, nor `nanBuilders.completionModel` can change as a side effect of looking at the list.

**Follow-up:** If a controlled way to switch the chat model from a command ever exists, add it as its own command and keep this one read-only.
