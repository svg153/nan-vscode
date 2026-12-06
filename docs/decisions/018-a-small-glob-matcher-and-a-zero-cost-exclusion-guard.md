# AUTONOMOUS-DECISION: a small glob matcher and a zero-cost exclusion guard

> Decision 18 of 22. Migrated from [docs/DECISIONS.md](../DECISIONS.md) (content preserved verbatim).


**Question:** #189 skips inline completions for excluded languages and file patterns, but the check runs on every keystroke and the repository avoids new runtime dependencies. Which glob syntax should be supported, how should casing behave, and where should the guard sit?

**Options:**

- Use a general glob library, or expand braces and character classes by hand so patterns behave like `.gitignore`.
- Support only `**`, `*` and `?` in a hand-rolled `globToRegExp`, match case-insensitively on every platform, and return before any request work (chosen).

**Research:** Inline completions are latency-sensitive, so the guard should be pure and cheap; `src/completionExclusions.ts` imports neither `vscode` nor a package. VS Code file globs are case-insensitive on Windows, and a setting typed with different casing must not change the outcome on another platform, which is why the compiled expression always uses the `i` flag. A pattern without a leading `**` may match at any depth (`*.pem` matches `src/a.pem`), mirroring VS Code file globs, and both `/` and `\` are accepted as separators. Braces and character classes are deliberately not expanded: they carry most of the dialect ambiguity, and the smaller language is the easier contract to document.

**Decision:** `src/completionExclusions.ts` holds `DEFAULT_COMPLETION_EXCLUDED_LANGUAGES` (`plaintext`, `dotenv`, `properties`), `DEFAULT_COMPLETION_EXCLUDED_GLOBS` (`**/.env*`, `**/*.pem`, `**/*.key`, `**/secrets/**`), `isCompletionExcluded`, `globToRegExp`, and `readStringList`. `readStringList` returns `undefined` for a hand-edited non-array value, so the defaults still apply instead of breaking completion. In `src/inlineCompletionProvider.ts` the guard runs after the previous request is aborted and before the secret is read, the request is built, a queue slot is taken, or usage is recorded, so an excluded document costs nothing and stays silent; the run emits the `inline.excluded` diagnostic and returns `undefined`.

**Follow-up:** Add brace or character-class support only when a reported pattern needs it, and extend `globToRegExp` rather than swapping in a library, so the guard stays dependency-free.
