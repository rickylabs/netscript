# Research — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Baseline commit: `origin/main` `05c97a7ae` (merged into branch via `84652a507`; includes PR `#2709` RFC 0013 S3 scoped CORS preflight headers, PR `#2711` RFC 0012 Stage 1b, Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, `zod@^4.6.7`).
Upstream packages source-inspected in local Deno npm cache:
- `@orpc/mcp@2.0.0-beta.53` (`package.json`, `dist/{index,meta,registrar,utils}.{js,d.ts}`)
- `@orpc/contract@2.0.0-beta.53` (`dist/meta-utils.{js,d.ts}`) & `@orpc/contract@1.16.6`
- `@orpc/server@2.0.0-beta.53` (`dist/{implementer,implementer-router,router-utils,procedure-client}.js`, `dist/adapters/standard/{handler,plugin}.js`, `dist/plugins/{signal-sync,timeout}.js`)
- `@orpc/shared@2.0.0-beta.53` (`dist/plugin.js` — `sortPlugins` uses topological `before`/`after` keyed by plugin `name`, NOT numeric `order`!)
- `@orpc/opentelemetry@2.0.0-beta.53` (`dist/{tracer.js,instrumentation.d.ts}` — `startSpan` passes `options = undefined`, defaulting to `SpanKind.INTERNAL`)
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

## 4. NetScript Codebase Seams & F-5 Surface Audit at `05c97a7ae` (**source-inspected** & **measured**)

Independent `deno doc --json` baseline symbol counts (including types; Doctrine F-5 caps total symbols at `≤ 20` per entrypoint):
- `packages/contracts/mod.ts`: **76**
- `packages/service/mod.ts`: **134**
- `packages/telemetry/attributes.ts`: **65**
- `packages/telemetry/orpc.ts`: **24**

| Package / Entrypoint | Archetype / Layer | Baseline Symbols | Planned Delta | F-5 / JSR Compliance |
|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | Arch 1 — Contracts | 76 | **+0** (only optional `mcp?: NetScriptMcpMeta` field on existing `NetScriptProcedureMeta`) | **+0 delta** |
| `@netscript/contracts/mcp` *(new subpath)* | Arch 1 — Contracts | 0 | **+7** (2 runtime: `mcpMeta`, `getMcpMeta`; 5 types) | **7 ≤ 20 F-5 PASS**; `isolatedDeclarations` + `deno info` verified |
| `@netscript/service` (`mod.ts`) | Arch 4 — Service Bootstrap | 134 | **+0** (`withMcp`, `DefineServiceOptions.mcp`, `StartedService.mcp` reference pure-type `src/mcp/types.ts` via `import type`, re-exported on `./mcp`) | **+0 delta**; full-export-map `run-deno-doc-lint.ts` & `deno publish --dry-run` verified exit `0`; disabled MCP loads `0` MCP modules |
| `@netscript/service/mcp` *(new subpath)* | Arch 4 — Service Runtime | 0 | Progressive `S3`: 11 → `S4b`: 13 → `S4c`: **17** (7 runtime + 10 types) | **17 ≤ 20 F-5 PASS**; zero vendor types leaked |
| `@netscript/plugin` (`createPluginService`) | Arch 4 — Plugin Runtime | unchanged | **+0** (optional `mcp?: ServiceMcpMount` binding canonical nested `router` only) | Thin pass-through |
| `@netscript/telemetry/attributes` & `/orpc` | Arch 2 — Telemetry | 65 / 24 | **+0 / +0** | **+0 delta** |
| `@netscript/telemetry/mcp` *(new subpath)* | Arch 2 — Telemetry | 0 | **+6** (2 runtime: `MCP_ATTRS`, `createMcpTelemetryPlugin`; 4 types) | **6 ≤ 20 F-5 PASS**; aligns `@opentelemetry/api@^1.10.0` + `deno.lock` in S5 |
| `@netscript/mcp` | Arch 2 — Dev/CLI MCP | unchanged | **+0** (strictly dev-time OpenAPI introspection `#1126`/`#1137`/`#1139`, docs, CLI) | Preserves Layer 2 vs Layer 4 separation |
| `@netscript/ai` & `plugins/ai` | Arch 3/4 — AI Runtime | unchanged | Consumes `/api/mcp` via `plugin ai mcp add <id> --service <svc> --path /api/mcp --auth <ENV>` (PR `#2590`) | Zero breaking CLI changes |

### Relevant Existing Seam Citations (`05c97a7ae`)
- `packages/contracts/src/domain/procedure-meta.ts` & `packages/contracts/tests/procedure-meta-independence_test.ts` — `NetScriptProcedureMeta` & server-free boundary.
- `packages/service/src/middleware/procedure-auth.ts:119-417` — `enforceProcedureAuth` HTTP fast paths (`144-155`), pre-authenticator sink checks (`207-220`), non-contract rejection (`341-355`), and strict-only `policyKnownInContract` fallback (`366-402`).
- `packages/service/src/middleware/service-cors.ts:83-105` (updated in `#2709` at `05c97a7ae`) — outermost Hono CORS middleware with `isRpcPreflightTarget` scoped header injection (exact template for `isMcpPreflightTarget`).
- `packages/service/src/builder/service-builder-impl.ts:722-779` & `packages/service/src/builder/service-listener.ts:85-120` — `start()` (`startServiceLifecycle`) vs `serve()` (`startServiceListener`) shutdown paths unified in S4c.
- `packages/service/src/runtime/started-service.ts:201-290` — `guardedApp.fetch` `tracker.enterCall()`, `drainTimeoutMs`, `closeController`, and `cleanupTimeoutMs`.
- `packages/service/src/auth/auth-middleware.ts:48,120-180,197-210` — `DEFAULT_PROTECTED_PREFIXES = ['/api']`, `createRequestPrincipalScope`, `finally { principalScope?.end(); }`.
- `packages/service/src/auth/contract/contract-authorizer.ts:128-134` — returns `404 procedure_not_found` for unindexed routes.
- `.llm/tools/run-deno-doc-lint.ts:200` — invokes `deno doc --lint ...entrypoints` across the package's full `deno.json` export map.
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts:54-65` — Aspire `--service`, `--path /api/mcp`, `--auth` discovery fixture (PR `#2590`).
