# Extension-Plugin Parity Contract

Este documento define el contrato de paridad entre la extensión VS Code (`nanBuilders.*`) y el plugin externo. El plugin directory es una dependencia externa; este contrato documenta qué debe sincronizar.

## Commands

La extensión expone 10 commands (según `contributes.commands` de `package.json`) que el plugin debe invocar o reflejar:

| Command | Título | Plugin equivalente |
|---------|--------|-------------------|
| `nanBuilders.manage` | Manage Provider | Debe llamar al mismo comando o exponer UI equivalente |
| `nanBuilders.refreshModels` | Refresh Models | Debe disparar el mismo refresh o llamar al comando |
| `nanBuilders.setReasoningEffort` | Set Model Reasoning Effort | Debe exponer selector de reasoning effort o llamar al comando |
| `nanBuilders.setCompletionModel` | Set Inline Completion Model | Debe exponer selector de modelo de completions o llamar al comando |
| `nanBuilders.switchProfile` | Switch Active Profile | Debe exponer switch de perfil o llamar al comando |
| `nanBuilders.showUsage` | Show Usage | Debe mostrar información equivalente o llamar al comando |
| `nanBuilders.showModels` | Show Available Models | Debe mostrar catálogo de modelos o llamar al comando |
| `nanBuilders.testConnection` | Test Connection | Debe exponer test de conexión o llamar al comando |
| `nanBuilders.showDiagnostics` | Show Diagnostics | Debe mostrar panel de diagnósticos o llamar al comando |
| `nanBuilders.copyDiagnostics` | Copy Diagnostics Report | Debe copiar reporte de diagnósticos al portapapeles o llamar al comando |

## Configuration Properties

La extensión define 21 properties en `contributes.configuration`. El plugin debe reconocer y respetar estos settings:

| Property | Tipo | Default | Descripción |
|----------|------|---------|-------------|
| `nanBuilders.apiBaseUrl` | string | `https://api.nan.builders/v1` | URL base de la API OpenAI-compatible de NaN Builders |
| `nanBuilders.modelCacheSeconds` | number | `300` | TTL del caché del catálogo de modelos en segundos |
| `nanBuilders.connectTimeoutSeconds` | number | `20` | Segundos de espera por las cabeceras de respuesta antes de timeout |
| `nanBuilders.streamIdleTimeoutSeconds` | number | `120` | Silencio máximo entre chunks del stream antes de abortar la petición |
| `nanBuilders.maxParallelRequests` | number | `7` | Peticiones de chat/completions concurrentes por API key (tope del gateway NaN) |
| `nanBuilders.maxRetries` | number | `2` | Reintentos transparentes de peticiones fallidas antes del primer byte del stream |
| `nanBuilders.showStatusBar` | boolean | `true` | Mostrar uso de NaN (créditos o sesión local) en la status bar |
| `nanBuilders.lowCreditWarningPercent` | number | `10` | Umbral (%) para avisar de créditos bajos; 0 desactiva |
| `nanBuilders.diagnostics.enabled` | boolean | `false` | Escribir diagnósticos temporales al log |
| `nanBuilders.includeUnknownModels` | boolean | `false` | Incluir modelos no reconocidos en el catálogo |
| `nanBuilders.discoveryMode` | string | `curated` | Modo de descubrimiento de modelos (`curated` o `auto`) |
| `nanBuilders.completionModel` | string | (empty) | Modelo para inline (ghost-text) completions; vacío desactiva |
| `nanBuilders.completionMaxTokens` | integer | `64` | Máximo de tokens de la inline completion |
| `nanBuilders.completionDebounceMs` | integer | `150` | Debounce de las inline completions en milisegundos |
| `nanBuilders.completionExcludedLanguages` | array | `["plaintext", "dotenv", "properties"]` | Lenguas donde se desactivan las inline completions |
| `nanBuilders.completionExcludedGlobs` | array | `["**/.env*", "**/*.pem", "**/*.key", "**/secrets/**"]` | Globs de archivos donde se desactivan las inline completions |
| `nanBuilders.defaultReasoningEffort` | string | `auto` | Reasoning effort por defecto (`auto`/`none`/`minimal`/`low`/`medium`/`high`/`xhigh`/`max`) |
| `nanBuilders.reasoningEffortByModel` | object | `{}` | Overrides de reasoning effort por modelo |
| `nanBuilders.profiles` | array | `[]` | Perfiles de provider definidos por el usuario |
| `nanBuilders.activeProfile` | string | (empty) | ID del perfil activo |
| `nanBuilders.failoverOnThrottle` | boolean | `false` | Failover a otro perfil/provider al recibir throttling |

## Procedimiento de verificación de paridad

### 1. Verificar commands

```bash
# Listar commands registrados en la extensión
code --list-extensions --show-versions | grep nanBuilders

# Verificar que el plugin puede invocar cada command
# (desde el plugin, ejecutar uno por cada command de la tabla anterior:)
vscode.commands.executeCommand('nanBuilders.manage')
vscode.commands.executeCommand('nanBuilders.refreshModels')
vscode.commands.executeCommand('nanBuilders.setReasoningEffort')
vscode.commands.executeCommand('nanBuilders.setCompletionModel')
vscode.commands.executeCommand('nanBuilders.switchProfile')
vscode.commands.executeCommand('nanBuilders.showUsage')
vscode.commands.executeCommand('nanBuilders.showModels')
vscode.commands.executeCommand('nanBuilders.testConnection')
vscode.commands.executeCommand('nanBuilders.showDiagnostics')
vscode.commands.executeCommand('nanBuilders.copyDiagnostics')
```

### 2. Verificar configuration

```bash
# Verificar que el plugin lee los settings correctamente
# (desde el plugin:)
const config = vscode.workspace.getConfiguration('nanBuilders')
console.log(config.get('apiBaseUrl'))
console.log(config.get('modelCacheSeconds'))
// ... verificar cada property
```

### 3. Test de paridad

Crear un test que verifique:
- El plugin puede invocar los 10 commands sin error
- El plugin lee las 21 config properties con los valores esperados
- Los valores default coinciden entre extensión y plugin

## Mantenimiento

### Cuándo actualizar este contrato

- al añadir un nuevo command en `package.json` → `contributes.commands`
- al añadir/renombrar/eliminar una config property → `contributes.configuration.properties`
- al cambiar el tipo o default de una property

### Proceso

1. Actualizar `package.json` con el nuevo command/property
2. Actualizar este documento con la nueva entrada
3. Notificar al mantenedor del plugin externo
4. Verificar paridad después del deploy del plugin

## Referencias

- Issue [#294](https://github.com/svg153/nan-vscode/issues/294): identificación de commands/settings a sincronizar
- `package.json`: `contributes.commands` y `contributes.configuration`
- Plugin externo: (directory no disponible en este repo)