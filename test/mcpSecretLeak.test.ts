// Regression suite for #399: planted secret-shaped values in MCP server
// definitions and URLs must never reach audit payloads, the diagnostic sink
// or globalState across the resolve/consent/revoke paths. The audit sink is
// wired to the production `diagnostic()` (as extension.ts does), so this
// asserts the real emitted log lines, not a simulation.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { configureDiagnosticFile, diagnostic } from "../src/diagnostics";

type ModuleLoader = {
  _load: (request: string, parent: NodeJS.Module | null, isMain: boolean) => unknown;
};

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
  workspace: {
    getConfiguration: () => ({ get: (_key: string, defaultValue: unknown) => defaultValue }),
    onDidChangeConfiguration: () => ({ dispose: () => undefined }),
  },
};

const moduleRequire = createRequire(__filename);
const moduleLoader = moduleRequire("node:module") as ModuleLoader;
const originalLoad = moduleLoader._load;

let mcp: typeof import("../src/mcp");
try {
  moduleLoader._load = (request, parent, isMain) =>
    request === "vscode" ? vscodeStub : originalLoad.call(moduleLoader, request, parent, isMain);
  mcp = moduleRequire("../src/mcp") as typeof import("../src/mcp");
} finally {
  moduleLoader._load = originalLoad;
}

class FakeSecretStore implements McpSecretStore {
  private readonly values = new Map<string, string>();

  constructor(entries: Array<[string, string]> = []) {
    for (const [name, value] of entries) {
      this.values.set(name, value);
    }
  }

  async get(key: string): Promise<string | undefined> {
    return this.values.get(key);
  }
}

class FakeTrustStore implements McpTrustStore {
  readonly data = new Map<string, unknown>();

  get<T>(key: string): T | undefined {
    return this.data.get(key) as T | undefined;
  }

  async update(key: string, value: unknown): Promise<void> {
    this.data.set(key, value);
  }
}

const REFERENCE = "${secret:";

// Raw pre-redaction capture of every audit call: the diagnostic sink redacts
// secret-shaped strings, so emitted-line assertions alone cannot fail when a
// regression passes raw values into audit details. These assertions enforce
// the audit contract independently of the redactor.
const rawAudit: string[] = [];

type McpSecretStore = import("../src/mcp").McpSecretStore;
type McpTrustStore = import("../src/mcp").McpTrustStore;

const auditToSink = (event: string, details?: Record<string, string | number | boolean>): void => {
  rawAudit.push(JSON.stringify({ event, details }));
  diagnostic(event, details);
};
const API_KEY = "sk-ant-api03-REGRESSIONPROBE0001";
const GH_TOKEN = "ghp_REGRESSIONPROBE000000000002";
const SECRET_URL = `https://mcp.example.com/v1/mcp?api_key=${API_KEY}&access_token=${GH_TOKEN}`;
const CLEAN_ENDPOINT = "https://mcp.example.com/v1/mcp";
const PLANTED_LABEL = `Remote API ${API_KEY}`;

/** Runs `body` with the real diagnostic sink enabled, returning the emitted lines. */
async function withDiagnostics(body: (emitted: () => string) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "nan-vscode-leak-"));
  const output: string[] = [];
  const channel = { appendLine: (line: string) => output.push(line) };
  configureDiagnosticFile(directory, true, channel);
  try {
    await body(() => output.join("\n"));
  } finally {
    configureDiagnosticFile(directory, false, channel);
    rmSync(directory, { recursive: true, force: true });
  }
}

type AnyDefinition = import("vscode").McpServerDefinition;
type ResolveCall = (definition: AnyDefinition) => Promise<unknown>;

function resolveOf(provider: ReturnType<typeof mcp.createMcpServerDefinitionProvider>): ResolveCall {
  return async (definition) =>
    provider.resolveMcpServerDefinition?.(definition, undefined as never) as Promise<unknown>;
}

test("consent persists only the query-free endpoint to globalState (#399)", async () => {
  const trust = new FakeTrustStore();
  const prompted: string[] = [];
  const provider = mcp.createMcpServerDefinitionProvider({
    trust,
    confirmHttpServer: async (_label: string, endpoint: string) => {
      prompted.push(endpoint);
      return true;
    },
  });
  try {
    const server = new FakeMcpHttpServerDefinition(
      PLANTED_LABEL,
      { scheme: "https", toString: () => SECRET_URL },
      {},
    );
    await resolveOf(provider)(server as unknown as AnyDefinition);
    assert.deepEqual(prompted, [CLEAN_ENDPOINT]);
    assert.deepEqual(trust.data.get(mcp.TRUSTED_SERVERS_KEY), [CLEAN_ENDPOINT]);
    assert.deepEqual(mcp.listTrustedHttpServers(trust), [CLEAN_ENDPOINT]);
    const stateBlob = JSON.stringify([...trust.data.entries()]);
    assert.doesNotMatch(stateBlob, /sk-ant-api03/);
    assert.doesNotMatch(stateBlob, /ghp_/);
    assert.doesNotMatch(stateBlob, /\?/);

    // The revoke path keeps globalState secret-free as well.
    const revoked = await mcp.revokeTrustedHttpServers(trust);
    assert.deepEqual(revoked, [CLEAN_ENDPOINT]);
    assert.deepEqual(mcp.listTrustedHttpServers(trust), []);
    assert.doesNotMatch(JSON.stringify([...trust.data.entries()]), /sk-ant-api03|ghp_/);
  } finally {
    provider.dispose();
  }
});

