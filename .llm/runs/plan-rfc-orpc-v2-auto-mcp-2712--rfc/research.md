# Research — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Baseline commit: `origin/main` `80c45587c` (Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, `zod@^4.6.7`).
Upstream packages source-inspected in local Deno npm cache:
- `@orpc/mcp@2.0.0-beta.53` (`package.json`, `dist/{index,meta,registrar,utils}.{js,d.ts}`)
- `@orpc/contract@2.0.0-beta.53` (`dist/meta-utils.{js,d.ts}`)
- `@orpc/server@2.0.0-beta.53` (`dist/{implementer,implementer-router,router-utils,procedure-client}.js`, `dist/adapters/standard/{handler,plugin}.js`, `dist/plugins/{signal-sync,timeout}.js`)
- `@orpc/opentelemetry@2.0.0-beta.53` (`dist/{tracer.js,instrumentation.d.ts}`)
- `@modelcontextprotocol/server@2.3.1` (`package.json`, `dist/{index,mcp-DIH4cS6P,src-Cqbh3MYc}.mjs`, `dist/{index,createMcpHandler-D4NN8WsG}.d.mts`)

---

## 1. Upstream `@orpc/mcp@2.0.0-beta.53` Source Audit (**source-inspected**)

### 1.1 Dependency Graph & Browser-Safety Disqualification
- `@orpc/mcp@2.0.0-beta.53/package.json` declares direct dependencies on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, `@orpc/client`, `@orpc/contract`, `@orpc/shared`, `@standard-server/core`, and peer dependency `@modelcontextprotocol/server >= 2.0.0`.
- Therefore `@netscript/contracts` (which enforces zero `@orpc/server`/`@orpc/openapi`/server imports via `packages/contracts/tests/procedure-meta-independence_test.ts`) **MUST NOT** import `@orpc/mcp` or `@modelcontextprotocol/server`.
- Upstream `mcp.tool(incoming)` (`@orpc/mcp/dist/meta.js:8-25`) stores metadata strictly at key `meta['~mcp/tool']` (deep-merging `annotations`, shallow-merging `name`, `title`, `description`, `icons`, `_meta`). It has **no `enabled` boolean** and **no fail-closed default**.

### 1.2 `McpRegistrar` Mechanics & Default-Allow Hazard (`registrar.js:46-309`)
- `new McpRegistrar(router, { converters, serializer, filter, ...standardHandlerOptions })` wraps `StandardHandler(new McpHandlerCodec(...), options)`.
- `McpMatcher.loadRoutes()` (`registrar.js:143-155`) walks every procedure in `router` via `walkProcedureContractsAsync`. When `filter` is omitted, `value(undefined, contract, path)` returns `undefined !== false`, so **every procedure in the router**—including `access: { audience: 'internal' }`, unmarked procedures, and OpenAPI `deprecated: true` procedures—is registered as an MCP tool! (**Measured** in Probe M1: 10/10 exposed without filter.)
- Tool name derivation (`registrar.js:81`): `mcpMeta?.name ?? openapiMeta?.operationId ?? path.join('_')`. Duplicate names throw `TypeError` during `register()` (`registrar.js:71`, **measured** in Probe M1).
- Title & description derivation (`registrar.js:89-90`): `title = mcpMeta?.title ?? openapiMeta?.summary`; `description = mcpMeta?.description ?? openapiMeta?.description ?? openapiMeta?.summary`.
- **OpenAPI method annotation delta (`registrar.js:17-23`)**:
  - `GET`, `HEAD`, `QUERY` → `{ readOnlyHint: true }`
  - `PUT`, `DELETE` → `{ idempotentHint: true }`
  - **Important correction to issue #2712 prose**: upstream does **NOT** emit `destructiveHint: true` for `DELETE` (nor `destructiveHint: false` for `GET`/`HEAD`). In the MCP specification, omitted `destructiveHint` defaults to `true`, so explicit enrichment in NetScript's `mcpMeta` / registrar wrapper is worth defining clearly (`GET`/`HEAD` → `readOnlyHint: true, destructiveHint: false`; `DELETE` → `idempotentHint: true, destructiveHint: true`, always overridable via `mcpMeta({ annotations })`).
