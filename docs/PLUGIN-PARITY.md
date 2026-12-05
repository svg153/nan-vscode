# Extension-Plugin Parity Contract

Este documento define el contrato de paridad entre la extensión VS Code (`nanBuilders.*`) y el plugin externo. El plugin directory es una dependencia externa; este contrato documenta qué debe sincronizar.

## Commands

La extensión expone 3 commands que el plugin debe invocar o reflejar:

| Command | Descripción | Plugin equivalente |
|---------|-------------|-------------------|
| `nanBuilders.manage` | Abre el panel de gestión de modelos | Debe llamar al mismo comando o exponer UI equivalente |
| `nanBuilders.refreshModels` | Fuerza refresh del catálogo de modelos | Debe triggers el mismo refresh o llamar al comando |
| `nanBuilders.showUsage` | Muestra panel de uso de tokens/credits | Debe mostrar información equivalente o llamar al comando |

## Configuration Properties

La extensión define 7 properties en `contributes.configuration`. El plugin debe reconocer y respetar estos settings:

| Property | Tipo | Default | Descripción |
|----------|------|---------|-------------|
| `nanBuilders.apiBaseUrl` | string | `https://api.nan.dev` | URL base de la API de NaN Builders |
| `nanBuilders.modelCacheSeconds` | number | `300` | TTL del caché de modelos en segundos |
| `nanBuilders.showStatusBar` | boolean | `true` | Mostrar status bar con modelo activo |
| `nanBuilders.diagnostics.enabled` | boolean | `false` | Habilitar panel de diagnósticos |
| `nanBuilders.includeUnknownModels` | boolean | `false` | Incluir modelos no reconocidos en el catálogo |
| `nanBuilders.completionModel` | string | (empty) | Modelo por defecto para completions |
| `nanBuilders.defaultReasoningEffort` | string | `medium` | Reasoning effort por defecto (low/medium/high/xhigh/max) |

## Procedimiento de verificación de paridad

### 1. Verificar commands

```bash
# Listar commands registrados en la extensión
code --list-extensions --show-versions | grep nanBuilders

# Verificar que el plugin puede invocar cada command
# (desde el plugin, ejecutar:)
vscode.commands.executeCommand('nanBuilders.manage')
vscode.commands.executeCommand('nanBuilders.refreshModels')
vscode.commands.executeCommand('nanBuilders.showUsage')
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
- El plugin puede invocar los 3 commands sin error
- El plugin lee las 7 config properties con los valores esperados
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