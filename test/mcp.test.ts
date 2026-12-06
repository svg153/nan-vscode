import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

type ModuleLoader = {
  _load: (request: string, parent: NodeJS.Module | null, isMain: boolean) => unknown;
};

type ConfigurationChangeEvent = { affectsConfiguration: (section: string) => boolean };

const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as ModuleLoader;
const originalLoad = moduleLoader._load;

const settings = new Map<string, unknown>();
const configListeners: Array<(event: ConfigurationChangeEvent) => void> = [];

class FakeEventEmitter<T> {
  private listeners: Array<(value: T) => void> = [];

  readonly event = (listener: (value: T) => void): { dispose: () => void } => {
    this.listeners.push(listener);
    return {
      dispose: () => {
        this.listeners = this.listeners.filter((entry) => entry !== listener);
      },
    };
  };

  fire(value: T): void {
    for (const listener of this.listeners) {
      listener(value);
    }
  }

  dispose(): void {
    this.listeners = [];
  }
}

class FakeMcpStdioServerDefinition {
  constructor(
    readonly label: string,
    readonly command: string,
    readonly args: string[] = [],
    readonly env: Record<string, string> = {},
    readonly version?: string,
  ) {}
}

class FakeMcpHttpServerDefinition {
  constructor(
    readonly label: string,
    readonly uri: { scheme: string; toString: () => string },
    readonly headers: Record<string, string> = {},
    readonly version?: string,
  ) {}
}

const vscodeStub = {
  EventEmitter: FakeEventEmitter,
  McpHttpServerDefinition: FakeMcpHttpServerDefinition,
  McpStdioServerDefinition: FakeMcpStdioServerDefinition,
  Uri: {
    parse: (value: string) => {
      const scheme = value.startsWith("https://") ? "https" : value.startsWith("http://") ? "http" : "other";
      return { scheme, toString: () => value };
    },
  },
  workspace: {
    getConfiguration: (section: string) => ({
      get: (key: string, defaultValue: unknown) => settings.get(`${section}.${key}`) ?? defaultValue,
    }),
    onDidChangeConfiguration: (listener: (event: ConfigurationChangeEvent) => void) => {
      configListeners.push(listener);
      return {
        dispose: () => {
          const index = configListeners.indexOf(listener);
          if (index >= 0) {
            configListeners.splice(index, 1);
          }
        },
      };
    },
  },
};

moduleLoader._load = (request, parent, isMain) =>
  request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);

let mcp: typeof import("../src/mcp");
try {
  mcp = moduleRequire("../src/mcp") as typeof import("../src/mcp");
} finally {
  moduleLoader._load = originalLoad;
}

function fireConfigurationChange(affectedPrefix: string | null): void {
  const event: ConfigurationChangeEvent = {
    affectsConfiguration: (section: string) => affectedPrefix !== null && affectedPrefix.startsWith(section),
  };
  for (const listener of configListeners) {
    listener(event);
  }
}

function resetSettings(): void {
  settings.clear();
  configListeners.length = 0;
}

const stdioServer = { id: "local-fs", label: "Local FS", type: "stdio", command: "npx", args: ["server-fs"] };
const httpServer = { id: "remote-api", label: "Remote API", type: "http", url: "https://example.com/mcp" };

test("parseMcpServerConfigs keeps valid stdio and http entries", () => {
  const configs = mcp.parseMcpServerConfigs([stdioServer, httpServer]);
  assert.equal(configs.length, 2);
  assert.deepEqual(configs[0], {
    id: "local-fs",
    label: "Local FS",
    type: "stdio",
    command: "npx",
    args: ["server-fs"],
    env: undefined,
    version: undefined,
  });
  assert.equal(configs[1].type, "http");
  assert.equal(configs[1].url, "https://example.com/mcp");
});

test("parseMcpServerConfigs drops malformed entries", () => {
  const configs = mcp.parseMcpServerConfigs([
    null,
    "not-an-object",
    { label: "no id", type: "stdio", command: "cmd" },
    { id: "no-label", type: "stdio", command: "cmd" },
    { id: "unknown", label: "Unknown", type: "carrier-pigeon" },
    { id: "no-command", label: "No command", type: "stdio" },
    { id: "no-url", label: "No url", type: "http" },
    stdioServer,
  ]);
  assert.deepEqual(
    configs.map((config) => config.id),
    ["local-fs"],
  );
});

