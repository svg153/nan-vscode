# CodeQL Findings Triage

This document records the triage of CodeQL alerts for the `svg153/nan-vscode` repository.

## Summary

**Status: 0 open alerts** as of 2026-12-06.

CodeQL is configured to run on pull requests and pushes to `main` via `.github/workflows/codeql.yml` (added in PR #321, round 5).

## Open Alerts

| Alert ID | Severity | Rule | File | Decision | Follow-up |
|----------|----------|------|------|----------|-----------|
| — | — | — | — | — | — |

No open alerts.

## Closed/Resolved Alerts

| Alert ID | Severity | Rule | File | Decision | Resolution |
|----------|----------|------|------|----------|------------|
| — | — | — | — | — | — |

No closed alerts.

## Process

1. CodeQL runs on PRs and pushes to `main`.
2. Alerts appear in the **Security** tab.
3. Each alert is triaged:
   - **True positive**: Fix in code, close alert.
   - **False positive**: Dismiss with justification, close alert.
   - **Mitigated**: Document mitigation, close alert if risk is acceptable.
4. Critical alerts must be resolved before merge (branch protection may enforce this).

## Next Steps

- Monitor CodeQL runs on new PRs.
- If alerts appear, add them to this document with a decision.
- Update this document after each triage pass.

---

*Last updated: 2026-12-06*