# Dependency Overrides Strategy

Este documento explica los `overrides` en `package.json` y por qué cada uno es necesario.

## Overview

Los overrides fuerzan versiones específicas de dependencias transitivas para:
1. Remediar alertas de seguridad de Dependabot
2. Evitar vulnerabilidades en dependencias de desarrollo
3. Mantener compatibilidad con el toolchain de release

## Overrides activos

### Toolchain y build (ya en `main`)

Verificado contra `package.json` de `main`: los cuatro overrides existen tal cual.

| Paquete | Versión fija | Razón |
|---------|--------------|-------|
| `@vscode/vsce` | `minimatch: 11.0.9` | Evita vulnerabilidad en minimatch (usado por vsce para globbing) |
| `glob` | `minimatch: 11.0.9` | Evita vulnerabilidad en minimatch (usado por glob para pattern matching) |
| `npm` | `^12.2.1` | Fuerza npm 12+ para compatibilidad con overrides y dependencias modernas |
| `test-exclude` | `glob: 14.0.6`, `minimatch: 11.0.9` | Evita vulnerabilidades en glob/minimatch usados por c8 (coverage) |

### Seguridad — pendientes en PR #296 (issue #310)

Estos overrides aún **no existen en `main`**: los añade PR #296 (`task/issue-292`),
cuyo alcance se acotó a dependencias.

**Estado real de las alertas de Dependabot (verificado 2026-12-05):** el repo tiene
10 alerts abiertas — 9 de `tar` y 1 de `glob` (ver Monitoreo). Los advisories de
`handlebars`, `undici` y `brace-expansion` **ya están remediados en `main`** (sus
alertas se cerraron como fixed en noviembre de 2026); sus overrides en PR #296
actúan como pinning preventivo.

| Paquete | Versión fija | Vulnerabilidad | Severidad | Referencia GHSA | Estado de la alerta |
|---------|--------------|----------------|-----------|-----------------|---------------------|
| `tar` | `^7.5.24` | Symlink containment bypass, parsing de headers PAX, deadlocks de extracción | 8 high + 1 medium | [GHSA-jmj2-9c5q-vw73](https://github.com/advisories/GHSA-jmj2-9c5q-vw73), [GHSA-rgjp-p5j7-w36x](https://github.com/advisories/GHSA-rgjp-p5j7-w36x), [GHSA-98v3-7xjr-fg83](https://github.com/advisories/GHSA-98v3-7xjr-fg83) | 9 abiertas |
| `cross-spawn` | `^7.0.6` | Command injection on Windows (spawning de batch files) | critical | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m) | sin alerta; afecta al 7.0.6 instalado |
| `handlebars` | `^4.7.8` | JavaScript injection (bypass de own-property check) | critical | [GHSA-p8wg-vrv2-v86f](https://github.com/advisories/GHSA-p8wg-vrv2-v86f) | remediada en main |
| `undici` | `^7.0.0` | DoS (renegociación TLS) | high | [GHSA-qrxm-fqhp-jwvm](https://github.com/advisories/GHSA-qrxm-fqhp-jwvm) | remediada en main |
| `brace-expansion` | `^2.0.2` | DoS vía recursión no acotada en brace groups anidados | high | [GHSA-qhr7-859c-m2p7](https://github.com/advisories/GHSA-qhr7-859c-m2p7) | remediada en main |

> ⚠️ **Nota sobre `tar`**: el pin `^7.5.24` se queda en la línea 7.x, pero los
> advisories citados (y el resto de alertas high/medium abiertas) se parchean solo
> en `8.0.0` (última 7.x: 7.5.24; última global: 8.1.3). Este override remedia
> únicamente GHSA-ph3c-p786-j4rp (parcheada en 7.5.24); el resto persistirá hasta
> subir el override a `^8.x` en PR #296 — seguimiento diferido al próximo round.

> ⚠️ **Nota sobre pins como mínimos**: `^7.5.24`, `^7.0.6`, `^4.7.8`, `^7.0.0` y
> `^2.0.2` son **límites inferiores**; admiten versiones vulnerables dentro de su
> rango (p. ej. cross-spawn 7.0.x < 7.1.0, handlebars 4.7.8/4.7.9). La remediación
> real depende de que npm resuelva a la versión parcheada (cross-spawn 7.1.2,
> handlebars 4.7.10); para fijación dura, subir el límite inferior a la versión
> parcheada.

### Monitoreo (sin override)

- **glob** — los patrones `ignore` no aplican el límite `braceExpandMax` (medium):
  [GHSA-qxr8-q827-836c](https://github.com/advisories/GHSA-qxr8-q827-836c), alerta
  Dependabot abierta. **No existe** un override `glob: ^11.0.0`: el único override
  de `glob` en `main` fija `minimatch: 11.0.9` (tabla de toolchain). Se monitorea
  la resolución upstream.

## Procedimiento de actualización

### 1. Verificar vulnerabilidades actuales

```bash
npm audit
npm audit --json  # Para análisis programático
```

### 2. Identificar paquetes afectados

```bash
npm ls <package-name> --all  # Ver qué dependencias usan el paquete vulnerable
npm ls tar glob cross-spawn handlebars undici brace-expansion
```

### 3. Actualizar overrides

Editar `package.json` → campo `overrides`:

```json
{
  "overrides": {
    "package-name": "^fixed-version",
    "nested-package": {
      "sub-dependency": "fixed-version"
    }
  }
}
```

**Nota**: Los overrides anidados (objeto) son más específicos que los de cadena (string). Usar objeto cuando se necesita forzar solo una sub-dependencia.

### 4. Regenerar lock file

```bash
npm install
```

### 5. Validar

```bash
npm audit           # Verificar que la vulnerabilidad se resolvió
npm run check       # Asegurar que tests pasan
npm run package     # Verificar que el build funciona
```

### 6. Documentar

Actualizar este archivo con:
- Paquete y versión fija
- Vulnerabilidad remediada (con referencia GHSA si existe)
- Severidad
- Fecha de adición del override

## Mantenimiento

### Revisión periódica

- **Frecuencia**: mensual o tras cada Dependabot alert
- **Acción**: ejecutar `npm audit` y revisar si los overrides siguen siendo necesarios
- **Remoción**: si una vulnerabilidad se fija en la versión upstream, remover el override y verificar que `npm audit` sigue limpio

### Conflictos con Dependabot

Dependabot puede sugerir actualizaciones que entren en conflicto con los overrides. En ese caso:
1. Verificar si el override aún es necesario (`npm audit`)
2. Si la vulnerabilidad se resolvió upstream, remover el override
3. Si no, mantener el override y marcar la sugerencia de Dependabot como ignorada con razón

## Referencias

- [npm overrides documentation](https://docs.npmjs.com/cli/v10/configuring-npm/package-json#overrides)
- [Dependabot alerts](https://github.com/svg153/nan-vscode/security/dependabot)
- [npm audit documentation](https://docs.npmjs.com/cli/v10/commands/npm-audit)