test("parseMcpServerConfigs rejects non-string args and env values", () => {
  const configs = mcp.parseMcpServerConfigs([
    { id: "mixed", label: "Mixed", type: "stdio", command: "cmd", args: ["ok", 7], env: { GOOD: "yes", BAD: 3 } },
  ]);
  assert.equal(configs.length, 1);
  assert.equal(configs[0].args, undefined);
  assert.equal(configs[0].env, undefined);
});

test("parseMcpServerConfigs returns an empty list for non-array settings", () => {
  assert.deepEqual(mcp.parseMcpServerConfigs(undefined), []);
  assert.deepEqual(mcp.parseMcpServerConfigs("nope"), []);
});

test("allowlist is deny-by-default", () => {
  const configs = mcp.parseMcpServerConfigs([stdioServer]);
  assert.equal(mcp.isMcpServerAllowed(configs[0], []), false);
  assert.equal(mcp.isMcpServerAllowed(configs[0], ["other"]), false);
  assert.equal(mcp.isMcpServerAllowed(configs[0], ["local-fs"]), true);
  assert.deepEqual(mcp.buildMcpServerDefinitions(configs, []), []);
});

test("buildMcpServerDefinitions converts allowlisted entries only", () => {
  const configs = mcp.parseMcpServerConfigs([stdioServer, httpServer]);
  const definitions = mcp.buildMcpServerDefinitions(configs, ["remote-api"]);
  assert.equal(definitions.length, 1);
  assert.ok(definitions[0] instanceof FakeMcpHttpServerDefinition);
  const http = definitions[0] as FakeMcpHttpServerDefinition;
  assert.equal(http.label, "Remote API");
  assert.equal(http.uri.scheme, "https");
  assert.equal(http.uri.toString(), "https://example.com/mcp");
});

test("buildMcpServerDefinitions carries stdio command, args, env and version", () => {
  const configs = mcp.parseMcpServerConfigs([
    { id: "full", label: "Full", type: "stdio", command: "node", args: ["a.js"], env: { MODE: "test" }, version: "1.2.3" },
  ]);
  const [definition] = mcp.buildMcpServerDefinitions(configs, ["full"]);
  assert.ok(definition instanceof FakeMcpStdioServerDefinition);
  const stdio = definition as FakeMcpStdioServerDefinition;
  assert.equal(stdio.command, "node");
  assert.deepEqual(stdio.args, ["a.js"]);
  assert.deepEqual(stdio.env, { MODE: "test" });
  assert.equal(stdio.version, "1.2.3");
});

test("buildMcpServerDefinitions drops http servers with non-http URLs", () => {
  const configs = mcp.parseMcpServerConfigs([{ id: "file", label: "File", type: "http", url: "file:///tmp/mcp" }]);
  assert.deepEqual(mcp.buildMcpServerDefinitions(configs, ["file"]), []);
});

test("provider provides nothing while disabled", async () => {
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", false);
  settings.set("nanBuilders.mcp.servers", [stdioServer]);
  settings.set("nanBuilders.mcp.toolAllowlist", ["local-fs"]);
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    assert.deepEqual(await provider.provideMcpServerDefinitions(undefined as never), []);
  } finally {
    provider.dispose();
  }
});

test("provider provides nothing when the allowlist is empty", async () => {
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", true);
  settings.set("nanBuilders.mcp.servers", [stdioServer, httpServer]);
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    assert.deepEqual(await provider.provideMcpServerDefinitions(undefined as never), []);
  } finally {
    provider.dispose();
  }
});

test("parseToolAllowlist denies malformed allowlists instead of substring-matching", async () => {
  assert.deepEqual(mcp.parseToolAllowlist(undefined), []);
  assert.deepEqual(mcp.parseToolAllowlist("local-fs-extra"), []);
  assert.deepEqual(mcp.parseToolAllowlist(["local-fs", 7, null]), ["local-fs"]);
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", true);
  settings.set("nanBuilders.mcp.servers", [stdioServer]);
  settings.set("nanBuilders.mcp.toolAllowlist", "local-fs-extra");
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    const definitions = await provider.provideMcpServerDefinitions(undefined as never);
    assert.deepEqual(definitions ?? [], []);
  } finally {
    provider.dispose();
  }
});

