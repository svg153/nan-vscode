import * as vscode from "vscode";
import { remoteEndpoint } from "./httpEndpointGuard";

/** Provider id declared under `contributes.mcpServerDefinitionProviders`. */
export const MCP_PROVIDER_ID = "nanBuilders.mcp";

/** GlobalState key holding the endpoints of HTTP servers the user consented to. */
export const TRUSTED_SERVERS_KEY = "nanBuilders.mcp.trustedHttpServers";

/** Upper bound for the persisted trust list; oldest entries fall off first. */
const MAX_TRUSTED_SERVERS = 50;

/** Structural subset of `vscode.SecretStorage` used for `${secret:<name>}` indirection. */
export interface McpSecretStore {
  get(key: string): Thenable<string | undefined>;
}

/** Structural subset of `vscode.Memento` used to persist remote-server consent. */
export interface McpTrustStore {
  get<T>(key: string): T | undefined;
  update<T>(key: string, value: T): Thenable<void>;
}

/** Reads the persisted consented remote endpoints (always fresh, never cached). */
const readTrustList = (trust?: McpTrustStore): string[] => {
  const raw = trust?.get<string[]>(TRUSTED_SERVERS_KEY);
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : [];
};

/** Lists the remote HTTP endpoints the user previously consented to (#380). */
export const listTrustedHttpServers = (trust?: McpTrustStore): string[] => readTrustList(trust);

/**
 * Per-endpoint revocation sequence (#400). Each real revocation stamps the
 * endpoint with a monotonically increasing value so an in-flight consent grant
 * can detect that a revoke happened while its prompt was open and must not
 * re-persist the endpoint. Bounded in practice by distinct revoked endpoints.
 */
const revocationSeq = new Map<string, number>();
let revocationCounter = 0;

/**
 * Revokes persisted trust for remote MCP endpoints (#380). When `endpoints` is
 * omitted, all persisted endpoints are revoked. Returns the revoked endpoints.
 * The provider reads trust fresh on every resolve, so a revoked endpoint
 * prompts for consent again on next use. The revocation sequence stamped here
 * lets an in-flight consent grant detect this revoke while its prompt is open
 * and skip re-persisting the endpoint (#400). This is best-effort, not
 * authoritative: a revoke landing in the sub-millisecond window between the
 * grant's sequence re-check and its trust-store write can be missed, leaving
 * the endpoint persisted. Worst-case impact is a re-prompt cycle — the user
 * revokes again and the next resolve prompts for consent again.
 */
export const revokeTrustedHttpServers = async (trust?: McpTrustStore, endpoints?: string[]): Promise<string[]> => {
  const current = readTrustList(trust);
  if (current.length === 0) {
    return [];
  }
  const targets = endpoints === undefined ? new Set(current) : new Set(endpoints);
  const revoked = current.filter((entry) => targets.has(entry));
  if (revoked.length === 0) {
    return [];
  }
  const remaining = current.filter((entry) => !targets.has(entry));
  // Stamp before the store write: an in-flight consent grant re-checks this
  // sequence, so a revoke stamped before the grant's re-check is detected even
  // while the storage write is still in flight (#400). Detection is
  // best-effort: a revoke stamped after the re-check can still be missed —
  // see the JSDoc above.
  for (const entry of revoked) {
    revocationCounter += 1;
    revocationSeq.set(entry, revocationCounter);
  }
  await trust?.update(TRUSTED_SERVERS_KEY, remaining);
  return revoked;
};

export interface McpProviderDeps {
  /** Resolves `${secret:<name>}` references in env/headers at resolve time. */
  secrets?: McpSecretStore;
  /** Persists consented remote HTTP server endpoints across sessions. */
  trust?: McpTrustStore;
  /** Asks the user before starting a remote (non-loopback) HTTP server. */
  confirmHttpServer?: (label: string, endpoint: string) => Promise<boolean>;
  /** Audit sink (diagnostics channel). Must never receive args/env/headers values. */
  audit?: (event: string, details?: Record<string, string | number | boolean>) => void;
}

/** A `${secret:<name>}` reference names a SecretStorage entry whose value is missing. */
export class McpSecretMissingError extends Error {
  constructor(public readonly secretName: string) {
    super(`MCP server references a missing secret ("${secretName}"); the server was not started.`);
    this.name = "McpSecretMissingError";
  }
}

