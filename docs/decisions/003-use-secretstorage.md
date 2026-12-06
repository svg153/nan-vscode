# AUTONOMOUS-DECISION: use SecretStorage

> Decision 3 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** Where should the NaN API key live?

**Options:**

- VS Code settings.
- A local config file.
- VS Code `SecretStorage`.

**Decision:** Use `SecretStorage`. The key must not be written to the workspace or settings JSON.
