# Triaje de PRs de Renovate — 2026-12-05

Triaje solicitado en #266 para limpiar el backlog de PRs de Renovate supuestamente
obsoletos: **#210, #213, #214, #215, #216 y #166**.

## Método

Para cada PR se verificó, contra el estado actual del repositorio
(`svg153/nan-vscode`, rama `main` en el momento del triaje):

1. Estado y mergeabilidad (`gh pr view`).
2. Estado de CI (`gh pr checks`).
3. Si la versión/digest propuesto sigue siendo vigente frente al registro
   (npm / releases de GitHub Actions).
4. Si `main` ya contiene la actualización (es decir, si el PR quedó redundante).
5. Fecha del último push de Renovate (un PR es obsoleto si Renovate lo reemplazó
   por otro con una versión superior).

## Resumen

**Ninguno de los seis PRs está obsoleto.** Renovate los actualizó por última vez
entre el 3 y el 4 de diciembre de 2026, todos están `MERGEABLE` (sin conflictos),
todos los checks de CI están en verde, y cada versión/digest propuesto sigue siendo
el vigente. Lo único que los retiene es la protección de rama
(`mergeStateStatus: BLOCKED`), que exige una **aprobación humana de review**: no es
una acción automatizable ni parte del alcance de esta issue.

| PR | Paquete | Cambio propuesto | ¿Sigue vigente? | CI | Estado de merge | Decisión |
|----|---------|------------------|-----------------|----|----|----|
| #210 | `amannn/action-semantic-pull-request` | digest → `66e7292` | Sí (digest actual) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |
| #213 | `@types/node` | → `26.6.11` | Sí (última en npm) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |
| #214 | `actions/setup-node` | digest → `8fccf15` | Sí (digest actual) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |
| #215 | `glob` | `14.0.6` → `14.0.7` | Sí (ver nota) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |
| #216 | `minimatch` | `11.0.9` → `11.0.10` | Sí (última en npm) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |
| #166 | `actions/dependency-review-action` | `v5.0.0` → `v5.0.1` | Sí (última release) | ✅ pasa | BLOCKED (falta review) | **Mantener abierto** |

## Detalle por PR

- **#213 (`@types/node` 26.6.11)** — 26.6.11 es la última versión publicada en npm.
  `main` aún no la incorpora. Relevante.
- **#216 (`minimatch` 11.0.10)** — 11.0.10 es la última versión en npm; `main` está
  en 11.0.9 (fijado en `package.json`). Relevante.
- **#166 (`dependency-review-action` v5.0.1)** — v5.0.1 es la última release
  (2026-11-17). `main` está en v5.0.0. Relevante.
- **#210 / #214 (digests de GitHub Actions)** — Renovate recalculó los pines de
  digest el 3 de diciembre; los PRs reflejan el digest actual de cada acción.
  Exentos de `minimumReleaseAge` (los digests no tienen fecha de release), así que
  no hay bloqueo de estabilidad pendiente.
- **#215 (`glob` 14.0.7)** — existe un `glob` 15.0.0 en npm (major), pero **no** hay
  PR de Renovate para 15.x. Esto es esperado con `config:recommended` más la regla de
  `renovate.json` que retarda los *majors* de npm 14 días mediante
  `minimumReleaseAge`. Mientras 15.x está en periodo de espera (o pendiente de
  compatibilidad), **14.0.7 sigue siendo la actualización vigente dentro del rango
  activo** y `main` está en 14.0.6. El PR no está obsoleto; cuando 15.x supere la
  política de estabilidad, Renovate abrirá el PR de major correspondiente. No se cierra.

## Acciones tomadas en el repositorio

Ninguna de fusión ni cierre. Conforme al alcance de #266:

- **No se cierra ningún PR**: todos aportan una actualización vigente y en verde.
- **No se cambia la configuración de Renovate** (declarado *non-goal* en la issue).
- **No se hace merge**: está bloqueado por protección de rama que exige aprobación
  humana; el merge directo sin gates también es *non-goal*.

## Qué se necesita de un humano

Aprobar/revisar los PRs que se quieran incorporar. Sugerencia de orden (los puramente
de lockfile/acciones son bajo riesgo):

1. #214, #210, #166 (digests y una action) — riesgo mínimo.
2. #213, #216, #215 (npm deps, todas con CI verde y `stability-days` superado) — bajo riesgo.

## Criterios de aceptación de #266

- [x] Cada PR obsoleto potencial fue revisado: verificado que **ninguno** está obsoleto;
  por tanto todos quedan **actualizados** (Renovate ya los puso al día) en lugar de cerrados.
- [x] Los PRs actualizados tienen CI en verde (confirmado con `gh pr checks`).
- [x] Triaje documentado en este archivo.
