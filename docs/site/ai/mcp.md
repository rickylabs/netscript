---
layout: layouts/base.vto
title: MCP client
templateEngine: [vento, md]
order: 1
---

# MCP client

`@netscript/ai/mcp` turns external Model Context Protocol servers into typed tools that your agent
loop can call. It provides transports, injected auth, multi-server pooling and a safe rendering path
for the `ui://` resources a tool result can carry. It ships in `@netscript/ai{{ releaseSpecifier }}`
and installs with the engine: `deno add jsr:@netscript/ai{{ releaseSpecifier }}`.

> [!NOTE]
> This page covers the MCP client library, which your app uses to consume external MCP servers. The
> NetScript MCP server is a separate surface: a stdio server that gives coding agents diagnostics,
> telemetry summaries and doc search about your project. You run it with `netscript agent mcp` and
> install it with `netscript agent init`; see [Agent tooling](/ai/agent-tooling/).

## Register MCP tools

Declare servers as data and register the pool into the tool registry that the
[agent loop](/ai/engine/) dispatches through. The remote tools become ordinary registry entries:

```ts
import { createMcpTransportPool, registerMcpTools } from "@netscript/ai/mcp";
import { createToolRegistry } from "@netscript/ai/tools";

const pool = createMcpTransportPool({
  servers: [{
    kind: "streamable-http",
    serverId: "search",
    url: "https://mcp.example.com",
    auth: { mode: "api-token", token: Deno.env.get("MCP_TOKEN")!, scheme: "Bearer" },
  }],
});

const registry = createToolRegistry();
const registration = await registerMcpTools(registry, pool);
// registration.toolNames — the remote tools, now dispatchable like any local tool
// registration.stop()   — detach them again
```