- **IO Schema & Wire Shape (`utils.js` + `registrar.js:242-253` + `mcp-DIH4cS6P.mjs:1412-1429`)**:
  - Non-object inputs (e.g., `z.string()`) are wrapped into `{ type: 'object', properties: { input: ... }, required: ['input'] }` and unwrapped by `resolveToolInput` before calling the procedure (**measured** in Probe M1).
  - Void/no-input procedures work cleanly with `{}` (**measured** in Probe M1).
  - Non-object outputs (e.g., `z.array(z.string())`) are returned raw in `structuredContent` on MCP `2026-07-28`, and automatically wrapped as `{ result: [...] }` by `@modelcontextprotocol/server@2.3.1`'s era-aware `projectCallToolResult` on `2025-11-25` (**measured** in Probe M1).
  - `Date` and structured JSON values serialize via `OpenAPIJsonSerializer` (`2026-11-29T00:00:00.000Z`, **measured** in Probe M1).
- **Header stripping (`registrar.js:105,228-232`)**:
  - `McpRegistrar` builds `StandardRequest.headers` exclusively from `ctx.mcpReq._meta.{traceparent,tracestate,baggage}`. HTTP headers (`Authorization`, `Cookie`, `X-Request-ID`, etc.) are **never** placed on `StandardRequest.headers`; initial context MUST be injected via `registrar.register(server, { context: (ctx: ServerContext) => ... })`.
- **Error mapping (`registrar.js:110-115` + `procedure-client.js:52-76`)**:
  - Uncaught `Error` is masked by `toORPCError(e)` into `{ defined: false, code: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' }` (no stack or secret leak, **measured** in Probe M2).
  - Output validation failures produce `{ defined: false, code: 'INTERNAL_SERVER_ERROR', message: 'Output validation failed' }` (no Zod `issues` or leaked field values, **measured** in Probe M2).
  - Defined contract errors surface with `{ defined: true, code, message, data }` inside `isError: true` tool results (**measured** in Probe M2).
- **Missing upstream guardrails (`registrar.js:210-301`)**:
  - **No output byte cap**: `toCallToolResult` serializes arbitrary JSON strings and base64-encodes arbitrary `Blob`/`ReadableStream` outputs without any byte bound (`@netscript/mcp` enforces `DEFAULT_TRUNCATION_POLICY` / `assertResultByteLimit`).
  - **Empty `AsyncIteratorObject` trap**: yielding zero items returns `last === undefined` → `toCallToolResult(undefined)` → `{ content: [] }` without `structuredContent`, which `McpServer.validateToolOutput` rejects as `isError: true` (`no structured content was provided`, **measured** in Probe M4).
  - **Unbounded `AsyncIteratorObject` consumption**: `for await (const event of iterator)` runs forever on infinite pub-sub iterators unless bounded by `maxProgressEvents` and `TimeoutHandlerPlugin({ streamingTimeout })` + `SignalSyncHandlerPlugin`.
  - **oRPC v2 middleware deduplication removal (`router-utils.js:55-63`, `procedure-client.js:89-127`)**: attaching middleware to BOTH leaf implementer AND `impl.router(...)` executes it **twice** (**measured** in Probe M2, confirming RFC 0013 B4). NetScript's RFC 0012 procedure pipeline attaches once at the router boundary before input validation (`inputSchemasLengthAtUse: 0`).

---

## 2. Upstream `@modelcontextprotocol/server@2.3.1` HTTP & Era Audit (**source-inspected** & **measured**)

