# Research — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Baseline commit: `origin/main` `0b400469f` (Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`, `@opentelemetry/core@^2.12.1` locked in `deno.lock`, `zod@^4.6.7`, Accepted `RFC 0017` Fresh 3, Accepted `RFC 0019` Drizzle v1).
Upstream packages source-inspected in local Deno npm cache:
- `@orpc/mcp@2.0.0-beta.54` (`package.json`, `dist/{index,meta,registrar,utils}.{js,d.ts}`)
- `@orpc/contract@2.0.0-beta.54` (`dist/meta-utils.{js,d.ts}`) & `@orpc/contract@1.17.3`
- `@orpc/server@2.0.0-beta.54` (`dist/{implementer,implementer-router,router-utils,procedure-client}.js`, `dist/adapters/standard/{handler,plugin}.js`, `dist/plugins/{signal-sync,timeout}.js`)
- `@orpc/shared@2.0.0-beta.54` (`dist/plugin.js` — `sortPlugins` uses topological `before`/`after` keyed by plugin `name`, NOT numeric `order`!)
- `@orpc/opentelemetry@2.0.0-beta.54` (`package.json`, `dist/{tracer.js,instrumentation.d.ts}` — declares peer `@opentelemetry/api >= 1.9.0` and `@opentelemetry/instrumentation >= 0.203.0` [NOT `>= 0.300.0`!]; `startSpan` passes `options = undefined`, defaulting to `SpanKind.INTERNAL`)
- `@opentelemetry/core@2.12.1` (`W3CTraceContextPropagator`, `W3CBaggagePropagator`, `CompositePropagator`) + `@opentelemetry/instrumentation@0.223.2` + `@opentelemetry/api@1.9.1` (zero peer warnings; matches `deno.json:268-269` & `deno.lock`)
- `@modelcontextprotocol/server@2.4.0` (`package.json`, `dist/{index,createMcpHandler-CadSHsnp,mcp-DbUPMDd5}.d.cts`, OAuth 2.1 RFC 9728 helpers)

---

## 1. Upstream `@orpc/mcp@2.0.0-beta.54` Source Audit (**source-inspected**)

### 1.1 Dependency Graph & Browser-Safety Disqualification
- `@orpc/mcp@2.0.0-beta.54/package.json` declares direct dependencies on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, `@orpc/client`, `@orpc/contract`, `@orpc/shared`, `@standard-server/core`, and peer dependency `@modelcontextprotocol/server >= 2.0.0`.
- Therefore `@netscript/contracts` (enforced server-free by `packages/contracts/tests/procedure-meta-independence_test.ts`) **MUST NOT** import `@orpc/mcp` or `@modelcontextprotocol/server`.
- Upstream `mcp.tool(incoming)` stores metadata at key `meta['~mcp/tool']` (deep-merging `annotations`, shallow-merging `name`, `title`, `description`, `icons`, `_meta`), with **no `enabled` boolean** and **no fail-closed default**.