/** The user declined (or no consent mechanism is available) for a remote HTTP server. */
export class McpConsentDeniedError extends Error {
  constructor() {
    super("The user declined to start the remote MCP server.");
    this.name = "McpConsentDeniedError";
  }
}

function secretReferencePattern(): RegExp {
  return /\$\{secret:([A-Za-z0-9._-]+)\}/g;
}

function secretReferenceNames(value: string): string[] {
  return [...value.matchAll(secretReferencePattern())].map((match) => match[1]);
}

export function countSecretReferences(record: Record<string, unknown> | undefined): number {
  if (!record) {
    return 0;
  }
  return Object.values(record).reduce<number>(
    (total, value) => total + (typeof value === "string" ? secretReferenceNames(value).length : 0),
    0,
  );
}

/**
 * Replaces every `${secret:<name>}` occurrence in a record's values with the
 * resolved SecretStorage value. Throws `McpSecretMissingError` when a referenced
 * secret does not exist, so the server is never started with an unresolved placeholder.
 * Non-string values (allowed by http headers) pass through untouched.
 */
export async function resolveSecretRecord<V extends string | number | null>(
  record: Record<string, V> | undefined,
  secrets: McpSecretStore,
): Promise<Record<string, V> | undefined> {
  if (!record || countSecretReferences(record) === 0) {
    return record;
  }
  const pending: Array<[key: string, value: string]> = [];
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === "string" && secretReferenceNames(value).length > 0) {
      pending.push([key, value]);
    }
  }
  const secretNames = [...new Set(pending.flatMap(([, value]) => secretReferenceNames(value)))];
  const resolvedEntries = await Promise.all(
    secretNames.map(async (name) => {
      const secret = await secrets.get(name);
      if (secret === undefined) {
        throw new McpSecretMissingError(name);
      }
      return [name, secret] as const;
    }),
  );
  const values = new Map(resolvedEntries);
  const pendingKeys = new Set(pending.map(([key]) => key));
  const resolved: Record<string, V> = {};
  for (const [key, value] of Object.entries(record)) {
    if (pendingKeys.has(key)) {
      resolved[key] = (value as string).replace(
        secretReferencePattern(),
        (_match, name: string) => values.get(name) ?? "",
      ) as V;
    } else {
      resolved[key] = value;
    }
  }
  return resolved;
}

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
 *
 * P2 hardening (#346), all optional and backwards compatible:
 * - `${secret:<name>}` references in stdio `env` / http `headers` are resolved
 *   from SecretStorage at resolve time; a missing secret aborts the resolve.
 * - Remote (non-loopback) HTTP servers require explicit consent; granted
 *   endpoints are persisted (bounded) so the user is not asked repeatedly.
 * - An optional audit sink receives lifecycle events. It must never receive
 *   args, env or header values — only labels, endpoints, counts and names.
 */
export function createMcpServerDefinitionProvider(
  deps: McpProviderDeps = {},
): vscode.McpServerDefinitionProvider & vscode.Disposable {
  const emitter = new vscode.EventEmitter<void>();
  const configListener = vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration("nanBuilders.mcp")) {
      emitter.fire();
    }
  });

  // Trust is read fresh from the store on every resolve (no cache) so the
  // revoke command (#380) takes effect immediately: a revoked endpoint prompts
  // again on the next resolve.
  const loadTrusted = (): Set<string> => new Set(readTrustList(deps.trust));

  const persistTrust = async (endpoint: string): Promise<void> => {
    const trusted = loadTrusted();
    trusted.add(endpoint);
    const list = [...trusted].slice(-MAX_TRUSTED_SERVERS);
    await deps.trust?.update(TRUSTED_SERVERS_KEY, list);
  };

  const resolveRecordWithSecrets = async <V extends string | number | null>(
    label: string,
    record: Record<string, V> | undefined,
  ): Promise<Record<string, V> | undefined> => {
    if (!deps.secrets) {
      // Back-compat path: `${secret:<name>}` placeholders pass through unresolved
      // when no SecretStorage store is wired. Make that discoverable via the audit
      // sink (names and values are never included) so users can see why a reference
      // did not resolve (#377).
      const references = countSecretReferences(record);
      if (references > 0) {
        deps.audit?.("mcp.resolve.secretStoreMissing", { server: label, references });
      }
      return record;
    }
    if (countSecretReferences(record) === 0) {
      return record;
    }
    try {
      return await resolveSecretRecord(record, deps.secrets);
    } catch (error) {
      if (error instanceof McpSecretMissingError) {
        deps.audit?.("mcp.resolve.secretMissing", { server: label, secret: error.secretName });
      }
      throw error;
    }
  };

  const runRemoteHttpConsent = async (label: string, endpoint: string): Promise<void> => {
    if (loadTrusted().has(endpoint)) {
      return;
    }
    const revocationBefore = revocationSeq.get(endpoint);
    deps.audit?.("mcp.consent.prompt", { server: label, endpoint });
    // Fail closed: without a consent mechanism a remote server is never started.
    const approved = deps.confirmHttpServer ? await deps.confirmHttpServer(label, endpoint) : false;
    if (!approved) {
      deps.audit?.("mcp.consent.denied", { server: label, endpoint });
      throw new McpConsentDeniedError();
    }
    if (revocationSeq.get(endpoint) !== revocationBefore) {
      // A revoke landed while the prompt was open (#400): revocation wins.
      // The grant still lets this resolve proceed, but the endpoint is not
      // re-persisted, so the next resolve prompts again.
      deps.audit?.("mcp.consent.revokedDuringPrompt", { server: label, endpoint });
      return;
    }
    await persistTrust(endpoint);
    deps.audit?.("mcp.consent.granted", { server: label, endpoint });
  };

  const pendingConsents = new Map<string, Promise<void>>();

  // In-flight dedup per endpoint, parity with HttpEndpointGuard.confirmOnce (#377):
  // two concurrent resolves of the same untrusted endpoint share one modal prompt.
  const confirmRemoteHttpServer = (label: string, endpoint: string): Promise<void> => {
    const pending = pendingConsents.get(endpoint);
    if (pending) {
      return pending;
    }
    const confirmation = runRemoteHttpConsent(label, endpoint);
    pendingConsents.set(endpoint, confirmation);
    void confirmation.catch(() => undefined).finally(() => pendingConsents.delete(endpoint));
    return confirmation;
  };

  return {
    onDidChangeMcpServerDefinitions: emitter.event,
    provideMcpServerDefinitions: async (): Promise<vscode.McpServerDefinition[]> => {
      const settings = vscode.workspace.getConfiguration("nanBuilders.mcp");
      if (settings.get<boolean>("enabled", false) !== true) {
        return [];
      }
      const allowlist = parseToolAllowlist(settings.get<unknown>("toolAllowlist", []));
      const configs = parseMcpServerConfigs(settings.get<unknown[]>("servers", []));
      const definitions = buildMcpServerDefinitions(configs, allowlist);
      deps.audit?.("mcp.provided", {
        count: definitions.length,
        servers: configs.filter((config) => isMcpServerAllowed(config, allowlist)).map((config) => config.id).join(","),
      });
      return definitions;
    },
    resolveMcpServerDefinition: async (server: vscode.McpServerDefinition): Promise<vscode.McpServerDefinition> => {
      if (server instanceof vscode.McpHttpServerDefinition) {
        // remoteEndpoint covers http and https: a remote MCP server executes
        // tools wherever it is hosted, so consent is not limited to plaintext.
        const endpoint = remoteEndpoint(server.uri.toString());
        if (endpoint) {
          await confirmRemoteHttpServer(server.label, endpoint);
        }
        const rawHeaders = { ...server.headers };
        const headers = await resolveRecordWithSecrets(server.label, rawHeaders);
        deps.audit?.("mcp.resolve.http", { server: server.label });
        if (headers !== rawHeaders) {
          return new vscode.McpHttpServerDefinition(server.label, server.uri, headers, server.version);
        }
        return server;
      }
      if (server instanceof vscode.McpStdioServerDefinition) {
        const rawEnv = { ...server.env };
        const env = await resolveRecordWithSecrets(server.label, rawEnv);
        deps.audit?.("mcp.resolve.stdio", { server: server.label });
        if (env !== rawEnv) {
          return new vscode.McpStdioServerDefinition(server.label, server.command, server.args, env, server.version);
        }
        return server;
      }
      return server;
    },
    dispose: () => {
      configListener.dispose();
      emitter.dispose();
    },
  };
}