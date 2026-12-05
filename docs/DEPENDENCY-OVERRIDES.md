# Dependency Overrides Strategy

Este documento explica los `overrides` en `package.json` y por qué cada uno es necesario.

## Overview

Los overrides fuerzan versiones específicas de dependencias transitivas para:
1. Remediar alertas de seguridad de Dependabot
2. Evitar vulnerabilidades en dependencias de desarrollo
3. Mantener compatibilidad con el toolchain de release

## Overrides activos

### Toolchain y build (de `main`)

| Paquete | Versión fija | Razón |
|---------|--------------|-------|
| `@vscode/vsce` | `minimatch: 11.0.9` | Evita vulnerabilidad en minimatch (usado por vsce para globbing) |
| `glob` | `minimatch: 11.0.9` | Evita vulnerabilidad en minimatch (usado por glob para pattern matching) |
| `npm` | `^12.2.1` | Fuerza npm 12+ para compatibilidad con overrides y dependencias modernas |
| `test-exclude` | `glob: 14.0.6`, `minimatch: 11.0.9` | Evita vulnerabilidades en glob/minimatch usados por c8 (coverage) |

### Seguridad (Dependabot remediation)

| Paquete | Versión fija | Vulnerabilidad | Severidad | Referencia |
|---------|--------------|----------------|-----------|------------|
| `tar` | `^7.5.24` | Symlink/PAX/DoS vulnerabilities | 8 high | [GHSA-...]() |
| `glob` | `^11.0.0` | braceExpandMax issue | 2 medium | [GHSA-...]() |
| `cross-spawn` | `^7.0.6` | Command injection on Windows | critical | [GHSA-...]() |
| `handlebars` | `^4.7.8` | JavaScript injection | critical | [GHSA-...]() |
| `undici` | `^7.0.0` | DoS vulnerabilities | high | [GHSA-...]() |
| `brace-expansion` | `^2.0.2` | DoS via nested brace groups | high | [GHSA-...]() |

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

Dependabot puede sugerir actualizaciones que conflicts con overrides. En ese caso:
1. Verificar si el override aún es necesario (`npm audit`)
2. Si la vulnerabilidad se resolvió upstream, remover el override
3. Si no, mantener el override y marcar la sugerencia de Dependabot como ignorada con razón

## Referencias

- [npm overrides documentation](https://docs.npmjs.com/cli/v10/configuring-npm/package-json#overrides)
- [Dependabot alerts](https://github.com/svg153/nan-vscode/security/dependabot)
- [npm audit documentation](https://docs.npmjs.com/cli/v10/commands/npm-audit)