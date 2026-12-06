# AUTONOMOUS-DECISION: one redacted report behind show and copy

> Decision 20 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #195 copies the diagnostics report to the clipboard so it can be pasted into a bug report. Should the copy command build its own text, and how can its redaction stay identical to "Show Diagnostics"?

**Options:**

- Let the copy command assemble its own report from the same pieces; the two outputs can then drift silently.
- Extract the snapshot and the report into shared helpers used by both commands, and prefix the clipboard text with a paste notice (chosen).

**Research:** Clipboard text is likely to be pasted in public, so a difference in redaction between the two commands is a leak rather than a cosmetic bug. The report already carries versions, counts, model ids, and display-only endpoints; `REDACTED` in `src/providerDiagnostics.ts` masks credentials in URLs and parameters, and key values are never read.

**Decision:** `src/extension.ts` splits the work into `diagnosticsInput` and `diagnosticsReport`. `diagnosticsInput` selects host models first because discovery mutates the provider state the report describes, reads secret names only, and returns a `DiagnosticsInput`; `diagnosticsReport` calls `collectDiagnostics` and turns a failure into a user-facing error. `showDiagnostics` and `copyDiagnostics` both consume `diagnosticsReport`, and only `copyDiagnostics` wraps it with `formatClipboardReport`, which prepends an HTML comment stating that the report is safe to paste and contains no keys or `Authorization` headers. `DIAGNOSTICS_COPIED_MESSAGE` confirms the copy, and a clipboard write failure surfaces its own message. Redaction stays in `src/providerDiagnostics.ts` and is applied once to the shared report, so the two commands cannot diverge.

**Follow-up:** If the report ever includes a new category of user data, redact it in `collectDiagnostics` or `formatClipboardReport`, not in either command, so the single redaction path survives.
