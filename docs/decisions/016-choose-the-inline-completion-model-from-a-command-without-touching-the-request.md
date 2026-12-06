# AUTONOMOUS-DECISION: choose the inline completion model from a command, without touching the request

> Decision 16 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #175 exposes the inline completion model as a command instead of a hand-edited setting, and the feature is turned off by clearing `nanBuilders.completionModel`. Should the command also change how ghost text is requested, and where should the picker rows live?

**Options:**

- Build a second completion path for the chosen model, with its own discovery and defaults.
- Add a command that only writes the existing setting, leaving the `/completions` payload, the debounce, and the default-off behaviour unchanged (chosen).
- Enable inline completions by default so the command always has a model to show. Rejected: ghost text is opt-in and each request is billed.

**Research:** `src/inlineCompletionProvider.ts` reads `nanBuilders.completionModel` on every invocation, and `src/extension.ts` already registers or disposes the provider from a `syncInlineCompletions()` call inside the `onDidChangeConfiguration` listener. `provideLanguageModelChatInformation({ silent: true })` is the same cache the chat model picker fills, so the command can reuse discovery instead of adding a request path.

**Decision:** `nanBuilders.setCompletionModel` opens a QuickPick built by `buildCompletionModelPickItems` in the `vscode`-free `src/completionModelPicker.ts`. `completionModelFromPick` maps a row to the setting value: a model id writes it, the `DISABLE_COMPLETION_MODEL_LABEL` row writes `""`, and a dismissed picker returns `undefined`, so nothing is written. `setCompletionModel` in `src/extension.ts` performs discovery and the global configuration update; the existing listener registers or disposes the provider. The `/completions` payload, the debounce, and the default-off behaviour are unchanged, and a discovery failure or an empty model list leaves the setting untouched behind a non-modal warning.

**Follow-up:** If inline completions ever become opt-in per language instead of per model, revisit the disable row; today it is the only path that clears the setting without the settings UI.