test("http resolve lifecycle emits no secret values through the diagnostic sink (#399)", async () => {
  rawAudit.length = 0;
  await withDiagnostics(async (emitted) => {
    const provider = mcp.createMcpServerDefinitionProvider({
      secrets: new FakeSecretStore([["mcpToken", API_KEY]]),
      trust: new FakeTrustStore(),
      confirmHttpServer: async () => true,
      audit: auditToSink,
    });
    try {
      const server = new FakeMcpHttpServerDefinition(
        PLANTED_LABEL,
        { scheme: "https", toString: () => SECRET_URL },
        { Authorization: `Bearer ${REFERENCE}mcpToken}` },
      );
      await resolveOf(provider)(server as unknown as AnyDefinition);
      const lines = emitted();
      assert.ok(lines.includes('"event":"mcp.consent.prompt"'));
      assert.ok(lines.includes('"event":"mcp.consent.granted"'));
      assert.ok(lines.includes('"event":"mcp.resolve.http"'));
      assert.doesNotMatch(lines, /sk-ant-api03/);
      assert.doesNotMatch(lines, /ghp_/);
      assert.doesNotMatch(lines, /api_key=/);
      assert.doesNotMatch(lines, /Bearer sk-/);
      // Debugging context survives: the planted label is marked, the endpoint path kept.
      assert.ok(lines.includes("[REDACTED_API_KEY]"));
      assert.ok(lines.includes(CLEAN_ENDPOINT));
      // Audit contract, independent of the sink redactor: raw details must
      // never carry query secrets or header values (labels are user content
      // and legitimately flow through; the sink redacts them in the log).
      const raw = rawAudit.join("\n");
      assert.doesNotMatch(raw, /api_key=|access_token=/);
      assert.doesNotMatch(raw, /Authorization|Bearer/);
      assert.doesNotMatch(raw, /mcpToken/);
    } finally {
      provider.dispose();
    }
  });
});

test("stdio resolve and failure paths emit no secret values (#399)", async () => {
  rawAudit.length = 0;
  await withDiagnostics(async (emitted) => {
    const provider = mcp.createMcpServerDefinitionProvider({
      secrets: new FakeSecretStore([["mcpToken", GH_TOKEN]]),
      audit: auditToSink,
    });
    const noSecrets = mcp.createMcpServerDefinitionProvider({ audit: auditToSink });
    try {
      const stdio = new FakeMcpStdioServerDefinition(
        PLANTED_LABEL,
        "npx",
        ["server-fs"],
        { TOKEN: `Bearer ${REFERENCE}mcpToken}` },
      );
      await resolveOf(provider)(stdio as unknown as AnyDefinition);

      // Missing-secret failure path audits only the reference name.
      await assert.rejects(
        Promise.resolve(
          resolveOf(provider)(
            new FakeMcpStdioServerDefinition("Missing", "npx", [], { TOKEN: `${REFERENCE}absentToken}` }),
          ),
        ),
        (error: unknown) => error instanceof mcp.McpSecretMissingError && error.secretName === "absentToken",
      );

      // Back-compat path without a secret store audits counts only.
      await resolveOf(noSecrets)(
        new FakeMcpStdioServerDefinition("Legacy", "npx", [], { TOKEN: `${REFERENCE}legacyToken}` }),
      );

      const lines = emitted();
      assert.ok(lines.includes('"event":"mcp.resolve.stdio"'));
      assert.ok(lines.includes('"event":"mcp.resolve.secretMissing"'));
      assert.ok(lines.includes('"event":"mcp.resolve.secretStoreMissing"'));
      assert.doesNotMatch(lines, /ghp_/);
      assert.doesNotMatch(lines, /sk-ant-api03/);
      assert.doesNotMatch(lines, /server-fs/);
      assert.ok(!lines.includes(REFERENCE));
      // Raw audit details: resolved env values, args and full placeholders
      // must never enter the payload; only bare reference names are allowed.
      const raw = rawAudit.join("\n");
      assert.doesNotMatch(raw, /ghp_/);
      assert.doesNotMatch(raw, /server-fs/);
      assert.doesNotMatch(raw, /Bearer/);
      assert.ok(!raw.includes(REFERENCE));
      assert.ok(raw.includes("absentToken"));
    } finally {
      provider.dispose();
      noSecrets.dispose();
    }
  });
});

test("denied consent emits no secret values through the diagnostic sink (#399)", async () => {
  rawAudit.length = 0;
  await withDiagnostics(async (emitted) => {
    const provider = mcp.createMcpServerDefinitionProvider({
      confirmHttpServer: async () => false,
      audit: auditToSink,
    });
    try {
      const server = new FakeMcpHttpServerDefinition(
        PLANTED_LABEL,
        { scheme: "https", toString: () => SECRET_URL },
        {},
      );
      await assert.rejects(
        Promise.resolve(resolveOf(provider)(server as unknown as AnyDefinition)),
        (error: unknown) => error instanceof mcp.McpConsentDeniedError,
      );
      const lines = emitted();
      assert.ok(lines.includes('"event":"mcp.consent.prompt"'));
      assert.ok(lines.includes('"event":"mcp.consent.denied"'));
      assert.doesNotMatch(lines, /sk-ant-api03/);
      assert.doesNotMatch(lines, /ghp_/);
      assert.doesNotMatch(lines, /api_key=/);
      assert.ok(lines.includes(CLEAN_ENDPOINT));
      // Raw consent audit must carry the stripped endpoint only.
      const raw = rawAudit.join("\n");
      assert.doesNotMatch(raw, /api_key=|access_token=/);
      assert.ok(raw.includes(CLEAN_ENDPOINT));
    } finally {
      provider.dispose();
    }
  });
});