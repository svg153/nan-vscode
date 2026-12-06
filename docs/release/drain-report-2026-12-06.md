# Informe de drenaje topológico — ola 1 (2026-12-06)

> Informe fechado generado el **2026-12-06 (UTC+1)** por la Software Factory (round 13, issue #474).
> Sigue el orden topológico de [merge-plan-2026-12-06.md](merge-plan-2026-12-06.md) (rama `task/issue-457`, PR #464).
> **Ningún PR se ha mergido**: los merges tienen gate humano y branch protection; este informe entrega el
> drenaje verificable sin depender de permisos de merge.

## Qué es la ola 1

Las posiciones 1-15 de la tabla del plan (los PRs con base `main` y sus dependencias de primer nivel),
más los PRs que el plan marca explícitamente para acción: rebase de #308 (CONFLICTING) y #444 (ruido de
merge-base), y el cierre de las issues superseded #268/#283.

## Estado verificado por PR (gh, 2026-12-06)

Todos los estados se verificaron con `gh pr view <n> --json state,mergeable,baseRefName,statusCheckRollup`
tras ejecutar las acciones de esta ola.

### Posiciones 1-15 del plan (sin acción de drenaje requerida)

| Pos | PR | Base | Mergeable | Checks | Próximo paso |
| --- | -- | ---- | --------- | ------ | ------------ |
| 1 | #157 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 2 | #223 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 3 | #224 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 4 | #225 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 5 | #226 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 6 | #227 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano); al mergear, retarget de #230/#231 a `main` |
| 7 | #228 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano); al mergear, retarget de #244/#246 a `main` |
| 8 | #229 | `main` | MERGEABLE | 4× SUCCESS | merge (gate humano) |
| 9 | #230 | `task/issue-217` (#227) | MERGEABLE | 4× SUCCESS | esperar base #227 |
| 10 | #231 | `task/issue-217` (#227) | MERGEABLE | 4× SUCCESS | esperar base #227 |
| 11 | #232 | `task/issue-221` (#231) | MERGEABLE | 4× SUCCESS | esperar base #231 |
| 12 | #241 | `task/issue-211` (#225) | MERGEABLE | 4× SUCCESS | esperar base #225 |
| 13 | #242 | `task/issue-208` (#223) | MERGEABLE | 4× SUCCESS | esperar base #223 |
| 14 | #243 | `task/issue-209` (#224) | MERGEABLE | 4× SUCCESS | esperar base #224 |
| 15 | #244 | `task/issue-218` (#228) | MERGEABLE | 4× SUCCESS | esperar base #228 |

Nota: en el snapshot del plan (#457) estos PRs aparecían como `UNKNOWN`; GitHub ya los recalculó y todos
figuran `MERGEABLE` con checks en verde. Ninguna base apilada apunta a una rama obsoleta: todas las ramas
base (`task/issue-208/209/211/217/218/221`) siguen vivas y corresponden a PRs abiertos, por lo que **no
han hecho falta retargets** en esta ola (la regla 2 del plan aplica al mergear una base, y nada se ha
mergido).

## Acciones ejecutadas en esta ola

| PR / issue | Acción | Resultado verificado |
| ---------- | ------ | -------------------- |
| #308 (`feat(ci): add oxlint`, CONFLICTING) | **Rebase** sobre `main` con resolución del conflicto en `.github/workflows/ci.yml`: se conservó la estructura actual de CI de `main` (compile / test:extension / insiders) y se insertó el step `npm run lint` con indentación correcta; el commit redundante de fix de indentación (`f4c805c`) quedó absorbido y se omitió. Force-push con `--force-with-lease` a `task/issue-300-oxlint`. | `CONFLICTING` → **MERGEABLE**, 4× SUCCESS |
| #309 (`test(provider)`, stacked sobre #308) | **Rebase** tras el force-push de su base: `git rebase --onto` sobre el nuevo `task/issue-300-oxlint`, excluyendo el commit de oxlint duplicado (`67af3e1`, ya presente en la base rebasada). Force-push a `task/issue-302`. | `CONFLICTING` → **MERGEABLE** |
| #444 (`docs(readme)`, ruido de merge-base ~543 líneas) | **Limpieza de diff**: la rama `task/issue-434` arrastraba dos merge commits que chupaban código de PRs ajenos (#446/#448, ramas `task/issue-416/417` sin mergear). Se reconstruyó la rama como `origin/task/issue-420` + cherry-pick del único commit propio (`73ef855`, docs-only). Force-push a `task/issue-434`. | Diff 12 archivos/543 líneas → **1 archivo/17 líneas**; MERGEABLE, 4× SUCCESS |
| issue #268 | **Cerrada** como superseded con comentario que enlaza el plan fechado y el PR #464. | state: CLOSED |
| issue #283 | **Cerrada** como superseded con comentario que enlaza el plan fechado y el PR #464. | state: CLOSED |

### Bloqueos documentados

- **#444**: su base es `task/issue-420` (PR #425, open). Tras la limpieza, el README documenta los comandos
  *Search Exported Conversations* y *Show Audit Events* cuyo código vive en #446/#448 (ramas `task/issue-417/416`,
  aún sin mergear). El PR es ahora estrictamente docs-only sobre su base apilada; el gate humano debe tener
  en cuenta que mergear #444 antes que #446/#448 documenta comandos aún no presentes en `main`. Orden
  recomendado del plan: #425 → (#443, #444); #422 → #446 → #460.
- **No se ha force-pusheado ni retargeteado ningún PR fuera de la ola 1** del plan (non-goal respetado).
- **Ningún merge**: los 15 PRs de la ola quedan listos para el gate humano con checks verdes; los merges se
  registrarán como hechos únicamente donde las policies del repo lo permitan.

## Orden recomendado de merge para la ola 1

1. Los 8 PRs con base `main`: #157, #223, #224, #225, #226, #227, #228, #229 (orden por número; todos
   MERGEABLE con checks verdes).
2. En cuanto se mergue cada base, retarget de sus apilados a `main` (GitHub lo hace solo si se borra la rama
   head; si no, `gh pr edit <n> --base main`): #230/#231 tras #227; #232 tras #231; #241 tras #225; #242 tras
   #223; #243 tras #224; #244 tras #228.
3. Independiente: #308 → #309 (ambos ya MERGEABLE tras el rebase de esta ola).
4. Independiente: #444 tras #425 (y con la nota de orden de arriba respecto a #446/#448).

---

*Generado por la Software Factory (round 13, issue #474). Documentación: sin cambios de código.*