### 1.2 `McpRegistrar` Mechanics & Default-Allow Hazard
- `McpMatcher.loadRoutes()` walks every procedure in `router`; omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and `deprecated: true` (**measured** in Probe M1).
- Tool name derivation: `mcpMeta?.name ?? openapiMeta?.operationId ?? path.join('_')`. Duplicate names throw `TypeError` during `register()` (**measured** in Probe M1).
- OpenAPI method annotation delta: `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true }`, `PUT`/`DELETE` → `{ idempotentHint: true }` (omits `destructiveHint: true` on `DELETE` and `destructiveHint: false` on `GET`/`HEAD`, so NetScript enriches those unless overridden in `mcpMeta({ annotations })`).
- Wire shapes: non-object inputs wrap/unwrap via `{ input }`, void inputs work (`{}`), non-object outputs return raw on `2026-07-28` and wrap as `{ result }` on `2025-11-25`, and `Date` / structured JSON serialize via `OpenAPIJsonSerializer` (**measured** in Probe M1).
- Header stripping: `McpRegistrar` builds `StandardRequest.headers` exclusively from `ctx.mcpReq._meta.{traceparent,tracestate,baggage}`. HTTP headers (`Authorization`, `Cookie`, etc.) are never forwarded automatically; initial context MUST be injected via `registrar.register(server, { context })`.
- Missing upstream guardrails (**measured** in Probes M2 & M4, **`D3=B`** upstream issue filed):
  - No output payload or post-`toCallToolResult` projected-wire byte cap (filed upstream as [`https://github.com/middleapi/orpc/issues/2592`](https://github.com/middleapi/orpc/issues/2592); **closed not planned 2026-12-05**: the maintainer pointed at wrapping `server.registerTool`, which Probe M7 proves on beta.54 + SDK 2.4.0; `measureActualMcpRepresentation` in `mcp-v2-probes.ts` is the reference byte formula).
  - Empty `AsyncIteratorObject` returns `last === undefined` → `{ content: [] }` → server-side output validation failure when an `outputSchema` is declared (corrected 2026-12-05: SDK `2.4.0` returns `isError: true` "Output validation error" on the server, so clients do not reject it; see `drift.md` D-22) (NetScript maps to explicit `ORPCError('TOOL_EMPTY_STREAM_RESULT')`); infinite iterators require `maxProgressEvents` + remaining-budget `TimeoutHandlerPlugin` + `SignalSyncHandlerPlugin` (`#2714`).
  - oRPC v2 does NOT deduplicate repeated middleware across leaf + router implementers (`inputSchemasLengthAtUse: 0` at router boundary).

---

## 2. Upstream `@modelcontextprotocol/server@2.4.0` HTTP, Era, & OAuth Audit (**source-inspected** & **measured**)

- **`createMcpHandler(factory, { responseMode, legacy, maxRequestBodySize, keepAliveMs, onerror })`**:
  - Serves `2026-07-28` stateless HTTP and `2025-11-25` legacy stateless Streamable HTTP from one shared factory (**measured** in Probe M3 & M6).
  - **2.4.0 meta key constants**: `PROTOCOL_VERSION_META_KEY = 'io.modelcontextprotocol/protocolVersion'` and `CLIENT_CAPABILITIES_META_KEY = 'io.modelcontextprotocol/clientCapabilities'` (imported cleanly by `mcp-v2-probes.ts`).
  - **Built-in OAuth 2.1 RFC 9728 helpers (`D5=B`)**: `buildOAuthProtectedResourceMetadata`, `getOAuthProtectedResourceMetadataUrl`, `oauthMetadataResponse`, `bearerAuthChallengeResponse`, `requireScopes`, and `McpServer.registerTool({ ..., scopeChallenge })` / `resolveScopeChallenge` (**measured** in Probe M6 with zero `plugins/auth` dependency).
  - **Critical Findings & NetScript Hardening (`D1=A`, `D2=A`, `D3=B`)**:
    - SSE `upgradeToSse()` settles `handler.fetch()` before/during tool execution (`auth-middleware.ts:178-180` premature revocation) → `RequestPrincipalScope` ownership transferred to MCP HTTP wrapper, ended once in `settleExchange()` across BOTH Deno abort modes (`#1701`, **measured** in M3/M4).
    - `2025-11-25` calls `request.clone()` → opaque per-exchange `AuthInfo` via `handler.fetch(req, { authInfo })` (`pipelineFallbackAuthCalls === 0`, **measured** in M3).
    - `handler.close()` misses legacy & pending `factory()`/`extensionsSettled()` calls (**tracked upstream at [`https://github.com/modelcontextprotocol/typescript-sdk/issues/3276`](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276)**) → NetScript owns `activeExchanges`, factory closing fence, `teardownGraceMs` hard shutdown on stalled `cancel()` (`35 ms` verified in M4), unified `start()` (`:744-775`) / `serve()` (`:782-801`, `service-listener.ts:131`) shutdown, and `stdio` closing fence.
    - **`D1=A`**: `buildServiceProcedureAuthConfig` (`service-pipeline-wiring.ts`) + `enforceProcedureAuth` (`procedure-auth.ts`) bind an MCP-ALS-scoped `isMcpAnonymousPath` accessor (`isMcpExchangeForService(serviceId)`) for Row 5 `authentication: 'none'` (`0` authn calls over MCP while non-MCP RPC/in-process callers on the exact same procedure path continue running authenticator, **measured** in M2).
    - **`D2=A`**: `service-cors.ts` (`isMcpPreflightTarget`) intersects service CORS origins with `mcp.allowedOrigins` on MCP preflight (`204` w/o `ACAO` for excluded MCP origins while non-MCP routes keep standard service CORS, **measured** in M3).

---

## 3. OTel & `@orpc/opentelemetry@2.0.0-beta.54` Audit (**source-inspected** & **measured**)

- **OTel compatibility (`D4=A` & [`middleapi/orpc#2593`](https://github.com/middleapi/orpc/issues/2593), fixed upstream in middleapi/orpc#2594 on 2026-12-05: the next release requires `api >=1.10.0` / `instrumentation >=0.302.0`, so the S5 statement below is superseded by [#2832](https://github.com/rickylabs/netscript/issues/2832))**: `@orpc/opentelemetry@2.0.0-beta.54` declares `@opentelemetry/api >=1.9.0` and `@opentelemetry/instrumentation >=0.203.0` (NOT `>=0.300.0`). Unpinned `deno eval` resolves `instrumentation` to `0.302.0`, failing on `1.9.1` (`middleapi/orpc#2593`), whereas NetScript's pinned `@opentelemetry/instrumentation@0.223.2` (`deno.json:269`) + `@opentelemetry/api@^1.9.1` (`deno.json:268`) + locked `@opentelemetry/core@^2.12.1` loads cleanly with **zero peer warnings** and avoids migrating ~20 OTel 2.x files across 8 packages/plugins (note `RFC 0013 Phase 2` `#2672` already swaps `@orpc/otel` → `@orpc/opentelemetry` in `packages/telemetry/src/orpc/tracing-plugin.ts` prior to S3). Slice S5 therefore adds `"@opentelemetry/core": "^2.12.1"` in root `deno.json` `catalog` + `packages/telemetry/package.json` + `deno.lock`.
- **`D4=A` Real W3C propagators + outer async-iterator `onFinish`**:
  - `@opentelemetry/core@2.12.1` (`W3CTraceContextPropagator` + `W3CBaggagePropagator`) pairs cleanly with `@opentelemetry/api@1.9.1` (`0` peer warnings) and tolerates malformed `%` baggage headers (`%E0%A4%A`, `%ZZ`) without throwing `URIError` (**measured** in M5).
  - Outer `routingInterceptors` wraps `next()` and `response.body` async iterator `onFinish`, ending `SpanKind.SERVER` `mcp.tools/call` strictly post-drain (`isRecording === true` across pulls/`finally`) while parenting inner `SpanKind.INTERNAL` oRPC child spans and detaching ALS across pulls + cleanup (**measured** in M5).

---

## 4. NetScript Codebase Seams & F-5/F-16 Surface Audit at `0b400469f` (**source-inspected** & **measured**)

| Package / Entrypoint | Archetype / Layer | Baseline Symbols / Dir Children | Planned Delta | F-5 / F-16 / JSR Compliance |
|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | Arch 1 — Contracts | 76 symbols; pkg dir `14`, `src/` `5` | **+0** exports (optional `mcp?: NetScriptMcpMeta` on `NetScriptProcedureMeta`) | **+0 delta**; `contracts/` stays `14/14` |
| `@netscript/contracts/mcp` *(new subpath `./src/mcp/mod.ts`)* | Arch 1 — Contracts | 0 | **+7** (2 runtime + 5 types) | **7 ≤ 20 F-5 PASS**; `src/` `5→6 ≤ 12`; `isolatedDeclarations` + `deno info` clean |
| `@netscript/service` (`mod.ts`) | Arch 4 — Service Bootstrap | 134 symbols; `src/` `11`, `src/builder/` `12` | **+0** exports (`withMcp`, `DefineServiceOptions.mcp`, `StartedService.mcp`, `RunningService.mcp` use `import type` from `src/mcp/types.ts`) | **+0 delta**; `B7` sync/async `ServiceMcpMount` (adapting `StreamProxyMount` at `src/mcp/mount.ts`: `src/builder/` stays `12/12`, `src/` `11→12 ≤ 12`, `src/mcp/` capped at `11 ≤ 12` via `src/mcp/http/`); disabled MCP loads `0` MCP modules; S4b `arch-debt.md` disposition (`sdk-in-process-transport-type-closure-451`) + `.llm/tools/run-deno-doc-lint.ts` JSON (`combinedExitCode === 0`, `entrypointExitCodes["./src/mcp/mod.ts"] === 0` with structural `createServiceMcpStdioServer`) |
| `@netscript/service/mcp` *(new subpath `./src/mcp/mod.ts`)* | Arch 4 — Service Runtime | 0 | Progressive `S3`: 11 → `S4b`: **16** → `S4c`: **18** (`7` runtime + `11` types) | **18 ≤ 20 F-5 PASS** (zero `private-type-ref` at S4b); `oauth` & `filterToolsForPrincipal` nest in `ServiceMcpOptions` |
| `@netscript/plugin` (`createPluginService`) | Arch 4 — Plugin Runtime | unchanged | **+0** (optional `mcp?: ServiceMcpMount` binding canonical nested `router` only) | Thin pass-through |
| `@netscript/telemetry/attributes` & `/orpc` | Arch 2 — Telemetry | 65 / 24 symbols; pkg dir `17`, `src/` `12`, `attributes/` `15`, `src/orpc/` `6` | **+0 / +0** | **+0 delta**; `src/` stays `12/12`, `attributes/` `15/15` |
| `@netscript/telemetry/mcp` *(new subpath `./src/orpc/mcp-mod.ts`)* | Arch 2 — Telemetry | 0 | **+6** (2 runtime + 4 types) | **6 ≤ 20 F-5 PASS** (`src/orpc/` `6→9 ≤ 12`); adds `@opentelemetry/core` in S5 on the OTel pins from [#2832](https://github.com/rickylabs/netscript/issues/2832) |
| `@netscript/mcp` | Arch 2 — Dev/CLI MCP | unchanged | **+0** (dev-time OpenAPI introspection only) | Preserves Layer 2 vs Layer 4 separation |
| `@netscript/ai` & `plugins/ai` | Arch 3/4 — AI Runtime | unchanged | Consumes `/api/mcp` via `plugin ai mcp add` | Zero breaking CLI changes (`docs/site/services-sdk/mcp.md` + `docs/site/ai/mcp.md`) |

### Relevant Existing Seam Citations (`0b400469f`)
- `packages/contracts/src/domain/procedure-meta.ts` & `packages/contracts/tests/procedure-meta-independence_test.ts` & `packages/contracts/deno.json:35` (`src/**/*.ts` in `publish.include`) — `NetScriptProcedureMeta` & server-free boundary.
- `packages/service/src/builder/service-pipeline-wiring.ts:45-152` (`buildServiceProcedureAuthConfig` & `buildServiceRpcContext`) & `packages/service/src/middleware/procedure-auth.ts:119-417` — `enforceProcedureAuth` + `D1=A` MCP-ALS-scoped `isMcpAnonymousPath` + `db`/`withContext` HTTP propagation seam.
- `packages/service/src/auth/contract/contract-policy.ts` (`ContractPolicyContract`) & `contract-authorizer.ts` (`createContractAuthorizer<TContract extends ContractPolicyContract>`) — `A1` strict typing seam.
- `packages/service/src/auth/scope-authorizer.ts` (`authorizeRequirements`) — conjunctive role/scope validation & static `filterToolsForPrincipal` alignment.
- `packages/service/src/builder/stream-proxy-mount.ts:40-58` — structural port-isolation pattern adapted by `B7` `ServiceMcpMount` (`packages/service/src/mcp/mount.ts`).
- `packages/service/src/middleware/service-cors.ts:83-105` — outermost Hono CORS middleware + `D2=A` `isMcpPreflightTarget` intersection seam.
- `packages/service/src/builder/service-builder-impl.ts:401-437,593,744-801`, `packages/service/src/builder/service-listener.ts:131`, `packages/service/src/runtime/started-service.ts:201-290`, & `packages/service/src/types.ts:48,98,419-435` — sync `build()`, unified `start()`/`serve()` shutdown, `StartedService`/`RunningService`, `ContextFactory`/`DbContext`, & `D3=B` `teardownGraceMs` seam.
- `packages/service/src/auth/auth-middleware.ts:48,178-180` — `DEFAULT_PROTECTED_PREFIXES = ['/api']`, `RequestPrincipalScope`.
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts:54-65` — Aspire `--service`, `--path /api/mcp`, `--auth` discovery fixture.