test("provider provides allowlisted servers when enabled", async () => {
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", true);
  settings.set("nanBuilders.mcp.servers", [stdioServer, httpServer]);
  settings.set("nanBuilders.mcp.toolAllowlist", ["local-fs"]);
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    const definitions = (await provider.provideMcpServerDefinitions(undefined as never)) ?? [];
    assert.equal(definitions.length, 1);
    assert.ok(definitions[0] instanceof FakeMcpStdioServerDefinition);
    assert.equal((definitions[0] as FakeMcpStdioServerDefinition).label, "Local FS");
  } finally {
    provider.dispose();
  }
});

test("provider signals definition changes for nanBuilders.mcp settings only", async () => {
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", true);
  const provider = mcp.createMcpServerDefinitionProvider();
  let changes = 0;
  const registration = provider.onDidChangeMcpServerDefinitions?.(() => {
    changes += 1;
  });
  try {
    fireConfigurationChange("nanBuilders.maxParallelRequests");
    assert.equal(changes, 0);
    fireConfigurationChange("nanBuilders.mcp.toolAllowlist");
    assert.equal(changes, 1);
    provider.dispose();
    fireConfigurationChange("nanBuilders.mcp.enabled");
    assert.equal(changes, 1);
  } finally {
    registration?.dispose();
  }
});

test("resolveMcpServerDefinition passes stdio servers through when no deps are provided", async () => {
  resetSettings();
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    const server = new FakeMcpStdioServerDefinition("Local FS", "npx");
    const resolved = await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    );
    assert.equal(resolved, server);
  } finally {
    provider.dispose();
  }
});

class FakeSecretStore {
  private readonly values: Map<string, string>;

  constructor(values: Iterable<[string, string]> = []) {
    this.values = new Map(values);
  }

  set(name: string, value: string): void {
    this.values.set(name, value);
  }

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }
}

class FakeTrustStore {
  readonly data = new Map<string, unknown>();

  get<T>(key: string): T | undefined {
    return this.data.get(key) as T | undefined;
  }

  async update(key: string, value: unknown): Promise<void> {
    this.data.set(key, value);
  }
}

type AuditEntry = [string, Record<string, string | number | boolean> | undefined];

function createAuditSink(): { entries: AuditEntry[]; audit: (event: string, details?: AuditEntry[1]) => void; blob: () => string } {
  const entries: AuditEntry[] = [];
  return {
    entries,
    audit: (event, details) => entries.push([event, details]),
    blob: () => JSON.stringify(entries),
  };
}

const REFERENCE = "${secret:";

function httpServerDefinition(uri: string, headers: Record<string, string> = {}): FakeMcpHttpServerDefinition {
  return new FakeMcpHttpServerDefinition("Remote API", { scheme: "https", toString: () => uri }, headers);
}

test("resolveSecretRecord replaces embedded secret references and leaves others untouched", async () => {
  const secrets = new FakeSecretStore([["apiToken", "resolved-token"]]);
  const plain = { PLAIN: "keep" };
  assert.equal(await mcp.resolveSecretRecord(plain, secrets), plain);
  const resolved = await mcp.resolveSecretRecord(
    { Authorization: `Bearer ${REFERENCE}apiToken}` },
    secrets,
  );
  assert.equal(resolved?.Authorization, "Bearer resolved-token");
  assert.equal(mcp.countSecretReferences({ Authorization: `Bearer ${REFERENCE}apiToken}` }), 1);
  assert.equal(mcp.countSecretReferences({}), 0);
});