- **`createMcpHandler(factory, { responseMode, legacy, maxRequestBodySize, keepAliveMs, onerror })`** (`index.mjs:1324-1508`):
  - Serves MCP `2026-07-28` per-request stateless HTTP (`PerRequestHTTPServerTransport`) AND falls back to `2025-11-25` stateless Streamable HTTP (`legacy: 'stateless'` via `WebStandardStreamableHTTPServerTransport`) from **one shared factory** (**measured** in Probe M3).
  - `2026-07-28` wire contract (`src-Cqbh3MYc.mjs:4013,5123-5142`): requires `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method: <method>`, `Mcp-Name: <name>` (for `tools/call`/`prompts/get`/`resources/read`), and `_meta` carrying `io.modelcontextprotocol/protocolVersion` + `io.modelcontextprotocol/clientCapabilities`.
  - `server/discover` returns `{ supportedVersions: ['2026-07-28'], capabilities, ... }` (**measured** in Probe M3).
  - Built-in `maxRequestBodySize` (413) and `Content-Type: application/json` (415) checks; deliberately omits `Host`/`Origin` DNS-rebinding checks and token verification—exposing `hostHeaderValidationResponse`, `originValidationResponse`, `localhostAllowedHostnames`, `localhostAllowedOrigins` for the host framework to wire before `handler.fetch` (**measured** `403` in Probe M3).
  - **CRITICAL FINDING A — SSE premature `RequestPrincipalScope.end()` (`index.mjs:95,136,171-196`)**:
    - In `responseMode: 'sse'`, `upgradeToSse()` resolves `handler.fetch(req)` **before** the tool handler microtask runs. In `responseMode: 'auto'`, `upgradeToSse()` resolves `handler.fetch(req)` on the **first progress notification**. On `2025-11-25` SSE responses, `transport.handleRequest()` also returns the `Response` while the tool continues asynchronously.
    - Consequently, `packages/service/src/auth/auth-middleware.ts:178-180` (`finally { principalScope?.end(); }`) prematurely revokes `VerifiedPrincipalRecord` before/during tool execution (**measured** failing control in Probe M3: tool fails with `UNAUTHORIZED` / triggers fallback re-authn).
    - **Fix verified in Probe M3**: transfer `RequestPrincipalScope` ownership to the MCP HTTP route wrapper, which ends the scope upon SSE `ReadableStream` completion/error/cancel, `request.signal` abort, `shutdownSignal` abort, or immediately on non-SSE responses.
  - **CRITICAL FINDING B — `request.clone()` breaks `WeakMap<Request, Principal>` on `2025-11-25` (`index.mjs:1173,1480`)**:
    - `classifyEntryRequest` creates `forwardRequest = request.clone()` and passes `forwardRequest` to `serveLegacyRoute`, so `reqCtx.requestInfo !== originalRequest` on every `2025-11-25` call (**measured** `legacySawOriginalRequestIdentity === false` in Probe M3).
    - **Fix verified in Probe M3**: pass an opaque per-exchange `AuthInfo` object via `handler.fetch(req, { authInfo })` and map `WeakMap<AuthInfo, Principal>` inside the service's private MCP module. `authInfo` preserves object identity across **both** `2026-07-28` (`index.mjs:1379`) and `2025-11-25` (`index.mjs:1070,1085,1452`), with zero fallback re-authn (`pipelineFallbackAuthCalls === 0`).
  - **CRITICAL FINDING C — `handler.close()` drains & aborts in-flight calls (`index.mjs:1500-1506`)**:
    - Calling `handler.close()` closes every `inflight` `McpServer`, aborting `ctx.mcpReq.signal` and causing subsequent `fetch()` calls to reject (**measured** in Probe M4).
  - **CRITICAL FINDING D — Deno `2.9.8` live HTTP SSE client disconnect (`#1701`)**:
    - Live `Deno.serve` HTTP SSE client disconnect propagates to the oRPC procedure's `signal` in **1.3–1.5 ms** (**measured** in Probe M4), cleanly running generator `finally`.
    - Under default Deno `2.9.8` flags (without `--unstable-no-legacy-abort`), `Deno.serve` emits a legacy warning because `request.signal` also aborts upon normal response completion; under `--unstable-no-legacy-abort`, zero warning is emitted and cancel latency stays **1.3 ms**.

---

## 3. OTel & `@orpc/opentelemetry@2.0.0-beta.53` Audit (**source-inspected** & **measured**)

- **BREAKING PEER DISCOVERY**: `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2`, whose `dist/autoLoader.mjs:2:10` imports `logs` from `@opentelemetry/api`. Against NetScript's pinned `@opentelemetry/api@^1.9.1`, this throws `SyntaxError: The requested module '@opentelemetry/api' does not provide an export named 'logs'` at module load time! Upgrading `@opentelemetry/api` to `^1.10.0` resolves it (**measured** passing in Probe M5).
- `McpRegistrar` forwards `ctx.mcpReq._meta.{traceparent,tracestate,baggage}` to `StandardRequest.headers`, which `ORPCInstrumentation` extracts via the global OTel propagator (**measured** `expectedTraceId` propagation in Probe M5).
- Combining NetScript's MCP telemetry plugin with RFC 0012's `AsyncLocalStorage.snapshot()` root detachment preserves the extracted remote `traceId` while isolating ambient caller ALS stores (**measured** `observed.als === undefined` and `observed.traceId === expectedTraceId` in Probe M5).
- Existing `packages/telemetry/src/attributes/genai.ts` already defines `GEN_AI_ATTRS` (`gen_ai.operation.name`, `gen_ai.tool.name`, etc.) for `#248`; NetScript adds `MCP_ATTRS` (`mcp.method.name`, `mcp.protocol.version`, `mcp.session.id`, `netscript.rpc.transport: 'mcp'`) without recording raw argument values by default (keys-only / redaction parity with `packages/telemetry/src/orpc/tracing-plugin.ts`).

---

## 4. NetScript Codebase Seams & Surface Audit at `80c45587c` (**source-inspected**)

