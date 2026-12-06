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

test("resolveMcpServerDefinition passes the server through (P2 adds secrets and consent)", async () => {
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