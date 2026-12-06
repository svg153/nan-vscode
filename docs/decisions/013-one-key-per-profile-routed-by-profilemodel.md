# AUTONOMOUS-DECISION: one key per profile, routed by `profile::model`

> Decision 13 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** Several NaN API keys on one machine must serve different models, without a second settings table, without storing keys anywhere but SecretStorage, and without breaking single-key installs. Which profile does a request use, and where does that routing live?

**Options:**

- A new `nanBuilders.modelProfiles` map of model id to profile id. It reads clearly, but it duplicates the store that already answers "what per-model configuration applies", so two tables can disagree about the same model.
- Encode the profile in the model id offered to VS Code. Routing then happens implicitly, but every assigned model appears twice in the picker and chat history references a synthesized id that survives only until the profile is renamed.
- One composite key `profile::model` inside the existing `nanBuilders.reasoningEffortByModel` store, whose value is the reasoning effort for that model under that profile (chosen).

**Research:** Model ids from `/v1/models` are opaque but never contain `::`, so a composite key cannot collide with a plain model id, and a store that is a plain object keeps insertion order for stable menus. #112 keys its slot queue by a fingerprint of the API key, which means routing a request with its resolved profile key already yields one queue per key: no change to `src/openai/slotQueue.ts` was needed, and two profiles sharing a key correctly share one queue because the gateway limit is per key. #118 (vendor identity, still pending) shares the failure mode the issue warns about: two installed providers with vendor `nan-builders` can list duplicate models, so profile ownership is documented as per-extension rather than inferred from the vendor.

**Decision:** `src/profiles.ts` is a vscode-free module that owns the whole contract: `nanBuilders.profiles` holds ids only, `nanBuilders.activeProfile` selects the default, keys live under `nanBuilders.profileKey.<profileId>`, and `resolveModelRoute` answers with a profile id plus its provenance (`native`, `assignment`, `active`, `first`, `legacy`). `src/provider.ts` resolves the credential once, at the boundary where the API key was already read, and throws `ProfileKeyMissingError` naming the profile before any request is built; `effortOverride` prefers the composite entry, where `auto` means "routing only". Deleting a profile writes settings first, then clears the secret and its assignments, and `assignedProfileForModel` ignores assignments naming an unconfigured profile, so a stale entry can never resolve a key. With no profiles configured the route is `legacy` and `nanBuilders.apiKey` behaves exactly as before. Diagnostics print ids, routing, and key presence only; `describeRoute` and the `chat.credential`/`inline.credential` events carry the profile id and a boolean, never a value.

**Follow-up:** If a maintainer decision on #118 renames the vendor, profiles keep working unchanged because nothing in this design keys off the vendor string. If automatic failover lands (#119), it must reuse `resolveModelRoute` rather than invent a second precedence order.
