# Dependency overrides strategy

This document explains the `overrides` block in `package.json`. It is kept honest by
`test/dependencyOverrides.test.ts`, which fails when a pin exists in `package.json` and
not here, or here and not in `package.json`.

Advice triage (which advisories remain, why, and when the exception is reviewed) lives in
[`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md). This file covers only the overrides themselves.

## Why overrides exist

The extension has **no production dependencies** and packages with
`vsce package --no-dependencies`, so every dependency below is development or release
tooling. Overrides are used to:

1. move a transitive copy above an advisory range where the consumer's declared range allows it;
2. keep one version of a glob matcher across `vsce`, `glob` and `test-exclude`;
3. select the `npm` release that semantic-release drives, because several advisories are in
   copies bundled inside the `npm` tarball and can only be reached by choosing the `npm` version.

## Active overrides

| Package | Pin | Why |
|---------|-----|-----|
| `@vscode/vsce` | `minimatch: 11.0.22` | One minimatch version across the packaging toolchain; `11.0.22` is above every minimatch advisory range. |
| `glob` | `minimatch: 11.0.22` | Same matcher version for the `glob` consumer instead of its own nested copy. |
| `test-exclude` | `glob: 15.0.3`, `minimatch: 11.0.22` | `c8`'s coverage consumer gets the patched `glob` and the shared matcher. |
| `cross-spawn` | `^8.0.0` | Command injection on Windows is fixed in `7.0.6`; this pin selects the 8.x line. |
| `npm` | `^12.2.1` | `semantic-release` runs the npm CLI; this pin ships the `tar`, `minimatch` and `glob` copies recorded in the audit doc. |

**String vs object**: an object override targets one sub-dependency and leaves the rest alone,
which is why the matcher pins are nested. A string override replaces every instance of that
package.

## Not overridden on purpose

`tar`, `handlebars`, `undici` and `brace-expansion` are **not** listed above. Their remaining
advisory rows point at copies bundled inside the `npm` tarball (`inBundle: true`), which an
override cannot redirect, or at ranges with no fixed release. Those rows are tracked with a
review date in [`DEPENDENCY-AUDIT.md`](DEPENDENCY-AUDIT.md). Do not add an override for a
package just because `npm audit` names it — check whether the copy is bundled first, or the
override will either do nothing or break the release toolchain.

## Procedure

1. **Find the real path.** `npm ls <package> --all` shows which consumer resolves the copy;
   `npm audit --json` shows whether the fix is inside a bundle.
2. **Change one pin.** Edit `package.json` → `overrides`, and update the table above in the
   same commit so `test/dependencyOverrides.test.ts` stays green.
3. **Regenerate the lockfile.** `npm install`, then `npm ls <package> --all` to confirm the
   resolved version.
4. **Re-verify the gates.** `npm run audit:dependencies`, `npm run check`, `npm run package`.
   A pin that breaks the toolchain shows up as a lint, coverage or packaging failure.
