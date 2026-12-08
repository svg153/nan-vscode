# NaN docs integration: recommending the VS Code extension

Tracking document for [issue #19](https://github.com/svg153/nan-vscode/issues/19).
It holds the exact upstream-ready copy so the documentation PR can be landed the
moment the target repository becomes reachable again.

## Current blocker (verified 2026-12-05)

The official NaN Builders documentation site was the Astro repository
[`helmcode/nan`](https://github.com/helmcode/nan), with VS Code guides at
`src/content/docs/vscode.mdx` (English) and `src/content/docs-es/vscode.mdx`
(Spanish). That repository now returns **HTTP 404** via both REST and GraphQL,
and the previously opened upstream PR `helmcode/nan#107` is inaccessible. No
upstream edit can land until the repository reappears (renamed, relocated, or
public again).

Everything that could be done inside this repository is already in place: the
[README](../README.md#install) documents the Marketplace-first install path,
the pre-release channel, and the VSIX fallback.

## Verified facts used by the copy

| Fact | Value | Checked |
| --- | --- | --- |
| Marketplace listing | <https://marketplace.visualstudio.com/items?itemName=svg153.nan-builders-vscode> (HTTP 200) | 2026-12-05 |
| Publisher | `svg153` (community, not an official NaN Builders publisher) | 2026-12-05 |
| Latest stable in this repo | v1.5.1 (`package.json`) | 2026-12-05 |
| Pre-release channel | Automated on every releasing merge (issue #124) | 2026-11-18 |
| VSIX fallback | <https://github.com/svg153/nan-vscode/releases> | 2026-12-05 |
| Support scope | VS Code Chat/Agent providers, plus opt-in inline ghost-text completions | 2026-12-08 |

## Prepared upstream snippet — English (`src/content/docs/vscode.mdx`)

Insert after the requirements section and **before** the manual Custom
Endpoint configuration, leaving the manual instructions intact as an
alternative.

```mdx
## Community VS Code extension (optional)

In addition to the manual Custom Endpoint setup below, the community-maintained
extension [NaN Builders for VS Code](https://github.com/svg153/nan-vscode)
registers NaN Builders models as native VS Code Chat/Agent providers. It is not
an official NaN Builders product. It also offers optional inline ghost-text
completions, which stay off until you choose a completion model.

**Recommended path (Marketplace):**

1. Install **NaN Builders for VS Code** from the
   [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=svg153.nan-builders-vscode),
   or run `code --install-extension svg153.nan-builders-vscode`.
2. To receive the newest fixes before the stable promotion, open the extension
   in the Extensions view and choose **Switch to Pre-Release Version**.
3. Run **NaN Builders: Manage Provider** from the Command Palette, choose
   **Set or replace API key**, and paste your NaN API key.
4. Run **NaN Builders: Refresh Models** after access changes.

**Fallback (VSIX):** download the latest `.vsix` from the project's
[Releases](https://github.com/svg153/nan-vscode/releases) page and run
**Extensions: Install from VSIX...**. Do not link a specific VSIX version;
always point at the Releases page.

The manual Custom Endpoint instructions below remain fully supported and are
unaffected by this option.
```

## Prepared upstream snippet — Spanish (`src/content/docs-es/vscode.mdx`)

Misma ubicación: tras los requisitos y antes de la configuración manual del
Custom Endpoint, que permanece intacta como alternativa.

```mdx
## Extensión comunitaria para VS Code (opcional)

Además de la configuración manual de Custom Endpoint descrita más abajo, la
extensión mantenida por la comunidad
[NaN Builders for VS Code](https://github.com/svg153/nan-vscode) registra los
modelos de NaN Builders como proveedores nativos de VS Code Chat/Agent. No es
un producto oficial de NaN Builders. También ofrece completado inline
(ghost text) opcional, desactivado hasta que elijas un modelo de completado.

**Ruta recomendada (Marketplace):**

1. Instala **NaN Builders for VS Code** desde el
   [VS Code Marketplace](https://marketplace.visualstudio.com/items?itemName=svg153.nan-builders-vscode)
   o ejecuta `code --install-extension svg153.nan-builders-vscode`.
2. Para recibir las correcciones más recientes antes de la promoción a estable,
   abre la extensión en la vista de Extensiones y elige
   **Switch to Pre-Release Version**.
3. Ejecuta **NaN Builders: Manage Provider** desde la Paleta de comandos,
   elige **Set or replace API key** y pega tu API key de NaN.
4. Ejecuta **NaN Builders: Refresh Models** cuando cambie el acceso.

**Alternativa (VSIX):** descarga el `.vsix` más reciente desde la página de
[Releases](https://github.com/svg153/nan-vscode/releases) del proyecto y
ejecuta **Extensions: Install from VSIX...**. No se enlaza una versión
concreta de VSIX; siempre se apunta a la página de Releases.

Las instrucciones manuales de Custom Endpoint más abajo siguen siendo
totalmente válidas y no se ven afectadas por esta opción.
```

## Acceptance criteria mapping

| Issue #19 criterion | Status here |
| --- | --- |
| EN guide has the community option with working repo/releases links | Snippet ready; links verified (Marketplace 200, Releases live) |
| ES guide is equivalent | Snippet ready, parity with EN |
| No undocumented credential or Marketplace assumption | Steps cover only `Manage Provider`, key paste, `Refresh Models`; Marketplace listing verified live |
| Chat/Agent vs inline completions distinguished; community label | Stated explicitly in both snippets: Chat/Agent native, inline completions opt-in and off by default |
| Manual Custom Endpoint instructions unchanged | Snippets are additive and placed before them |
| Upstream checks (`npm test`, `npx astro check`, `npm run build`) | Blocked with the upstream PR (repository 404) |
| PR links this issue | Pending: to be opened against `helmcode/nan` when it reappears |

## Next action when unblocked

1. Re-verify the Marketplace listing and the target file paths in the
   resurrected `helmcode/nan`.
2. Open the upstream PR from this document's two snippets (supersedes the
   copy of the inaccessible PR `helmcode/nan#107`; the Marketplace-first
   wording replaces its VSIX-only text).
3. Run the upstream checks listed in the acceptance table.
4. Close issue #19 referencing the merged upstream PR.