test("provider resolves ${secret:<name>} references in stdio env at resolve time", async () => {
  resetSettings();
  const audit = createAuditSink();
  const secrets = new FakeSecretStore([["mcpToken", "resolved-secret-value"]]);
  const provider = mcp.createMcpServerDefinitionProvider({ secrets, audit: audit.audit });
  try {
    const server = new FakeMcpStdioServerDefinition(
      "Local FS",
      "npx",
      ["server-fs"],
      { TOKEN: `${REFERENCE}mcpToken}`, PLAIN: "keep" },
    );
    const resolved = (await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    )) as FakeMcpStdioServerDefinition;
    assert.notEqual(resolved, server);
    assert.equal(resolved.env.TOKEN, "resolved-secret-value");
    assert.equal(resolved.env.PLAIN, "keep");
    assert.equal(resolved.command, "npx");
    // The configured placeholder is never mutated on the original definition.
    assert.equal(server.env.TOKEN, `${REFERENCE}mcpToken}`);
    // Audit records the lifecycle event but no secret values, args or env values.
    assert.ok(audit.entries.some(([event]) => event === "mcp.resolve.stdio"));
    assert.ok(!audit.blob().includes("resolved-secret-value"));
    assert.ok(!audit.blob().includes(REFERENCE));
    assert.ok(!audit.blob().includes("server-fs"));
  } finally {
    provider.dispose();
  }
});

test("provider rejects resolve when a referenced secret is missing and audits only its name", async () => {
  resetSettings();
  const audit = createAuditSink();
  const provider = mcp.createMcpServerDefinitionProvider({ secrets: new FakeSecretStore(), audit: audit.audit });
  try {
    const server = new FakeMcpStdioServerDefinition("Local FS", "npx", [], { TOKEN: `${REFERENCE}missingToken}` });
    await assert.rejects(
      Promise.resolve(provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never)),
      (error: unknown) => error instanceof mcp.McpSecretMissingError && error.secretName === "missingToken",
    );
    assert.ok(audit.blob().includes("missingToken"));
    assert.ok(!audit.blob().includes(REFERENCE));
  } finally {
    provider.dispose();
  }
});

test("provider resolves http header secret references and audits without header values", async () => {
  resetSettings();
  const audit = createAuditSink();
  const secrets = new FakeSecretStore([["apiToken", "header-secret-value"]]);
  const trust = new FakeTrustStore();
  const provider = mcp.createMcpServerDefinitionProvider({
    secrets,
    trust,
    confirmHttpServer: async () => true,
    audit: audit.audit,
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp", { Authorization: `Bearer ${REFERENCE}apiToken}` });
    const resolved = (await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    )) as FakeMcpHttpServerDefinition;
    assert.equal(resolved.headers.Authorization, "Bearer header-secret-value");
    assert.ok(audit.entries.some(([event]) => event === "mcp.resolve.http"));
    assert.ok(!audit.blob().includes("header-secret-value"));
    assert.ok(!audit.blob().includes("Bearer"));
  } finally {
    provider.dispose();
  }
});

test("remote http servers require consent once and persist the trusted endpoint", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  let prompts = 0;
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    confirmHttpServer: async (label, endpoint) => {
      prompts += 1;
      assert.equal(label, "Remote API");
      assert.equal(endpoint, "https://example.com/mcp");
      return true;
    },
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    const first = await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    );
    assert.equal(first, server);
    assert.equal(prompts, 1);
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), ["https://example.com/mcp"]);
    await provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never);
    assert.equal(prompts, 1);
  } finally {
    provider.dispose();
  }
});

test("revoked trust prompts again on the next resolve", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  let prompts = 0;
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    confirmHttpServer: async () => {
      prompts += 1;
      return true;
    },
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    await provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never);
    assert.equal(prompts, 1);
    const revoked = await mcp.revokeTrustedHttpServers(trust);
    assert.deepEqual(revoked, ["https://example.com/mcp"]);
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), []);
    await provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never);
    assert.equal(prompts, 2);
  } finally {
    provider.dispose();
  }
});