| Package | Archetype / Layer | Current Exports (`deno.json`) | Planned Impact | F-5 / JSR Compliance |
|---|---|---|---|---|
| `@netscript/contracts` | Layer 1 — Domain/Contracts | `.`, `./crud`, `./query`, `./transform`, `./commands`, `./streams` | Add `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `mcpMeta`, `getMcpMeta` (browser-safe, zero `@orpc/mcp` or server deps; `+2` runtime exports, `+2` type exports) | Passes `procedure-meta-independence_test.ts`, F-5 cap, `--isolatedDeclarations` |
| `@netscript/service` | Layer 4 — Service Bootstrap | `.`, `./auth`, `./rpc-path`, `./internal-credential`, `./commands`, `./commands/testing`, `./commands/relay`, `./rate-limit` | Root `.`: add `withMcp(options?)` on `ServiceBuilder`, `mcp?: ServiceMcpOptions \| false` on `DefineServiceOptions`, `mcp?: StartedMcpSurface` on `StartedService`/`ServiceApp`, `+4` type exports (**0 new root runtime exports**). New subpath `./mcp` (`packages/service/src/mcp/mod.ts`) holds standalone registrar/HTTP/stdio/filter primitives. | Root F-5 runtime count unchanged; zero vendor types leaked in public signatures |
| `@netscript/plugin` | Layer 4 — Plugin Runtime | `createPluginService` (`create-plugin-service.ts`) | Accept optional `mcp?: ServiceMcpOptions \| false` forwarding cleanly to `ServiceBuilder.withMcp(...)` (default disabled, fail-closed) | Thin pass-through; no new runtime exports |
| `@netscript/telemetry` | Layer 2 — Telemetry | `.`, `./attributes`, `./orpc`, `./ai`, ... | Add `MCP_ATTRS` on `./attributes` and `createMcpTelemetryPlugin` on `./orpc` (or `./mcp`); align `@opentelemetry/api@^1.10.0` at `0.1.0` | Additive, zero secret/arg-value leakage |
| `@netscript/mcp` | Layer 2 — Dev/CLI MCP | `.`, `./cli`, `./docs`, `./openapi-projection` | **Unchanged role**: stays dev-time OpenAPI introspection (`#1126`/`#1137`/`#1139`), diagnostics, docs, and CLI MCP server; never imported by runtime `@netscript/service` | Preserves strict Layer 2 vs Layer 4 separation |
| `@netscript/ai` & `plugins/ai` | Layer 3/4 — AI Runtime | `@netscript/ai/mcp`, `plugin ai mcp add --service` | Consumes service-hosted `/api/mcp` via `StreamableHttpMcpTransport` (`2025-11-25` stateless fallback today, `2026-07-28` after `#1702`); align Aspire discovery `--path` guidance | Zero breaking changes to existing `plugin ai mcp` CLI |

### Relevant Existing Seam Citations (`80c45587c`)
- `packages/contracts/src/domain/procedure-meta.ts` — `NetScriptProcedureMeta` (additive `readonly mcp?: NetScriptMcpMeta` fits directly on `0.0.11` before `0.1.0` `MetaPlugin` cut-over).
- `packages/contracts/tests/procedure-meta-independence_test.ts` — proves `@netscript/contracts` stays free of `@orpc/server` / `@orpc/openapi` / `@orpc/mcp` / `@modelcontextprotocol/server`.
- `packages/service/src/auth/auth-middleware.ts:48,120-180,197-210` — `DEFAULT_PROTECTED_PREFIXES = ['/api']`, `createRequestPrincipalScope`, `finally { principalScope?.end(); }`, `createAuthzMiddleware` policy check.
- `packages/service/src/auth/contract/contract-authorizer.ts:128-134` — returns `404 procedure_not_found` for routes absent from the contract index; `ContractPolicyBindingOptions` must recognize the mounted MCP path as procedure-authorized.
- `packages/service/src/builder/service-stream-proxy.ts:48-125` — precedent for build-time route overlap checks (`RPC`, `OpenAPI`, `docs`, `health`, `deferredRoutes`, `streamMounts`) and pre-authn request-state handoff (`getStreamProxyRequestState`).
- `packages/service/src/middleware/procedure-pipeline.ts` & `packages/service/src/runtime/verified-principal.ts` — RFC 0012 Stage 1b landed on `origin/main` (PR `#2711`), providing `brandVerifiedPrincipal`, `createRequestPrincipalScope`, `ProcedureAuthorizerPort`, `withProcedureRateLimit`, and `StartedService`.
- `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts:31` & `plugins/ai/src/cli/mcp-discovery-runtime.test.ts` — Aspire `mcp-server` resource and `--service` / `--path` discovery (PR `#2590`).
