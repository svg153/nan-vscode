# AUTONOMOUS-DECISION: the fill-in-the-middle suffix is session-scoped and blamed only when the retry works

> Decision 22 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #188 sends the code after the cursor as a `suffix`, so a fill-in-the-middle gateway can complete in the middle of a file instead of guessing. Some gateways reject the field. Where should that knowledge live, and when may a model be marked suffix-unsupported?

**Options:**

- Persist the support flag in settings or `globalState`, so one rejection is remembered across reloads.
- Keep the flag in memory for the session, retry once without the suffix, and mark the model unsupported only after that retry succeeds (chosen).
- Skip the suffix permanently for any model that rejects it. Rejected: a failure that has nothing to do with the suffix would disable it for good.

**Research:** Gateway support is a property of the deployed service, not of the user's configuration, and it can change with an upgrade, so storing it as a setting would let a single rejection outlive the behaviour it recorded. The retry is cheap and already bounded, and its outcome is the only evidence that distinguishes "the suffix was refused" from "the request was refused".

**Decision:** `src/inlineCompletion.ts` defines `MAX_SUFFIX_CHARS` at 1000, the `suffix` field on `CompletionRequest`, and `createCompletionSuffixSupport`, which returns an in-memory `CompletionSuffixSupport` with `supports` and `markUnsupported`; nothing is written to settings or `globalState`. `buildCompletionRequest` omits the suffix when support is false or the cursor sits at end of file, and `trimSuffixOverlap` drops the longest start of the suffix that a suggestion repeats at its end so restated code is not inserted twice, with a suggestion left holding nothing but that overlap discarded instead of inserted. `requestInlineCompletion` sends the suffix once and retries once through `sendCompletionOnce`, without it, only when the response is an HTTP 400 or 422 — the statuses in `SUFFIX_REJECTION_STATUSES`. If that retry fails, the original outcome is returned and the model is not blamed; `markUnsupported` runs only after the retry succeeds, so a failed request can never teach the session the wrong lesson. `src/inlineCompletionProvider.ts` creates one `suffixSupport` per provider and passes it on every request, so the memory spans documents within a session but not a reload.

**Follow-up:** The flag is dropped on reload and relearned on the first 400 or 422. That is deliberate; persisting it becomes worth revisiting only if a gateway starts rejecting the field on every request.
