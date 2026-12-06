# MCP Registration Spike — Design Doc

**Issue:** #331 · **Type:** research spike (no runtime code) · **Date:** 2026-12-06

## Context

Competitive gap: GitHub Copilot, Continue, and Codeium all expose MCP (Model Context Protocol) tooling to their chat models. nan-vscode currently registers only a `LanguageModelChatProvider` (`vscode.lm.registerLanguageModelChatProvider`, `src/extension.ts:314`) with no tool surface. This spike designs how nan-vscode can register MCP servers as a contribution point using the VS Code 1.104 MCP API (the repo targets `@types/vscode ^1.104.0`).

## 1. Registration API shape

VS Code 1.104 exposes two complementary mechanisms:

### 1a. MCP server definition provider (primary path)

Contribution point in `package.json`:

```json
"contributes": {
  "mcpServerDefinitionProviders": [
    { "id": "nanBuilders.mcp", "label": "NaN Builders MCP Servers" }
  ]
}
```

Implementation sketch (class and constructor signatures verified against `@types/vscode` 1.104):

```ts
const mcpProvider: vscode.McpServerDefinitionProvider = {
  onDidChangeMcpServerDefinitions: mcpConfigEmitter.event,
  provideMcpServerDefinitions: async (): Promise<vscode.McpServerDefinition[]> => {
    // Called eagerly; must NOT require user interaction (no prompts, no auth).
    const cfg = readMcpSettings(); // nanBuilders.mcp.* configuration
    const servers: vscode.McpServerDefinition[] = [];
    for (const s of cfg.servers) {
      if (s.type === "stdio") {
        servers.push(new vscode.McpStdioServerDefinition(
          s.label, s.command, s.args, resolveEnvRefs(s.env), s.version,
        ));
      } else {
        servers.push(new vscode.McpHttpServerDefinition(
          s.label, Uri.parse(s.url), resolveHeaderRefs(s.headers), s.version,
        ));
      }
    }
    return servers.filter(s => allowlistAllows(s));
  },
  // Optional hook called when the editor needs to START a server: the designated
  // place for user interaction (consent prompts) and secret resolution.
  resolveMcpServerDefinition: async (server, _token) => {
    // e.g. resolve ${secret:<name>} indirection from context.secrets here,
    // and prompt for endpoint consent for http servers (unless trustRemote).
    return server;
  },
};
context.subscriptions.push(
  vscode.lm.registerMcpServerDefinitionProvider("nanBuilders.mcp", mcpProvider),
);
```

Note: `provideMcpServerDefinitions` should avoid user interaction; secret resolution and consent prompts belong in `resolveMcpServerDefinition`.

The provider is reactive: when the user edits `nanBuilders.mcp.*` settings we fire `mcpConfigEmitter` so VS Code re-reads definitions without a reload.

### 1b. First-party tools via `vscode.lm.registerTool` (optional, phase 2)

NaN Builders hosted capabilities (e.g., "look up my plan usage", "list my models") can be registered as native `LanguageModelTool<Input, Output>` implementations. Input schemas are declared as plain JSON-schema `object`s (the `LanguageModelToolInformation.inputSchema` field is typed `object | undefined`; there is no dedicated schema-builder helper in the API). Tools can also be surfaced declaratively via the `languageModelTools` contribution point in `package.json`. Anything state-changing should use `prepareInvocation`, returning a `PreparedToolInvocation` whose `confirmationMessages` (`LanguageModelToolConfirmationMessages`) prompt the user before execution. This complements 1a: users get curated first-party tools even without configuring any MCP server.

## 2. Configuration schema

Proposed `contributes.configuration` additions (all default to disabled/empty):

```json
"nanBuilders.mcp.enabled": {
  "type": "boolean", "default": false,
  "description": "Enable MCP server registration. Default off (deny-by-default)."
},
"nanBuilders.mcp.servers": {
  "type": "array", "default": [],
  "items": {
    "type": "object",
    "required": ["id", "label", "type"],
    "properties": {
      "id":    { "type": "string" },
      "label": { "type": "string" },
      "type":  { "enum": ["stdio", "http"] },
      "command": { "type": "string" },
      "args":    { "type": "array", "items": { "type": "string" } },
      "env":     { "type": "object" },
      "url":     { "type": "string" },
      "headers": { "type": "object" },
      "version": { "type": "string" }
    }
  }
},
"nanBuilders.mcp.toolAllowlist": {
  "type": "array", "default": [],
  "description": "Server ids whose tools are exposed to chat. Empty = no tools."
},
"nanBuilders.mcp.trustRemote": {
  "type": "boolean", "default": false,
  "description": "Allow http-type servers without per-session consent prompt."
}
```