The agent loop then treats a remote MCP tool like a local `defineAiTool` definition: same registry,
same dispatch, same [`AgentChunk` stream](/ai/engine/#contracts) on the wire.

## Transports

`createMcpTransport(config)` takes a discriminated config, `{ kind: "stdio" }` or
`{ kind: "streamable-http" }`, and returns an `McpTransportPort`. The Streamable-HTTP transport is
built for long-lived agent sessions: it reconnects with configurable backoff (`McpBackoffConfig`)
and exposes its lifecycle as an observable state machine.

{{ comp.apiTable({
  caption: "Transport lifecycle — @netscript/ai/mcp",
  rows: [
    { name: "McpConnectionState", type: "\"disconnected\" | \"connecting\" | \"connected\" | \"reconnecting\" | \"closed\"", desc: "The transport lifecycle union; `reconnecting` is a first-class state, not an error." },
    { name: "onStateChange(handler)", type: "(state, previous) => void", desc: "Subscribe to lifecycle transitions (`McpStateChangeHandler`); returns an unsubscribe function." },
    { name: "StreamableHttpMcpTransport", type: "class", desc: "The reconnectable Streamable-HTTP transport; configured via `StreamableHttpMcpTransportConfig` (serverId, url, auth, backoff)." },
    { name: "StdioMcpTransport", type: "class", desc: "The stdio transport for local process-based MCP servers." }
  ]
}) }}

`McpAuthConfig` is a three-mode union: `{ mode: "none" }`,
`{ mode: "api-token", token, headerName?, scheme? }` or `{ mode: "oauth", accessToken, tokenType? }`.
The same server declaration works across environments; only the secret changes.

> [!CAUTION]
> Inject auth at the composition root and never hardcode a token in a transport class or server
> declaration. The example above reads it from the environment with `Deno.env.get("MCP_TOKEN")`.

## The pool

`createMcpTransportPool(config)` builds a multi-server pool from serializable transport configs, so
server declarations can live in configuration instead of code. `createMcpTransportPoolFromTransports`
wraps transports you already own. The pool is itself an `McpTransportPort`, so everything that
accepts one transport accepts a pool.

{{ comp.apiTable({
  caption: "McpTransportPool — the multi-server surface",
  rows: [
    { name: "connect(options)", type: "Promise<readonly McpToolDescriptor[]>", desc: "Open every pooled transport and return the discovered tools, name-prefixed by server id so two servers' tools never collide." },
    { name: "listTools(options)", type: "Promise<readonly McpToolDescriptor[]>", desc: "Re-list tools from all pooled transports without tearing down warm connections." },
    { name: "callTool(name, args, options)", type: "Promise<McpPooledToolResult>", desc: "Route a prefixed tool name to its server, enforce caller visibility (defaulting to `'model'` when omitted so `['app']`-only tools fail closed), and extract `ui://` and `application/a2ui+json` resources." },
    { name: "readResource(serverId, uri, options)", type: "Promise<McpReadResourceResult>", desc: "Fetch a resource from a specific pooled server, forwarding per-call delegated auth, principal, and traceparent context in raw mode (failing closed in `tanstack` mode)." },
    { name: "listResources(serverId?, options?)", type: "Promise<readonly McpResourceDescriptor[]>", desc: "List resources from one server or across the entire pool." },
    { name: "state / onStateChange", type: "McpConnectionState", desc: "The aggregate lifecycle across all pooled transports." },
    { name: "server(serverId) / serverIds", type: "McpTransportPort | undefined", desc: "Reach a single pooled transport when you need it." },
    { name: "stop()", type: "Promise<void>", desc: "Stop every pooled transport and clear discovered tool routes." }
  ]
}) }}

`registerMcpTools(registry, transport)` filters discovered tools through `filterModelVisibleTools`
(hiding `visibility: ["app"]`-only tools from the LLM), tags registered calls with
`context.caller = "model"`, and returns an `McpToolRegistration` whose `.stop()` detaches them.

## Raw Streamable-HTTP mode and per-call delegated auth

When consuming MCP Apps or A2UI-over-MCP servers, set `mode: "raw"` on a Streamable-HTTP transport
(or use `createRawHttpMcpConnector`) so full tool `_meta`, `structuredContent`, raw `contentBlocks`,
result-level `_meta` overrides, `resources/list`, and `resources/read` metadata are preserved
losslessly over JSON or Server-Sent Events:

- **Dual protocol negotiation:** Supports both MCP `2025-11-25` (`initialize` + `Mcp-Session-Id`)
  and stateless MCP `2026-07-28` per-request metadata
  (`_meta["io.modelcontextprotocol/protocolVersion"]` and
  `_meta["io.modelcontextprotocol/clientCapabilities"]`, with `Mcp-Session-Id` omitted). Non-UI
  hosts advertise `clientCapabilities: {}` so servers degrade cleanly without UI payloads.
- **Per-call delegated `McpInvocationContext` (raw mode):** Pass per-request `auth`, `principal`,
  and `traceparent` on `callTool` and `pool.readResource(serverId, uri, { context })`. Delegated
  `auth` replaces shared transport credentials completely (stripping shared `Authorization` or
  custom auth headers, including for `{ mode: "none" }`). Passing delegated context in default
  `mode: "tanstack"` throws fail-closed instead of silently falling back to shared credentials.

```ts
import { createMcpTransportPool } from "@netscript/ai/mcp";

const pool = createMcpTransportPool({
  servers: [{
    kind: "streamable-http",
    serverId: "billing",
    url: "https://mcp.acme.example/rpc",
    mode: "raw",
    protocolVersion: "2025-11-25",
  }],
});

const result = await pool.callTool(
  "billing__view_invoice",
  { invoiceId: "inv_42" },
  {
    context: {
      caller: "model",
      auth: { mode: "oauth", accessToken: "per-user-token" },
      principal: { id: "user-7" },
    },
  },
);
console.log(result.structuredContent, result.uiResources, result.a2uiResources);

// Read the referenced ui:// HTML resource using the same delegated user context.
const firstUi = result.uiResources[0];
if (firstUi) {
  const resource = await pool.readResource("billing", firstUi.uri, {
    context: {
      auth: { mode: "oauth", accessToken: "per-user-token" },
      principal: { id: "user-7" },
    },
  });
  console.log(resource.contents[0]?.mimeType);
}
```

## Discover MCP servers through Aspire

When you install `@netscript/plugin-ai`, the AI plugin manages app-owned MCP server configurations
under `ai/mcp/` and bridges them into `ai/mcp/registry.ts`. You can register an MCP server by its
Aspire service identity so no port or host URL is hardcoded:

```bash
netscript plugin ai mcp add orders --service=orders-mcp --path=/mcp --auth=ORDERS_MCP_TOKEN
```

This creates `ai/mcp/orders.ts` and updates `ai/mcp/registry.ts`. The generated file resolves the
endpoint using `getServiceUrl` from `@netscript/sdk/discovery` and joins the path with Web `URL`:

```ts
// ai/mcp/orders.ts (generated shape)
import type { McpTransportConfig } from '@netscript/ai/mcp';
import { getServiceUrl } from '@netscript/sdk/discovery';

export const config: McpTransportConfig = {
  kind: 'streamable-http',
  serverId: 'orders',
  url: new URL('/mcp', getServiceUrl('orders-mcp', 'http')).href,
  auth: {
    mode: 'api-token',
    token: Deno.env.get('ORDERS_MCP_TOKEN') ?? '',
  },
};
```

Because resolution happens when the configuration module loads in your app process, running
`mcp add` needs no live server. At runtime, Aspire injects `services__orders-mcp__http__0` (or
`services__orders-mcp__https__0` with `--protocol=https`) when your app references the MCP server
resource in the AppHost. If discovery is missing, `getServiceUrl` throws an error naming the
service and expected environment variable — there is no fallback port.

{{ comp.apiTable({
  caption: "netscript plugin ai mcp add options",
  columns: ["Option", "Behavior"],
  rows: [
    ["`--service=<name>`", "Logical Aspire resource name (letters, digits, and hyphens; starts with a letter). Selects Aspire discovery mode."],
    ["`--path=/mcp`", "Service mode only. Defaults to `/mcp`; a root-relative path replaces any path in the discovered base URL. Origins, queries, fragments, dot segments, whitespace, and encoded separators are rejected."],
    ["`--protocol=http`", "Service mode only. `http` by default; `https` selects `services__<name>__https__0`."],
    ["`--auth=<ENV>`", "Optional environment variable name holding the `Authorization` header value (include `Bearer ` if required). Stores the variable name, never the token."],
    ["`--url=<url>`", "Registers a fixed Streamable-HTTP MCP server URL instead of Aspire discovery."],
    ["`--stdio=<command>`", "Registers a local stdio MCP server command instead of HTTP."]
  ]
}) }}

Pass exactly one of `--service`, `--url`, or `--stdio`. Fixed-URL, stdio, and listing commands
share the same subcommand group:

```bash
netscript plugin ai mcp add docs --url=https://docs.example.test/mcp --auth=DOCS_MCP_TOKEN
netscript plugin ai mcp add local --stdio=mcp-local-server
netscript plugin ai mcp list
```

> [!NOTE]
> New JSR installs wire `@netscript/sdk` automatically. If you added `@netscript/plugin-ai` to a
> JSR workspace before service-discovery mode existed, add the matching SDK version to your root
> import map before importing the generated config: `deno add jsr:@netscript/sdk@<version>`.
> Local-source workspaces already resolve the workspace SDK member and should not add a JSR pin.

## MCP Apps protocol and security (`@netscript/ai/mcp-apps`)

`@netscript/ai/mcp-apps` implements the browser- and server-safe **MCP Apps**
(`io.modelcontextprotocol/ui`, `2026-01-26`) protocol types, metadata schemas, CSP builders, and
pre-serialization bridge guards with zero runtime npm dependencies:

- **Strict tool vs resource `_meta.ui` separation:** `parseMcpUiToolMeta` parses tool-level
  `resourceUri` (with legacy `_meta["ui/resourceUri"]` fallback) and `visibility`
  (`["model", "app"]` default, or `["app"]` for UI-only tools). `parseMcpUiResourceMeta` and
  `resolveResourceUiMeta` parse resource-level `csp`, `permissions`, `prefersBorder`, and `domain`
  (preferring `resources/read` metadata over `resources/list`).
- **Visibility enforcement:** `filterModelVisibleTools` hides `["app"]`-only tools from LLM tool
  discovery, and `assertToolCallableByCaller` rejects unauthorized callers (`MCP_UI_TOOL_VISIBILITY_DENIED`)
  at invocation time.
- **Two-origin Proxy CSP vs Guest CSP:** `sanitizeMcpUiCsp` validates at most 8 bounded HTTPS
  origins per directive (rejecting wildcards, `http:`, loopback/private IPs, credentials, paths,
  and disallowed host/proxy origins). `buildProxyCspHeader` produces the nonce-gated outer sandbox
  proxy header (`connect-src 'none'`, explicit `frame-ancestors`, zero `'unsafe-inline'`), while
  `buildGuestCspMeta` and `buildDirectResourceCspHeader` build the isolated opaque-origin guest CSP.
  `buildPermissionsAllowAttribute` defaults to deny-all (`hostGrant = {}`) and delegates only the
  intersection of requested and host-approved permissions using bare feature names (`'src'`
  default for cross-origin proxy and guest frames; `clipboard-read` is always denied).
- **Pre-serialization bridge guards:** `validateBridgePayload` and `parseBridgePayloadJson` walk
  untrusted `postMessage` payloads with cycle detection, plain-object checks, depth/node/UTF-8 byte
  budgets, and `__proto__`/`constructor`/`prototype` rejection **before** any serialization.
  `isSandboxControlMethod` isolates reserved `ui/notifications/sandbox-*` messages,
  `validateMcpUiBridgeMessage` validates method envelopes, and `clampWidgetDimensions` /
  `createDimensionThrottle` bound guest resize traffic.

```ts
import {
  buildGuestCspMeta,
  buildPermissionsAllowAttribute,
  buildProxyCspHeader,
  sanitizeMcpUiCsp,
  validateMcpUiBridgeMessage,
} from "@netscript/ai/mcp-apps";

const safeCsp = sanitizeMcpUiCsp(
  { connectDomains: ["https://api.acme.example"], resourceDomains: ["https://cdn.acme.example"] },
  { disallowedOrigins: ["https://app.acme.example", "https://sandbox.acme.example"] },
);

const proxyHeader = buildProxyCspHeader({
  allowedHostOrigins: ["https://app.acme.example"],
  scriptNonce: "nonce1234567890abcdef",
});
const guestMeta = buildGuestCspMeta(safeCsp);
const allowAttr = buildPermissionsAllowAttribute({ clipboardWrite: true }, { clipboardWrite: true });

const msg = validateMcpUiBridgeMessage({
  jsonrpc: "2.0",
  id: 1,
  method: "ui/open-link",
  params: { url: "https://docs.acme.example" },
});
console.log(proxyHeader, guestMeta, allowAttr, msg.method);
```

> [!NOTE]
> Use `mode: "raw"` whenever you rely on MCP Apps `_meta.ui` visibility filtering, `readResource`,
> or per-call delegated auth (the legacy TanStack adapter strips raw `_meta` and fails closed if
> delegated auth context is passed). Prefer `protocolVersion: "2026-07-28"` for per-call delegated
> auth so requests stay stateless without sharing a `2025-11-25` `Mcp-Session-Id`. Keep shared
> credentials in `auth` (or list extra credential headers in `authHeaderNames`), not plain
> `headers`, so per-call `context.auth` strips them cleanly. On the host bridge, pair
> `validateMcpUiBridgeMessage` with `isSandboxControlMethod` (blocking guest-sent
> `ui/notifications/sandbox-*`) and `createOriginCheckedLinkPolicy` for `ui/open-link`.

## A2UI MCP Catalog and A2UI-over-MCP (`@netscript/ai/a2ui/mcp`)

`@netscript/ai/a2ui/mcp` ships the pure-TypeScript **A2UI MCP Catalog v1.0**
(`https://a2ui.org/specification/v1_0/catalogs/mcp/catalog.json`) plus A2UI-over-MCP resource
helpers (`application/a2ui+json`, `a2ui://` URIs):

- **`MCP_CATALOG_DEFINITION` (`McpApp` + 5 functions):** `callMcpTool` (with latest-call-wins
  `targetDataPath` race guard and inert tool-result data handling), spec-compliant pure-TS JMESPath
  `transformData` (all 26 standard functions), transactional `updateDataModel`, `split`, and
  linear-time PikeVM `regexCapture` (immune to ReDoS).
- **A2UI-over-MCP resources:** `createA2uiMcpResource` and `createA2uiToolResource` construct
  validated `application/a2ui+json` MCP resources, and `extractA2uiMcpResources` extracts them from
  tool results with result-level override precedence over tool defaults.

```ts
import { createMcpCatalogFunctionRuntime, evaluateJmespath } from "@netscript/ai/a2ui/mcp";

const runtime = createMcpCatalogFunctionRuntime();
const activeNames = evaluateJmespath("items[?active].name | sort(@)", {
  items: [
    { name: "gamma", active: true },
    { name: "alpha", active: true },
    { name: "beta", active: false },
  ],
});
const groups = runtime.invokeSync(
  "regexCapture",
  { value: "INV-2026-0042", pattern: "^([A-Z]+)-(\\d{4})-(\\d+)$" },
  { dataModel: {} },
);
console.log(activeNames, groups); // ["alpha", "gamma"], ["INV", "2026", "0042"]
```

## Contract-level UI resource and visibility descriptors (`@netscript/contracts/mcp`)

When your own services expose MCP tools and UI resources from shared oRPC contracts, declare the
resource descriptors and tool visibility directly in `@netscript/contracts/mcp` — a browser-safe
subpath with zero server or MCP runtime dependencies:

- **`defineMcpUiResource`** creates an immutable `ui://` resource descriptor
  (`text/html;profile=mcp-app`) and lowers security and rendering settings (`csp`, `permissions`,
  `prefersBorder`, `domain`) onto resource-level `_meta.ui` (converting boolean `true` permissions
  such as `{ clipboardWrite: true }` to canonical wire `{}` objects).
- **`defineA2uiResource`** creates an immutable `a2ui://` resource descriptor
  (`application/a2ui+json`) with optional deduplicated `catalogIds`.
- **`mcpMeta({ enabled: true, ui })`** attaches tool-level `resourceUri` (`ui://...`) and
  `visibility` (`['model', 'app']` by default, or `['app']` for UI-only tools), lowering into wire
  `_meta.ui` (and the legacy `_meta["ui/resourceUri"]` key when `resourceUri` is set) while
  rejecting resource-only keys (`csp`, `permissions`, `prefersBorder`, `domain`) on both `ui` and
  `_meta.ui`.

```ts
import { routeMeta, baseContract } from "@netscript/contracts";
import {
  defineA2uiResource,
  defineMcpUiResource,
  mcpMeta,
} from "@netscript/contracts/mcp";

export const editorResource = defineMcpUiResource({
  uri: "ui://acme-whiteboard/editor",
  title: "Interactive Diagram Editor",
  csp: { connectDomains: ["https://assets.example.com"] },
  permissions: { clipboardWrite: true },
  prefersBorder: true,
});

export const draftPreviewResource = defineA2uiResource({
  uri: "a2ui://acme-workflows/draft-preview",
  title: "Pipeline Draft Preview",
  catalogIds: ["https://a2ui.org/specification/v1_0/catalogs/basic/catalog.json"],
});

export const openWhiteboard = baseContract
  .meta(routeMeta({ method: "GET", path: "/whiteboards/{id}" }))
  .meta(mcpMeta({
    enabled: true,
    name: "whiteboard_open",
    ui: { resourceUri: editorResource.uri },
  }));

export const updateWhiteboardNode = baseContract
  .meta(routeMeta({ method: "POST", path: "/whiteboards/{id}/nodes" }))
  .meta(mcpMeta({
    enabled: true,
    name: "whiteboard_update_node",
    ui: { visibility: ["app"] },
  }));
```

See the [`@netscript/contracts` reference](/reference/contracts/#netscriptcontractsmcp) for the full
descriptor and lowering surface.

## `ui://` resources

An MCP tool result can carry `ui://` resources (inline blocks, result-level `_meta.ui.resourceUri`
overrides, or tool-level `_meta.ui.resourceUri` defaults). The pool surfaces them on every
`McpPooledToolResult` as `uiResources` (and A2UI payloads as `a2uiResources`), and
`extractMcpUiResources(result)` pulls the data-only `McpUiResource` records from any raw tool
result. The engine extracts these resources and never renders them.

Rendering belongs to the web layer, behind two guardrails that you install with
`netscript ui:add ai`:

- the `McpAppFrameIsland` and `McpUiWidget` islands from the `@netscript/fresh-ui` copy registry
  (`netscript ui:add mcp-apps --routes`) render `ui://` resources inside a two-origin sandboxed
  frame;
- the `createMcpSandboxHandler` route on `@netscript/fresh/ai/sandbox` serves the dedicated
  cookieless proxy origin with per-response CSP and 76-key `McpUiHostStyles` theme tokens; see
  [the two-origin MCP Apps sandbox](/ai/durable-chat/#the-two-origin-mcp-apps-sandbox-authorized-handlers)
  and [Build generative UI with A2UI and MCP Apps](/ai/how-to/build-generative-ui/).

> [!CAUTION]
> Treat `ui://` resources as untrusted. Like the [`render_ui` tool](/ai/chat-ui/), model- or
> server-authored UI reaches the page only through a curated renderer or a sandbox, never as raw
> HTML in your island tree.

## Next steps

Turn agent output into a chat that survives reload with [durable chat](/ai/durable-chat/).

- The [AI engine](/ai/engine/) describes the tool registry, the agent loop and the
  `McpTransportPort` seam.
- The [A2UI guide](/ai/a2ui/) covers declarative A2UI v1.0 surfaces and the A2UI MCP Catalog.
- The [chat UI](/ai/chat-ui/) renders tool cards, `render_ui` blocks and the `McpUiWidget` island.
- The [`@netscript/ai` reference](/reference/ai/) lists every `./mcp`, `./mcp-apps`, and `./a2ui/mcp` export.
