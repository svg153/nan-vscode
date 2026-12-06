# AUTONOMOUS-DECISION: the profile picker is a pure module and reuses the settings listener

> Decision 17 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #184/#193 switches the active profile from the command palette and shows that profile in the status bar tooltip. Where should the QuickPick rows and the status bar label live, and how should the label learn that the active profile changed?

**Options:**

- Build the rows inline in `src/extension.ts` and refresh the status bar with new event wiring.
- Extract the rows and the label into a `vscode`-free module, and let the existing `onDidChangeConfiguration` -> `provider.refresh()` path carry the update (chosen).

**Research:** `UsageTracker` already renders the status bar text and imports `statusBarProfileLabel`, and `src/extension.ts` refreshes the provider and the usage view from one `workspace.onDidChangeConfiguration` handler. A second notification path would duplicate that refresh and could show a label that disagrees with routing. `resolveActiveProfile` is the single precedence rule, so marking a row without it could show an "active" profile that is not the one serving requests.

**Decision:** `src/profilePicker.ts` imports no `vscode` and owns `buildProfilePickItems`, `profileFromPick`, and `statusBarProfileLabel`. `buildProfilePickItems` marks the profile returned by `resolveActiveProfile`, so an empty or stale `nanBuilders.activeProfile` still displays the routing truth; `profileFromPick` returns the id to write, or `undefined` when the picker is dismissed; `statusBarProfileLabel` returns a name only when more than one profile is configured, because a single profile adds noise without an action. `switchActiveProfile` writes through `writeProfileSettings` and calls `provider.refresh()`, and the label follows through the existing configuration listener, so no new wiring was added. Only profile ids are shown; keys stay in SecretStorage.

**Follow-up:** Keep any future status bar profile text in this module rather than formatting it in `UsageTracker`, so the pure rows and the label cannot disagree about which profile is active.
