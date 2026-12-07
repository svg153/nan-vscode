# CodeQL Findings Triage

This document records the triage of CodeQL alerts for the `svg153/nan-vscode` repository.

## Summary

**Status: 1 open alert fixed in code, 3 dismissed as false positives** as of 2026-12-07.

CodeQL runs on pull requests and pushes to `main` via the `CodeQL` workflow (added in PR #321).
Because the required status check fails while a PR's analysis carries any open result, every
alert below is either fixed or dismissed with a written reason.

## Triage (2026-12-07)

| Alert | Severity | Rule | File | Decision | Reason |
|-------|----------|------|------|----------|--------|
| #13 | warning | `js/incomplete-sanitization` | `test/publicCommandsGuard.test.ts` | **Fixed** | The guard built a `RegExp` from a command id after escaping only `.`, so an id containing `+`, `(` or `[` produced an invalid or over-matching pattern. It now escapes every metacharacter with the canonical `/[.*+?^${}()|[\]\\]/g` class, and two tests pin literal matching. |
| #12 | warning | `js/incomplete-sanitization` | `scripts/merge-plan.cjs` | **Dismissed — false positive** | `escapeCell` prepares text for a **Markdown table**, where only `|` (column separator) and newlines need escaping. Backslash-escaping HTML/JSON metacharacters would corrupt the PR titles instead of protecting anything: the output is a committed documentation file, never executed or interpolated into a shell. |
| #11 | warning | `js/insufficient-password-hash` | `src/openai/slotQueue.ts` | **Dismissed — false positive** | `credentialId` is a **queue keying fingerprint**, not password storage: it hashes an API key the extension already holds in memory to key a slot queue, is truncated to 16 hex chars, and is never persisted. A slow KDF would make every request slower for no security gain, and the stored keys remain in SecretStorage. |
| #10 | warning | `js/stack-trace-exposure` | `com.github.copilot/extensions/nan-builders/extension.mjs` | **Dismissed — false positive** | The tainted value is an error **message** that travels into the plugin's own loopback JSON response, already passed through `redactSecret` and truncated to 300 chars. No `stack` property is read anywhere in the file, and the server only binds loopback for the local Copilot App UI. |

## Process

1. CodeQL runs on PRs and pushes to `main`.
2. Alerts appear in the **Security** tab.
3. Triage each alert here with one of: **Fixed** (with the change), **Dismissed — false positive**
   (with the reason), or **Dismissed — won't fix** (with the accepted risk).
4. Dismiss the alert in GitHub with the same reason so the required check stops blocking PRs.
5. Re-check this file whenever the CodeQL rule set or the query packs change.