test("revoke during an in-flight consent prompt prevents re-persisting the endpoint", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  const audit = createAuditSink();
  let grant: (() => void) | undefined;
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    audit: audit.audit,
    confirmHttpServer: () =>
      new Promise<boolean>((resolve) => {
        grant = () => resolve(true);
      }),
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    const resolving = provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    );
    // Prompt is in flight; a concurrent path persists the endpoint meanwhile.
    await new Promise((resolve) => setTimeout(resolve, 5));
    trust.data.set(mcp.TRUSTED_SERVERS_KEY, ["https://example.com/mcp"]);
    const revoked = await mcp.revokeTrustedHttpServers(trust);
    assert.deepEqual(revoked, ["https://example.com/mcp"]);
    grant?.();
    const resolved = await resolving;
    // The grant still resolves this request...
    assert.equal(resolved, server);
    // ...but the revoked endpoint is not re-persisted (#400).
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), []);
    assert.ok(audit.entries.some(([event]) => event === "mcp.consent.revokedDuringPrompt"));
  } finally {
    provider.dispose();
  }
});

test("revoke stamping before the store write is detected even when the write is slow", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  // Store whose update commits only after a macrotask, so the revoke's write
  // is still in flight when the consent grant resumes (#400 interleaving).
  const slowTrust = {
    get: <T>(key: string): T | undefined => trust.get<T>(key),
    update: (key: string, value: unknown): Promise<void> =>
      new Promise((resolve) => {
        setTimeout(() => {
          trust.data.set(key, value);
          resolve();
        }, 20);
      }),
  };
  let grant: (() => void) | undefined;
  const provider = mcp.createMcpServerDefinitionProvider({
    trust: slowTrust,
    confirmHttpServer: () =>
      new Promise<boolean>((resolve) => {
        grant = () => resolve(true);
      }),
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    const resolving = provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    );
    await new Promise((resolve) => setTimeout(resolve, 5));
    trust.data.set(mcp.TRUSTED_SERVERS_KEY, ["https://example.com/mcp"]);
    // Revoke begins while its store write is still pending.
    const revokePromise = mcp.revokeTrustedHttpServers(slowTrust);
    // Grant lands before the revoke's write commits.
    grant?.();
    const resolved = await resolving;
    assert.equal(resolved, server);
    await revokePromise;
    // The endpoint was not re-persisted: the revoke's write stands.
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), []);
  } finally {
    provider.dispose();
  }
});

test("revokeTrustedHttpServers removes only the selected endpoints", async () => {
  const trust = new FakeTrustStore();
  trust.data.set(mcp.TRUSTED_SERVERS_KEY, ["https://a.example/mcp", "https://b.example/mcp"]);
  const revoked = await mcp.revokeTrustedHttpServers(trust, ["https://a.example/mcp"]);
  assert.deepEqual(revoked, ["https://a.example/mcp"]);
  assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), ["https://b.example/mcp"]);
  assert.deepEqual(mcp.listTrustedHttpServers(trust), ["https://b.example/mcp"]);
});

test("revokeTrustedHttpServers reports nothing when no endpoints are trusted", async () => {
  const trust = new FakeTrustStore();
  assert.deepEqual(mcp.listTrustedHttpServers(trust), []);
  assert.deepEqual(await mcp.revokeTrustedHttpServers(trust), []);
  assert.deepEqual(await mcp.revokeTrustedHttpServers(undefined), []);
});

test("concurrent resolves for the same untrusted endpoint share a single consent prompt", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  let prompts = 0;
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    confirmHttpServer: async () => {
      prompts += 1;
      // Hold the prompt open so the second resolve arrives while it is in flight.
      await new Promise((resolve) => setTimeout(resolve, 20));
      return true;
    },
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    const results = await Promise.all([
      provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never),
      provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never),
    ]);
    assert.equal(prompts, 1);
    assert.equal(results[0], results[1]);
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), ["https://example.com/mcp"]);
  } finally {
    provider.dispose();
  }
});

test("unresolved secret placeholders are audited when no secret store is wired", async () => {
  resetSettings();
  const audit = createAuditSink();
  const provider = mcp.createMcpServerDefinitionProvider({
    confirmHttpServer: async () => true,
    audit: audit.audit,
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp", { Authorization: `Bearer ${REFERENCE}apiToken}` });
    const resolved = (await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    )) as FakeMcpHttpServerDefinition;
    // Back-compat: the placeholder passes through unresolved...
    assert.equal(resolved.headers.Authorization, `Bearer ${REFERENCE}apiToken}`);
    // ...but the audit sink reports it as a diagnostic (count only, no values).
    assert.ok(audit.entries.some(([event, details]) => event === "mcp.resolve.secretStoreMissing" && details?.references === 1));
    assert.ok(!audit.blob().includes(REFERENCE));
    assert.ok(!audit.blob().includes("apiToken"));
  } finally {
    provider.dispose();
  }
});