## 3. Security considerations

| Concern | Mitigation |
|---|---|
| **Deny by default** | `nanBuilders.mcp.enabled` defaults `false`; `toolAllowlist` empty = zero tools exposed. A user must explicitly opt in twice (enable + allowlist). |
| **Secret handling** | Never store tokens in `settings.json` literals. `env`/`headers` values support `${secret:<name>}` indirection resolved from `context.secrets` (SecretStorage), same pattern as the API key handling in `src/profiles.ts`. Resolution happens in `resolveMcpServerDefinition` (the interactive startup hook), not in `provideMcpServerDefinitions`. Redact resolved values from all logs and the diagnostics channel. |
| **Remote HTTP servers** | VS Code owns the MCP transport, so the extension cannot intercept its HTTP layer. Per-server consent belongs in `resolveMcpServerDefinition` (called when the editor starts a server; the API docs explicitly allow user interaction there). The existing `HttpEndpointGuard` (`src/httpEndpointGuard.ts`) guards the extension's *own* outbound HTTP calls and can serve as the UI/consent pattern reference, but is not wired into VS Code's MCP transport. |
| **Prompt injection via tool output** | Tool results are untrusted content. Never auto-feed tool output into system prompts; rely on the confirmation API (`prepareInvocation` → `PreparedToolInvocation.confirmationMessages`, typed `LanguageModelToolConfirmationMessages`) for destructive tools. Document that allowlisted stdio servers run with the user's OS permissions. |
| **stdio command safety** | Validate `command` against an optional executable allowlist setting; warn (not block) when a stdio server's command is not a known package binary (npx/uvx/node/python). |
| **Audit** | Log server registration, tool invocation count, and errors (never args/env/headers) to the existing diagnostics channel so users can review what ran. |

## 4. Effort estimate

| Phase | Scope | Estimate |
|---|---|---|
| P1 — Config + provider skeleton | Schema, `registerMcpServerDefinitionProvider`, settings-change reactivity, deny-by-default | ~2 days |
| P2 — Security hardening | Secret indirection in `resolveMcpServerDefinition`, consent flow, allowlist enforcement, audit logging | ~2 days |
| P3 — First-party tools | 1–2 `registerTool` wrappers (usage lookup, model list) with confirmations | ~1–2 days |
| P4 — Docs + tests | Unit tests for config parsing/allowlist (node:test, mirroring `test/` patterns), user guide | ~1 day |

**Total: ~6–7 dev-days**, deliverable as 3–4 stacked PRs (P1 → P2 → P3 → P4).

## 5. Follow-up implementation issue proposal

> **feat(provider): register NaN Builders MCP server definitions with deny-by-default security**
>
> Body draft:
> - Implement `contributes.mcpServerDefinitionProviders` (`nanBuilders.mcp`) + `McpServerDefinitionProvider` reading `nanBuilders.mcp.*` settings.
> - Deny-by-default: `enabled=false`, empty allowlist = no servers exposed.
> - Secret indirection `${secret:<name>}` via SecretStorage, resolved in `resolveMcpServerDefinition`; redaction in logs.
> - Consent flow for `http` servers in `resolveMcpServerDefinition` (HttpEndpointGuard as UI pattern reference).
> - Acceptance: Given MCP disabled (default) when chatting then no MCP tools appear; given two allowlisted stdio servers when chatting then their tools are available; given a secret-indirection env value when the server starts then the literal never appears in logs.
> - Depends on: spike review (this issue).

## Alternatives considered

- **Bundling a private MCP server inside the extension host**: rejected — VS Code's definition-provider API is the supported contribution point and lets users attach community servers without us shipping code.
- **Only `registerTool` first-party tools**: insufficient — users expect to attach arbitrary MCP servers (the competitive gap); definition providers cover both.

## Open questions for review

1. Should `toolAllowlist` be per-server tool-name granularity or server-id granularity in v1? (Proposal: server-id in v1, tool-name in v2.)
2. Do we want a "MCP" entry in the existing status/quick-pick UI to show active servers? (Proposal: yes, cheap and improves transparency.)