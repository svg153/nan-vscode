import * as vscode from "vscode";

/** Provider id declared under `contributes.mcpServerDefinitionProviders`. */
export const MCP_PROVIDER_ID = "nanBuilders.mcp";

/** One `nanBuilders.mcp.servers` entry after validation. */
export interface McpServerConfig {
  id: string;
  label: string;
  type: "stdio" | "http";
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  version?: string;
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

/** Returns the list only when every entry is a string; otherwise undefined. */
function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  if (!value.every((item): item is string => typeof item === "string")) {
    return undefined;
  }
  return value;
}

/** Returns the record only when every value is a string; otherwise undefined. */
function stringRecord(value: unknown): Record<string, string> | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return undefined;
  }
  const record: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry !== "string") {
      return undefined;
    }
    record[key] = entry;
  }
  return record;
}

/**
 * Parses the raw `nanBuilders.mcp.servers` setting into validated configs.
 * Invalid entries are dropped so one malformed object cannot break discovery.
 */
export function parseMcpServerConfigs(raw: unknown): McpServerConfig[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const configs: McpServerConfig[] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const record = entry as Record<string, unknown>;
    const id = optionalString(record.id);
    const label = optionalString(record.label);
    if (id === undefined || label === undefined) {
      continue;
    }
    const version = optionalString(record.version);
    if (record.type === "stdio") {
      const command = optionalString(record.command);
      if (command === undefined) {
        continue;
      }
      configs.push({
        id,
        label,
        type: "stdio",
        command,
        args: stringList(record.args),
        env: stringRecord(record.env),
        version,
      });
    } else if (record.type === "http") {
      const url = optionalString(record.url);
      if (url === undefined) {
        continue;
      }
      configs.push({
        id,
        label,
        type: "http",
        url,
        headers: stringRecord(record.headers),
        version,
      });
    }
  }
  return configs;
}

/**
 * Normalizes the raw `nanBuilders.mcp.toolAllowlist` setting. A malformed
 * (non-array or non-string) value must deny everything: without this guard a
 * string value would match by substring via `String.prototype.includes`.
 */
export function parseToolAllowlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  return raw.filter((entry): entry is string => typeof entry === "string");
}

/** Deny-by-default: a server is provided only when its id is explicitly allowlisted. */
export function isMcpServerAllowed(config: McpServerConfig, toolAllowlist: readonly string[]): boolean {
  return toolAllowlist.includes(config.id);
}

/** Converts allowlisted configs into VS Code MCP server definitions. */
export function buildMcpServerDefinitions(
  configs: readonly McpServerConfig[],
  toolAllowlist: readonly string[],
): vscode.McpServerDefinition[] {
  const definitions: vscode.McpServerDefinition[] = [];
  for (const config of configs) {
    if (!isMcpServerAllowed(config, toolAllowlist)) {
      continue;
    }
    if (config.type === "stdio") {
      definitions.push(
        new vscode.McpStdioServerDefinition(
          config.label,
          config.command ?? "",
          config.args ?? [],
          config.env ?? {},
          config.version,
        ),
      );
    } else {
      const uri = vscode.Uri.parse(config.url ?? "");
      if (uri.scheme !== "http" && uri.scheme !== "https") {
        continue;
      }
      definitions.push(new vscode.McpHttpServerDefinition(config.label, uri, config.headers ?? {}, config.version));
    }
  }
  return definitions;
}

/**
 * Creates the MCP server definition provider.
 *
 * Deny-by-default (#345): nothing is provided unless `nanBuilders.mcp.enabled`
 * is true and the server id appears in `nanBuilders.mcp.toolAllowlist`.
 * Secret indirection, consent prompts and remote trust are P2 scope (#346):
 * `resolveMcpServerDefinition` is currently a pass-through.
 */
export function createMcpServerDefinitionProvider(): vscode.McpServerDefinitionProvider & vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("nanBuilders.mcp")) {
      emitter.fire();
    }
  });
  return {
    onDidChangeMcpServerDefinitions: emitter.event,
    provideMcpServerDefinitions: async (): Promise<vscode.McpServerDefinition[]> => {
      const settings = vscode.workspace.getConfiguration("nanBuilders.mcp");
      if (settings.get<boolean>("enabled", false) !== true) {
        return [];
      }
      const allowlist = parseToolAllowlist(settings.get<unknown>("toolAllowlist", []));
      const configs = parseMcpServerConfigs(settings.get<unknown[]>("servers", []));
      return buildMcpServerDefinitions(configs, allowlist);
    },
    resolveMcpServerDefinition: async (server: vscode.McpServerDefinition): Promise<vscode.McpServerDefinition> => server,
    dispose: () => {
      configListener.dispose();
      emitter.dispose();
    },
  };
}