test("secretStoreMissing audit is deduped to one event per server label (#401)", async () => {
  resetSettings();
  const audit = createAuditSink();
  const provider = mcp.createMcpServerDefinitionProvider({
    confirmHttpServer: async () => true,
    audit: audit.audit,
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp", { Authorization: `Bearer ${REFERENCE}apiToken}` });
    const resolve = () =>
      provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never);
    // Repeated resolves of the same server with the store unwired...
    await resolve();
    await resolve();
    await resolve();
    const repeats = audit.entries.filter(([event]) => event === "mcp.resolve.secretStoreMissing");
    assert.equal(repeats.length, 1);
    // ...while a distinct label still reports its own single event.
    const other = new FakeMcpHttpServerDefinition(
      "Other API",
      { scheme: "https", toString: () => "https://example.com/other" },
      { Authorization: `Bearer ${REFERENCE}apiToken}` },
    );
    await provider.resolveMcpServerDefinition?.(other as unknown as import("vscode").McpServerDefinition, undefined as never);
    const total = audit.entries.filter(([event]) => event === "mcp.resolve.secretStoreMissing");
    assert.equal(total.length, 2);
  } finally {
    provider.dispose();
  }
});

test("denied consent rejects the resolve and is never persisted", async () => {
  resetSettings();
  const trust = new FakeTrustStore();
  const audit = createAuditSink();
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    confirmHttpServer: async () => false,
    audit: audit.audit,
  });
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    await assert.rejects(
      Promise.resolve(provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never)),
      (error: unknown) => error instanceof mcp.McpConsentDeniedError,
    );
    assert.equal(trust.data.size, 0);
    assert.ok(audit.entries.some(([event]) => event === "mcp.consent.denied"));
  } finally {
    provider.dispose();
  }
});

test("remote http resolve fails closed without a consent mechanism", async () => {
  resetSettings();
  const provider = mcp.createMcpServerDefinitionProvider();
  try {
    const server = httpServerDefinition("https://example.com/mcp");
    await assert.rejects(
      Promise.resolve(provider.resolveMcpServerDefinition?.(server as unknown as import("vscode").McpServerDefinition, undefined as never)),
      (error: unknown) => error instanceof mcp.McpConsentDeniedError,
    );
  } finally {
    provider.dispose();
  }
});

test("loopback http servers resolve without prompting", async () => {
  resetSettings();
  let prompts = 0;
  const provider = mcp.createMcpServerDefinitionProvider({
    confirmHttpServer: async () => {
      prompts += 1;
      return false;
    },
  });
  try {
    const server = new FakeMcpHttpServerDefinition("Local API", {
      scheme: "http",
      toString: () => "http://127.0.0.1:3000/mcp",
    });
    const resolved = await provider.resolveMcpServerDefinition?.(
      server as unknown as import("vscode").McpServerDefinition,
      undefined as never,
    );
    assert.equal(resolved, server);
    assert.equal(prompts, 0);
  } finally {
    provider.dispose();
  }
});

test("provide audits allowlisted server ids without exposing server details", async () => {
  resetSettings();
  settings.set("nanBuilders.mcp.enabled", true);
  settings.set("nanBuilders.mcp.servers", [stdioServer, httpServer]);
  settings.set("nanBuilders.mcp.toolAllowlist", ["local-fs"]);
  const audit = createAuditSink();
  const provider = mcp.createMcpServerDefinitionProvider({ audit: audit.audit });
  try {
    await provider.provideMcpServerDefinitions(undefined as never);
    assert.ok(audit.entries.some(([event, details]) => event === "mcp.provided" && details?.servers === "local-fs" && details.count === 1));
    assert.ok(!audit.blob().includes("server-fs"));
    assert.ok(!audit.blob().includes("example.com"));
  } finally {
    provider.dispose();
  }
});