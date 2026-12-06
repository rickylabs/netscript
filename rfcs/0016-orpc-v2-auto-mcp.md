---
rfc: 0016
title: oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)
status: Accepted
authors: ["@rickylabs"]
created: 2026-11-29
tracking-issue: https://github.com/rickylabs/netscript/issues/2712
target-milestone: 0.0.11
---

# oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)

> **Status: Accepted 2026-12-06 (`rfc: 0016`, Owner-Ratified `D1=A, D2=A, D3=B, D4=A, D5=B`; `D3` and `D4` amended 2026-12-05).** Tracking issue [#2712](https://github.com/rickylabs/netscript/issues/2712) tracks child implementation slices. Every statement about current NetScript or upstream behavior below is tagged as **source-inspected** (against `origin/main` `0b400469f` with Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`, `@opentelemetry/core@^2.12.1` locked in `deno.lock`, and `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`, `@modelcontextprotocol/server@2.4.0`) or **measured** (from the standalone empirical probe suite in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts) [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts), and [mcp-register-tool-cap-probe.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts), executed with `--no-lock --no-config` and zero workspace edits); target architecture and phased delivery steps are tagged as **derived**. Companion RFCs: [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`), [RFC 0017](./0017-fresh3-unified-web-runtime.md), and [RFC 0019](./0019-drizzle-v1-database-architecture.md). **Release gate constraint:** `0.1.0` runtime activation does **not** land on `main` until **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** land. The final `CallToolResult` size caps are NetScript code (§5), so no upstream fix gates `main`.
>
> **Ratified Owner Design Decisions (`D1`–`D5`):**
> - **`D1 = Option A` (Row 5 authn-only `authentication: 'none'`, MCP-ALS-scoped):** `buildServiceProcedureAuthConfig` (`service-pipeline-wiring.ts`) and `enforceProcedureAuth` (`procedure-auth.ts`) bind an MCP-scoped `mcpAnonymousPaths` accessor gated strictly by active MCP ALS exchange scope (`isMcpExchangeForService(serviceId)`) so public MCP tools execute with **`0` authenticator calls** on Row 5 (`withAuthn` without `withAuthz`), while HTTP RPC and in-process callers on the exact same procedure paths continue invoking normal authentication.
> - **`D2 = Option A` (Scoped MCP CORS preflight):** `service-cors.ts` (`isMcpPreflightTarget`) intersects service CORS origins with `mount.options.allowedOrigins` on MCP preflight so origins excluded by `mcp.allowedOrigins` receive `204` **without** `Access-Control-Allow-Origin` on `OPTIONS` (matching `POST` `403`), while non-MCP routes retain standard service CORS.
> - **`D3 = Option B` (Single combined exchange deadline + NetScript-owned result caps):** One shared end-to-end `exchangeController` deadline (`timeoutMs` from HTTP admission/body read [`504`, noting `408` HTTP convention] through authn and unary execution; rescheduled on that SAME timer to `exchangeStartedAt + streamingTimeoutMs` for streaming tools) feeds remaining budget into `teardownGraceMs` hard shutdown. Single-pass binary/depth/progress-count/error/empty-stream guards live in `output-guard.ts`. **Amended 2026-12-05:** the final `B5` size caps are NetScript code, not an upstream dependency. `@orpc/mcp` declined a wire-size option ([middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592), closed not planned) and pointed at wrapping `server.registerTool`; NetScript installs that wrapper before `registrar.register(server)` and measures the final `CallToolResult` with one `JSON.stringify` (Probe M7). Nothing re-runs `OpenAPIJsonSerializer`. The SDK shutdown gap is filed at [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276) (runtime-confirmed on `2.4.0`; not a blocker, because S4c fences pending factories itself).
> - **`D4 = Option A` (`@opentelemetry/core` propagators, streaming `onFinish` spans, structural `ServiceMcpMount` seam, S2 shadow fix):** Real `W3CTraceContextPropagator` + `W3CBaggagePropagator` from `@opentelemetry/core` handle malformed `%` headers gracefully (measured on today's OTel 2.x pins: `core@2.12.1`, `api@1.9.1`, `instrumentation@0.223.2`). **Amended 2026-12-05:** upstream fixed [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593) in middleapi/orpc#2594, so the next `@orpc/opentelemetry` requires `@opentelemetry/api >=1.10.0` and `@opentelemetry/instrumentation >=0.302.0`; the workspace moves to those pins in [#2832](https://github.com/rickylabs/netscript/issues/2832) before S5, and S5's `@opentelemetry/core` entry follows the same OTel line; single outer `routingInterceptors` wrapper ends `SpanKind.SERVER` strictly in async-iterator `onFinish`; `ServiceMcpMount` adapts `StreamProxyMount`'s port-isolation pattern with sync `validateSync` + async `bindRuntime` (`+0` on `service/mod.ts`); S2 resolves against `chore/orpc-v2-shadow`'s catalog; `A1` uses `ContractPolicyContract`.
> - **`D5 = Option B` (OAuth 2.1 RFC 9728 + `insufficient_scope` + static `filterToolsForPrincipal` in `0.1.0`):** Nested inside `ServiceMcpOptions` (`@netscript/service/mcp` stays `18 ≤ 20` exports, zero `plugins/auth` dependency), using `@modelcontextprotocol/server@2.4.0` OAuth helpers + pure static side-effect-free `filterToolsForPrincipal` (`0` fallback authz calls).

---

## Summary

oRPC v2 ships `@orpc/mcp`, a first-party adapter (`McpRegistrar`) that projects oRPC routers directly onto `@modelcontextprotocol/server@2.x` (`McpServer`) with JSON Schema derivation, OpenAPI metadata fallback, `AsyncIteratorObject` progress notifications, cancellation propagation, and W3C `traceparent` forwarding. However, adopting raw `@orpc/mcp` directly inside NetScript exposes **seven empirically verified hazards** (**source-inspected** & **measured** against `@orpc/mcp@2.0.0-beta.54` and `@modelcontextprotocol/server@2.4.0` on Deno `2.9.8`): (1) `McpRegistrar` is **default-allow**, exposing every router procedure—including `access: { audience: 'internal' }` and unmarked routes—unless filtered, and reading `meta['~mcp/tool']` directly so a trailing `mcp.tool(...)` overrides NetScript metadata unless projected through an authoritative seam; (2) `@orpc/mcp` imports `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe, server-free invariant; (3) Hono's `createAuthnMiddleware` `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` before or during SSE tool execution, `createMcpHandler` clones `Request` before its `2025-11-25` legacy fallback (breaking `WeakMap<Request>`), `withAuthn`-only (`contractAuth: undefined`) calls authenticators even on `authentication: 'none'`, and naive mount-level HTTP authorization would trigger RFC 0012's `httpAuthzVerified` fast paths in `procedure-auth.ts:144-155`; (4) SDK `2.4.0`'s `handler.close()` still closes only started modern `inflight` instances—missing legacy `2025-11-25` exchanges and requests still awaiting `factory()` or `extensionsSettled()` ([typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276))—`serve()` uses a separate listener path (`service-builder-impl.ts`), and `TimeoutHandlerPlugin` alone does not abort stalled body reads, non-cooperative unary promises, stalled binary stream reads, or stalled `stream.cancel()` teardown; (5) `McpRegistrar` has no payload or wire-size ceiling (upstream declined an adapter option in [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) and pointed at wrapping `server.registerTool`, which NetScript does), sends the spec-mandated JSON text copy next to `structuredContent`, embeds arbitrary `Blob`/`ReadableStream` values on success and error, and does not bound infinite pub-sub iterators; (6) upstream `METHOD_ANNOTATIONS` omits `destructiveHint` on `DELETE` and `GET`; and (7) `@orpc/opentelemetry@2.0.0-beta.54` calls `startSpan` with `options = undefined` (`SpanKind.INTERNAL`), orders plugins via topological `before`/`after` (not numeric `order`), and declares `@opentelemetry/instrumentation >= 0.203.0`, whose unpinned consumer resolution (`0.302.0`) crashes ESM load on `@opentelemetry/api@1.9.1`. Upstream fixed that range ([middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593), fixed in middleapi/orpc#2594) by requiring `@opentelemetry/api >=1.10.0` and `@opentelemetry/instrumentation >=0.302.0`, so NetScript moves its OTel pins first ([#2832](https://github.com/rickylabs/netscript/issues/2832)).

This RFC specifies a **fail-closed, contract-driven, router-native MCP surface** with **zero F-5 symbol growth on every existing entrypoint** and **zero F-16 folder growth on every existing directory** (**derived**): browser-safe `@netscript/contracts/mcp` (`7` symbols ≤ 20, mapped at `./src/mcp/mod.ts`; `+0` on `contracts/mod.ts`); `@netscript/service/mcp` (`18` symbols ≤ 20; **`+0` on `service/mod.ts`** via pure-type `packages/service/src/mcp/types.ts` verified passing full-export-map `deno doc --lint` and `deno publish --dry-run`) exporting `createMcpMount(...)` (returning structural `ServiceMcpMount` adapting `StreamProxyMount`'s port-isolation pattern with sync `validateSync` + async `bindRuntime` + Hono-injected `handleHttp`, living at `packages/service/src/mcp/mount.ts` so `src/builder/` stays `12/12`) passed into `ServiceBuilder.withMcp(mount)` / `defineService({ mcp })` / `createPluginService({ mcp })` (so services with MCP disabled load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules); strict binding to the single RFC 0012 policy-wrapped canonical nested router with distinct mount deferral (`runWithHttpMcpDeferred`, never `httpAuthzVerified`), MCP-ALS-scoped `mcpAnonymousPaths` for Row 5 public tools (`D1=A`), scoped MCP CORS preflight intersection (`D2=A`), single combined end-to-end exchange deadline + `teardownGraceMs` hard shutdown + NetScript-owned final `CallToolResult` caps via a `server.registerTool` wrapper (`D3=B`, amended), OAuth 2.1 RFC 9728 metadata + `401`/`403` `insufficient_scope` challenges + pure static `filterToolsForPrincipal` (`D5=B`), unified shutdown across `start()`, `serve()`, HTTP SSE, stdio, and in-memory bridges, explicit `db` + `withContext` handler context propagation (`B7`), single-pass binary/depth/progress/error output bounds (zero double-encoding), and explicit `SpanKind.SERVER` OTel telemetry on `@netscript/telemetry/mcp` (`6` symbols ≤ 20, mapped at `./src/orpc/mcp-mod.ts`; `+0` on `attributes.ts` and `orpc.ts`) with `@opentelemetry/core` W3C propagators (on the OTel pins from [#2832](https://github.com/rickylabs/netscript/issues/2832)) and async-iterator `onFinish` completion (`D4=A`). Additive `0.0.11` metadata and telemetry constants land first, shadow-branch verification runs on `chore/orpc-v2-shadow`, and runtime execution ships in `0.1.0` alongside **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.

---

## Motivation

### Why router-native MCP exposure matters (**source-inspected**)

NetScript services already define strongly typed, schema-validated, contract-authorized oRPC procedures (`@netscript/contracts` + `@netscript/service`), and NetScript already ships two complementary MCP capabilities:

1. **Dev-time introspection (`@netscript/mcp`, `#1126`):** `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts` fetches live `/api/openapi.json` documents out-of-band so coding agents can inspect running services without modifying service code. Execution (`invoke_service_operation`, `#1139`) is intentionally F2-gated for dev-time exploration.
2. **Runtime AI MCP client & Aspire service discovery (`@netscript/ai/mcp`, `plugins/ai`, PR `#2590`):** `@netscript/ai/mcp` consumes remote Streamable HTTP MCP servers via `StreamableHttpMcpTransport`, and `plugins/ai` (`plugin ai mcp add <id> --service <name> --path <path> --auth <ENV>`) discovers first-party NetScript services through Aspire environment variables.

What is missing is the **service-side runtime producer**: exposing a NetScript service's domain operations to runtime AI agents or external MCP clients currently requires hand-writing a separate `McpServer`, duplicating Zod schemas, manually wiring authn/authz/quotas, and re-implementing error masking, progress notifications, cancellation, and tracing—drifting away from the oRPC contract.

### Why raw `@orpc/mcp` cannot be dropped in unguarded (**source-inspected** & **measured**)

Source inspection of `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`, and `@modelcontextprotocol/server@2.4.0`, backed by standalone probes (`Probes M1–M6` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts), plus `Probe M7` for the result-cap wrapper in [mcp-register-tool-cap-probe.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts)) and a browser-lib `isolatedDeclarations` check ([mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts)), exposes seven concrete pitfalls:

1. **Default-allow exposure & raw `~mcp/tool` drift (`registrar.js:79,145-153`, source-inspected & measured in Probe M1):** Omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and deprecated operations. Moreover, `McpRegistrar` reads `meta['~mcp/tool']`, so a trailing `.meta(mcp.tool({ name: 'other' }))` after `mcpMeta(...)` alters the registered tool name unless NetScript projects `meta['mcp']` authoritatively before registration.
2. **Contract layer contamination (`@orpc/mcp/package.json`, source-inspected):** `@orpc/mcp` depends on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe boundary.
3. **HTTP authn, legacy `request.clone()`, and RFC 0012 `httpAuthzVerified` bypass hazards (`index.mjs:95,136,1173`, `auth-middleware.ts:178-180`, `procedure-auth.ts:144-155,339-417`, source-inspected & measured in Probe M3):**
   - `createMcpHandler` settles SSE `Response`s *before* or *during* tool execution, so Hono's `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` prematurely.
   - `classifyEntryRequest` calls `request.clone()` before invoking `serveLegacyRoute`, breaking `WeakMap<Request>` identity on every `2025-11-25` call.
   - `enforceProcedureAuth` fast-paths overlay unmarked leaves, non-contract authz, and unindexed leaves whenever `isHttpAuthzVerifiedForService` is `true`, and rejects non-contract authz (`hasNonContractAuthz`) or unmarked overlay leaves when `httpAuthzVerified` is `false`.
4. **Incomplete upstream shutdown, separate `serve()` listener path, & non-cooperative deadlines (`createMcpHandler.ts`, `service-builder-impl.ts`, `timeout.js:10-61`, source-inspected & measured in Probes M3 & M4):** SDK `2.4.0`'s `handler.close()` tracks only started modern `inflight` exchanges—missing legacy `2025-11-25` exchanges and requests awaiting `factory()` or `extensionsSettled()` ([typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276), runtime-confirmed on `2.4.0`); `ServiceBuilder.serve()` bypasses `startServiceLifecycle`; and `TimeoutHandlerPlugin` alone does not abort stalled HTTP request body reads, non-cooperative unary promises, stalled binary stream reads, or stalled `stream.cancel()` teardown.
5. **No result-size limits in the adapter (`registrar.ts:210-558`, source-inspected & measured in Probes M2, M4 & M7):** `McpRegistrar` enforces no payload or wire-size limit and calls `toCallToolResult` after interceptors return, so the final size can only be checked around the tool callback. The `@orpc/mcp` maintainer named that seam (`server.registerTool`) when declining an adapter option ([middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592), closed not planned). The adapter buffers top-level `ReadableStream`s via `new Response(stream).blob()` (one MCP result is one JSON message, so binary output has to be bounded in the procedure), embeds nested `Blob`s on success and error, allows arbitrarily large defined-error `message`s even without `data`, and loops forever on infinite pub-sub iterators. The JSON text copy in `content[0].text` next to `structuredContent` is required by the MCP spec for older clients, so NetScript budgets for it rather than removing it. A zero-yield `AsyncIteratorObject` on a tool with an `outputSchema` already ends as the SDK's server-side `isError` "Output validation error" result; NetScript only maps it to a clearer `TOOL_EMPTY_STREAM_RESULT`.
6. **OpenAPI annotation delta (`registrar.ts:17-23`, source-inspected & measured in Probe M1):** `METHOD_ANNOTATIONS` omits `destructiveHint: true` for `DELETE` and `destructiveHint: false` for `GET`/`HEAD`.
7. **OTel `SpanKind`, plugin ordering, & OTel peer floor (`package.json`, `tracer.js:56`, `plugin.js:6-36`, measured in Probe M5):** `@orpc/opentelemetry@2.0.0-beta.54` starts spans with `options = undefined` (`SpanKind.INTERNAL`), oRPC v2 `sortPlugins` uses topological `before`/`after` (not numeric `order`), and its `package.json` declares `@opentelemetry/instrumentation >= 0.203.0`: when resolved unpinned on `@opentelemetry/api@1.9.1`, Deno selects `0.302.0` (`peer @opentelemetry/api@>=1.10.0 <1.11.0`, crashing ESM load), whereas pinning `@opentelemetry/instrumentation@0.223.2` + `@opentelemetry/core@2.12.1` + `@opentelemetry/api@1.9.1` (matching NetScript's lockfile) loads cleanly with zero peer warnings. Upstream fixed that range ([middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593), fixed in middleapi/orpc#2594): the next release requires `@opentelemetry/api >=1.10.0` and `@opentelemetry/instrumentation >=0.302.0` (Node `>=22.15`), so NetScript moves its OTel pins first ([#2832](https://github.com/rickylabs/netscript/issues/2832)).

---

## Guide-level explanation

> **Derived design.** All service builder and preset call shapes below match current `origin/main` (`0b400469f`): `ServiceBuilder.withAuthz({ authorizer })`, flat `ServiceBuilder.withProcedureRateLimit({ limit, windowMs, store })`, `defineService(..., { auth: { authn, authz } })`, `createContractAuthorizer(contract)` (`ContractPolicyContract`), and `plugins/ai` Aspire `--auth` discovery (`plugins/ai/src/cli/mcp-discovery-runtime.test.ts:54-65`). Contract helper phased prerequisites are labeled explicitly (`accessMeta` arrives in RFC 0013 Phase 0b / `0.0.11`; `routeMeta` arrives in RFC 0013 Phase 2 / `0.1.0`; `mcpMeta` lands in S1 / `0.0.11`).

### 1. Opting procedures into MCP via `@netscript/contracts/mcp` (fail-closed)

**Phase 0 (`0.0.11`, additive on `@orpc/*@^1.16.6` — uses RFC 0013 Phase 0b `accessMeta` and retains `.route(...)`):**

```ts
import { accessMeta, baseContract } from '@netscript/contracts'; // accessMeta: RFC 0013 Phase 0b (0.0.11)
import { mcpMeta } from '@netscript/contracts/mcp';              // S1 (0.0.11)
import { z } from 'zod';

export const ordersContract = {
  get: baseContract
    .route({ method: 'GET', path: '/orders/{id}', summary: 'Fetch an order by ID' })
    .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
    .meta(mcpMeta({ enabled: true }))
    .input(z.object({ id: z.string().min(1) }))
    .output(z.object({ id: z.string(), status: z.string(), totalMinor: z.number().int() })),

  // Not marked with mcpMeta({ enabled: true }) -> NEVER exposed over MCP.
  reconcileInternal: baseContract
    .route({ method: 'POST', path: '/internal/reconcile' })
    .meta(accessMeta({ audience: 'internal' }))
    .output(z.object({ reconciled: z.boolean() })),
};
```

**Phase 2 (`0.1.0`, oRPC v2 GA — uses RFC 0013 Phase 2 `routeMeta` with zero edits to `mcpMeta(...)` calls):**

```ts
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts'; // routeMeta: RFC 0013 Phase 2 (0.1.0)
import { mcpMeta } from '@netscript/contracts/mcp';
import { eventIterator } from '@orpc/contract';
import { z } from 'zod';

export const ordersContract = {
  get: baseContract
    .meta(routeMeta({ method: 'GET', path: '/orders/{id}', summary: 'Fetch an order by ID' }))
    .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
    .meta(mcpMeta({ enabled: true, maxResultBytes: 32_768 }))
    .input(z.object({ id: z.string().min(1) }))
    .output(z.object({ id: z.string(), status: z.string(), totalMinor: z.number().int() })),

  exportReport: baseContract
    .meta(routeMeta({ method: 'POST', path: '/orders/report', summary: 'Generate an order report' }))
    .meta(accessMeta({ authentication: 'required', authorization: { scopes: ['orders:read'] } }))
    .meta(mcpMeta({ enabled: true, name: 'export_order_report', maxProgressEvents: 20 }))
    .input(z.object({ month: z.string() }))
    .output(eventIterator(z.object({ pct: z.number(), url: z.string().optional() }))),
};
```

### 2. Exposing MCP from a NetScript service (`0.1.0`)

Pass `createMcpMount(...)` from `@netscript/service/mcp` into `ServiceBuilder.withMcp(...)`, `defineService({ mcp })`, or `createPluginService({ mcp })`. Services that do not import `@netscript/service/mcp` never load `@orpc/mcp` or `@modelcontextprotocol/server`:

```ts
import {
  createService,
  type AuthenticatorPort,
  type ContractPolicyContract,
  type ServiceRouter,
} from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: ContractPolicyContract;
declare const ordersRouter: ServiceRouter;

const service = await createService(ordersRouter, { name: 'orders', version: '1.0.0' })
  .withCors({ origin: ['https://app.acme.example'], credentials: true })
  .withLogger()
  .withAuthn({ authenticator })
  .withAuthz({ authorizer: createContractAuthorizer(ordersContract) })
  .withProcedureRateLimit({
    limit: 60,
    windowMs: 60_000,
    store: createMemoryRateLimitStore(),
  })
  .withRPC()
  .withOpenAPI({ title: 'Orders API' })
  .withMcp(
    createMcpMount({
      // Default path is '/api/mcp' (inside DEFAULT_PROTECTED_PREFIXES = ['/api']).
      // Default authMode is 'service-default' (HTTP-edge authn + RFC 0012 per-tool authz/quotas).
      allowedHosts: ['localhost', '127.0.0.1', 'orders.acme.example'],
      allowedOrigins: ['https://app.acme.example'],
      oauth: {
        resourceServerUrl: new URL('https://orders.acme.example/api/mcp'),
        oauthMetadata: { issuer: 'https://auth.acme.example' },
      },
      filterToolsForPrincipal: true,
      maxResultBytes: 65_536,
      maxWireResultBytes: 163_840,
      streamingTimeoutMs: 120_000,
    }),
  )
  .withHealth()
  .serve({ port: 3001 });
```

Declarative preset (`defineService` using `ServiceGuardedAuthPolicy` `{ authn, authz }`):

```ts
import {
  defineService,
  type AuthenticatorPort,
  type ContractPolicyContract,
  type ServiceRouter,
} from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: ContractPolicyContract;
declare const ordersRouter: ServiceRouter;

const service = await defineService(ordersRouter, {
  name: 'orders',
  auth: {
    authn: { authenticator },
    authz: { authorizer: createContractAuthorizer(ordersContract) },
  },
  mcp: createMcpMount({
    allowedHosts: ['localhost', '127.0.0.1', 'orders.acme.example'],
  }),
});
```

### 3. Non-HTTP stdio / in-process MCP server (`@netscript/service/mcp`)

Start the service non-listening (`service.start()` from RFC 0012) and bind stdio or an in-memory bridge directly to the `StartedService` handle:

```ts
import {
  createService,
  type AuthenticatorPort,
  type ContractPolicyContract,
  type ServiceRouter,
} from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount, createServiceMcpStdioServer } from '@netscript/service/mcp';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: ContractPolicyContract;
declare const ordersRouter: ServiceRouter;

const started = await createService(ordersRouter, { name: 'orders' })
  .withAuthn({ authenticator })
  .withAuthz({ authorizer: createContractAuthorizer(ordersContract) })
  .withMcp(createMcpMount({ transport: 'none' }))
  .start();

const stdio = await createServiceMcpStdioServer(started, {
  credentials: () => ({ authorization: `Bearer ${Deno.env.get('ORDERS_MCP_TOKEN') ?? ''}` }),
});
```

### 4. Consuming the service from NetScript AI agents (`plugins/ai` + `@netscript/ai/mcp`)

```bash
netscript plugin ai mcp add orders --service orders --path /api/mcp --auth ORDERS_MCP_TOKEN
```

*(Ensure the service's `allowedHosts` includes the Aspire-resolved hostname or `localhost`/`127.0.0.1` for local development.)*

---

## Reference-level explanation

### §1. Browser-safe contract metadata (`@netscript/contracts/mcp`)

#### 1.1 Dependency invariant & F-5/F-16 entrypoint placement (**source-inspected** & **derived**)
- `packages/contracts/mod.ts` currently exports **76** symbols (**measured** via `deno doc --json`), exceeding Doctrine F-5's 20-symbol cap, and `packages/contracts/` already has **14** children (above Doctrine F-16's 12-child soft cap). MCP metadata therefore lives on a dedicated subpath **`@netscript/contracts/mcp`** mapped in `packages/contracts/deno.json` (`"./mcp": "./src/mcp/mod.ts"`, already covered by `publish.include` `"src/**/*.ts"` at `packages/contracts/deno.json:35`), exporting **7 total symbols (≤ 20)** while adding **`+0` exports** to `packages/contracts/mod.ts` and **`+0` root children** to `packages/contracts/` (`14 → 14`; `packages/contracts/src/` grows `5 → 6 ≤ 12`). Only optional `readonly mcp?: NetScriptMcpMeta` is added inside existing `NetScriptProcedureMeta` in `packages/contracts/src/domain/procedure-meta.ts`.
- `@netscript/contracts/mcp` imports **zero** server/runtime packages (`@orpc/mcp`, `@orpc/server`, `@orpc/openapi`, `@modelcontextprotocol/server`, `node:*`, or `Deno.*`), verified in [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts) under `strict: true`, `isolatedDeclarations: true`, browser `lib: ["esnext", "dom"]`, and `deno info` (`BROWSER_GRAPH_CLEAN_OK`).

#### 1.2 Locked public signatures (**derived**, zero vendor types)

```ts
export interface NetScriptMcpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/** Optional MCP icon descriptor (URLs restricted to `https:` or `data:image/*`; never `javascript:`). */
export interface NetScriptMcpIcon {
  readonly src: string;
  readonly mimeType?: string;
  readonly sizes?: readonly string[];
}

export interface NetScriptMcpMeta {
  readonly enabled: boolean;
  readonly name?: string;
  readonly title?: string;
  readonly description?: string;
  readonly annotations?: NetScriptMcpToolAnnotations;
  readonly icons?: readonly NetScriptMcpIcon[];
  readonly _meta?: Readonly<Record<string, unknown>>;
  readonly maxResultBytes?: number;
  readonly maxProgressEvents?: number;
  readonly allowDeprecated?: boolean;
}

export interface NetScriptMcpProcedureCarrier {
  readonly '~orpc': { readonly meta?: Readonly<Record<string, unknown>> };
}

export interface NetScriptMcpMetaPlugin {
  readonly name: 'mcp';
  init(meta: Readonly<Record<string, unknown>>): Record<string, unknown>;
}

// Phase 0 (0.0.11, @orpc/contract@^1.16.6):
export function mcpMeta(incoming: NetScriptMcpMeta): { readonly mcp: NetScriptMcpMeta };
// Phase 2 (0.1.0, @orpc/contract@^2.0.0):
export function mcpMeta(incoming: NetScriptMcpMeta): NetScriptMcpMetaPlugin;
// Both 0.0.11 and 0.1.0:
export function getMcpMeta(procedure: NetScriptMcpProcedureCarrier): NetScriptMcpMeta | undefined;
```

#### 1.3 Identical replace semantics & authoritative projection seam (**measured** in Probe M1, **derived**)
- **Replace semantics (identical across `0.0.11` & `0.1.0`):** A subsequent `.meta(mcpMeta(next))` replaces `meta['mcp']` wholesale (clearing omitted `maxResultBytes`, `maxProgressEvents`, `allowDeprecated`, `annotations`, `icons`, `_meta`) and deletes `meta['~mcp/tool']` when `enabled: false`.
- **Complete 6-field dual-write in `0.1.0`:** When `enabled === true`, `mcpMeta` writes `name`, `title`, `description`, `annotations`, `icons`, and `_meta` to `meta['~mcp/tool']`. Build-time validation rejects icon URIs outside `https:`/`data:image/` (`MCP_INVALID_ICON_URI`) and non-JSON-serializable `_meta`. Both `icons` and `_meta` are public catalog metadata and MUST NOT carry secrets or tenant-private values.
- **Authoritative projection seam (`projectAuthoritativeMcpRouter`, proved for BOTH orders in Probe M1):** Because `McpRegistrar` reads `meta['~mcp/tool']` directly (`registrar.js:79`), a trailing `.meta(mcp.tool({ name: 'other' }))` after `.meta(mcpMeta({ enabled: true, name: 'ns_name' }))` would otherwise overwrite `~mcp/tool.name`. NetScript's registrar therefore transforms the wrapped router through `projectAuthoritativeMcpRouter` **once** before validation, collision detection, `McpRegistrar` registration, `tools/list`, and `tools/call` dispatch—cloning each `Procedure` (and wrapping `Lazy` branches) with `meta['~mcp/tool']` derived strictly from `meta['mcp']` plus NetScript-enriched OpenAPI annotations (and deleting `~mcp/tool` whenever `meta.mcp?.enabled !== true`). Probe M1 verifies **both** `.meta(mcp.tool(...)).meta(mcpMeta(...))` AND `.meta(mcpMeta(...)).meta(mcp.tool(...))` register and execute solely under NetScript's authoritative name (`ns_order_a` & `ns_order_b`) while bare `mcp.tool(...)` is denied fail-closed.

---

### §2. Policy-wrapped router binding, exact authorizer matrix, and fail-closed filter

#### 2.1 Single validated, policy-wrapped canonical router (**source-inspected** & **derived**)
- `McpRegistrar` binds **exclusively** to the projected view of the single canonical nested `wrappedRouter` produced by `wrapRouterWithProcedurePipeline` (`packages/service/src/middleware/procedure-pipeline.ts:97`) inside `ServiceBuilder`—never an unwrapped raw router and never a plugin service's flat `rpcRouter` (`packages/plugin/src/service/presentation/create-plugin-service.ts:198-200`).
- **Distinct mount-level deferral (`packages/service/src/middleware/procedure-auth.ts:144-155`, source-inspected):** Hono's `createAuthzMiddleware` MUST **never** call `runWithHttpAuthzVerified` or `runWithHttpAuthnExempt` on `/api/mcp`. Instead it calls a distinct package-private `runWithHttpMcpDeferred(c, serviceId, next)` marker so `isHttpAuthzVerifiedForService(c, serviceId)` is ALWAYS `false` inside `enforceProcedureAuth`, guaranteeing every `tools/call` runs full RFC 0012 procedure authz + `withProcedureRateLimit` **strictly once** across both HTTP and non-HTTP transports (**measured** in Probe M2).

#### 2.2 Complete 6-row authorizer admission matrix (100% aligned with `procedure-auth.ts:339-417`)

Every exposed leaf's `access` metadata is compiled through NetScript's single bound contract-policy compiler (`packages/service/src/auth/contract/contract-procedure-index.ts`) keyed by exact canonical dot-joined procedure path (`canonicalPath.join('.')`). Admission matches the actual dispatch branches in `packages/service/src/middleware/procedure-auth.ts:339-417` verbatim—**no admitted row relies on a non-existent dispatch branch**:

| Service Auth Posture | HTTP Edge on `mcpPath` | Build / Prepare Admission Rule (`mcpMeta({ enabled: true })` leaves) | Actual Dispatch in `enforceProcedureAuth` (`procedure-auth.ts:339-417`) |
|---|---|---|---|
| **1. Strict `createContractAuthorizer` (no fallback)** | `'service-default'` authenticates at edge; `createAuthzMiddleware` calls `runWithHttpMcpDeferred` | Every opted-in leaf MUST be indexed (`policyKnownInContract === true`) with explicit `access` (`authentication: 'none' \| 'required'`, `audience !== 'internal'`, `authentication !== 'optional'`). Unindexed or unmarked leaves throw `MCP_UNDECLARED_ACCESS_POLICY`. | `policy` matched in `policiesByPath` (`lines 130-134, 420-478`) → 1× contract authz + 1× quota. |
| **2. Strict `createContractAuthorizer` + `ProcedureAuthorizerPort` fallback** | Same as #1 | Every opted-in leaf MUST be indexed (`policyKnownInContract === true`, matching `line 367`). Marked leaves use contract policy; indexed unmarked leaves require `isProcedureAuthorizerPort(fallback)` (path-only `MatchAwareAuthorizerPort` rejected with `MCP_NON_PROCEDURE_FALLBACK`; unindexed leaves rejected with `MCP_UNDECLARED_ACCESS_POLICY`). `internal` & `optional` hard-rejected. | Marked: `lines 420-478`. Indexed unmarked: `lines 366-402` invokes `fallback.authorizeProcedure({ principal, procedurePath })` 1× + 1× quota. |
| **3. `createContractOverlayAuthorizer`** | Same as #1 | **Fail-closed:** every opted-in leaf MUST be indexed (`policyKnownInContract === true`) AND declare explicit `access` (`policy !== undefined`). ALL unmarked overlay leaves throw `MCP_OVERLAY_UNMARKED_FORBIDDEN` (matching `line 368`, which has no overlay procedure-fallback branch!). | `policy` matched (`lines 130-134, 420-478`) → 1× contract authz (never bypassed by `httpAuthzVerified`) + 1× quota. |
| **4. Non-contract `withAuthz({ authorizer })`** (no `.bind()`) | Rejected at `build()` | **Unconditionally rejected at `build()` (`MCP_NON_CONTRACT_AUTHZ_UNSUPPORTED`)**, matching `lines 341-355` where `hasNonContractAuthz` fails closed with `403 authz.path-authz-unsupported` whenever `httpAuthzVerified === false`. Callers must use `createContractAuthorizer` or `createContractOverlayAuthorizer` (with explicit `access`). | Unreachable (rejected at `build()`). |
| **5. Authn-only (`withAuthn`, no `withAuthz`, D1=A)** | `'service-default'` authenticates at edge; `'per-procedure'` per credential/tool | Admitted only if every opted-in leaf declares `access.authentication: 'none' \| 'required'`, declares **no** `authorization.scopes`/`roles` (else throws `MCP_SCOPES_WITHOUT_AUTHZ`), and has `audience !== 'internal'`. During `validateSync()` / `bindRuntime()`, admitted `authentication: 'none'` canonical procedure keys populate an MCP-scoped accessor (`isMcpAnonymousPath`) passed into `buildServiceProcedureAuthConfig()` (`service-pipeline-wiring.ts`), updated live when lazy branches resolve. | `enforceProcedureAuth` (`procedure-auth.ts:129-134`): checks `isMcpExchangeForService(config.serviceId) && config.isMcpAnonymousPath?.(procedureKey) === true` alongside `policy?.authentication === 'none'` so public MCP tools skip authentication (`0` authenticator calls, **measured** in Probe M2!), while **HTTP RPC and in-process callers on the exact same path continue running authenticator** and protected leaves verify principal + 1× quota (`contractAuth: undefined`, `hasNonContractAuthz: false`). |
| **6. Explicitly public (`auth: { public: true, reason }`)** | Anonymous HTTP (Host/Origin/body limits active) | Every opted-in leaf MUST omit auth requirements or declare `access: { authentication: 'none' }`; any leaf requiring auth, scopes, roles, or `audience: 'internal'` throws `MCP_REQUIRES_AUTHN`. | `line 125` allows public execution + 1× `withProcedureRateLimit` if configured. |

#### 2.3 Validation timing & fail-closed filter (**derived**, verified in Probes M1 & M2)
- **Synchronous `build()` (`mount.validateSync`):** Runs inside `ServiceBuilder.build()` *before* `installAuth()`/`pipelineConfig()`, walking eager router branches (`traverseContractProcedures`), validating §2.2 rules + icon URIs + tool-name collisions + route overlaps (`MCP_ROUTE_OVERLAP`) + prod `Host` policy (`MCP_ALLOWED_HOSTS_REQUIRED`), returning `{ mcpAnonymousPaths, isMcpAnonymousPath }` backed by a live set (before `buildServiceProcedureAuthConfig` runs!), and noting any `Lazy` branches.
- **`async start()` / `async serve()` (`mount.bindRuntime`):** Eagerly resolves all `Lazy` branches through `projectAuthoritativeMcpRouter`, validates every resolved leaf against §2.2, updates the live `mcpAnonymousPaths` set, rejects non-HTTP custom-`withContext` mounts missing `options.context` (`MCP_NON_HTTP_CONTEXT_REQUIRED`), and freezes the validated tool catalog **before** opening the listener or returning `StartedService` (`StartedService.mcp` / `RunningService.mcp`).
- **Direct `ServiceApp.fetch()` (without `start()`/`serve()` on lazy router):** Runs `mount.bindRuntime()` inside a single-flight lock on first HTTP MCP admission, clearing the promise on failure (never caching a broken route table). Defense-in-depth `createNetScriptMcpFilter` always returns literal `false` for denied leaves (`0` registered, `0` executed; **measured** for lazy internal branch in Probe M2).
- **Enriched OpenAPI annotations (proved in Probe M1):** `projectAuthoritativeMcpRouter` enriches upstream `@orpc/mcp`'s `METHOD_ANNOTATIONS` (which omits `destructiveHint`): `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true, destructiveHint: false }`; `PUT` → `{ idempotentHint: true }`; `DELETE` → `{ idempotentHint: true, destructiveHint: true }` (always overridable by explicit `mcpMeta({ annotations })`; downstream confirmation UX is client-dependent per the MCP spec).

---

### §3. Public surface (zero F-5/F-16 debt growth), HTTP matrix, credentials, and CORS/Origin/Host

#### 3.1 F-5 / F-16 / JSR public surface reconciliation (**source-inspected** & **measured**)
Doctrine **F-5** (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:245-255`) caps total exported symbols (including types) at **≤ 20 per entrypoint**, and **F-16** bounds per-directory children to **≤ 12**. Independent `deno doc --json` baseline counts at `0b400469f`: `packages/contracts/mod.ts` = `76`, `packages/service/mod.ts` = `134`, `packages/telemetry/attributes.ts` = `65`, `packages/telemetry/orpc.ts` = `24`. Baseline folder child counts: `packages/contracts/` = `14` (`src/` = `5`), `packages/telemetry/` = `17` (`src/` = `12`, `src/orpc/` = `6`, `src/attributes/` = `15`), `packages/service/src/builder/` = `12` (`packages/service/src/` = `11`).

By placing pure structural types in internal `packages/service/src/mcp/types.ts` (declared in S3 and progressively re-exported on `@netscript/service/mcp` `11 → 16 → 18 ≤ 20`, while referenced via `import type` by `ServiceBuilder`/`DefineServiceOptions`/`StartedService`/`RunningService`) and placing new modules strictly inside non-capped subpath directories (`packages/contracts/src/mcp/`, `packages/telemetry/src/orpc/`, `packages/service/src/mcp/` with `http/` subfolder capping `src/mcp/` at **`11 ≤ 12`** immediate children), **every existing over-cap entrypoint has `+0` symbol delta AND every existing and new directory obeys F-16 (`≤ 12`)**, passing combined multi-entrypoint JSR `deno doc --lint` (`combinedExitCode === 0`, `summary.totalErrors === 0`, `combinedPrivateTypeRef === 0`), standalone single-entrypoint `deno doc --lint ./src/mcp/mod.ts` (`entrypointExitCodes["./src/mcp/mod.ts"] === 0`), and `deno publish --dry-run` (exit `0`), with cross-subpath single-file `mod.ts` `private-type-ref` dispositions recorded in `.llm/harness/debt/arch-debt.md` matching `sdk-in-process-transport-type-closure-451`!

| Entrypoint | Baseline | Planned Delta | Total After | Exported Symbols (Exact Final Inventory at `0.1.0`) | F-5 / F-16 / JSR Status |
|---|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | 76 | **+0** | 76 | *(none added; only optional `mcp?: NetScriptMcpMeta` field on existing `NetScriptProcedureMeta`)* | **+0 delta** (`contracts/` stays `14/14`; `arch-debt.md` S1 disposition) |
| `@netscript/contracts/mcp` *(new, S1: `./src/mcp/mod.ts`)* | 0 | **+7** | **7 ≤ 20** | Runtime (2): `mcpMeta`, `getMcpMeta`. Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`. | **F-5 PASS** (`src/` `5→6 ≤ 12`; standalone `./src/mcp/mod.ts` clean) |
| `@netscript/telemetry/attributes` & `/orpc` | 65 / 24 | **+0 / +0** | 65 / 24 | *(none added)* | **+0 delta** (`src/` `12/12`, `attributes/` `15/15`) |
| `@netscript/telemetry/mcp` *(new, S1/S5: `./src/orpc/mcp-mod.ts`)* | 0 | **+6** | **6 ≤ 20** | Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5). Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5). | **F-5 PASS** (`src/orpc/` `6→9 ≤ 12`) |
| `@netscript/service` (`mod.ts`) | 134 | **+0** | **134** | *(no new root exports! `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, and `StartedService.mcp` / `RunningService.mcp?: StartedMcpSurface` reference `packages/service/src/mcp/types.ts` via `import type`, exported publicly on `@netscript/service/mcp`)* | **+0 delta** (`src/builder/` `12/12`; `src/` `11→12 ≤ 12`; `arch-debt.md` S4b disposition) |
| `@netscript/service/mcp` *(new, S3→S4c: `./src/mcp/mod.ts`)* | 0 | **+18** | **18 ≤ 20** | **S3 (11 = 5 runtime + 6 types):** `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, `ServiceMcpRegistrar`, `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`. **S4b (+5 → 16 = 6 runtime + 10 types):** `createMcpMount`, `ServiceMcpMount`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpCredentialsFactory` (sync `validateSync` + async `bindRuntime` + `handleHttp` live inside `ServiceMcpMount`). **S4c (+2 → 18 = 7 runtime + 11 types):** `createServiceMcpStdioServer` (structural service parameter, so standalone `./src/mcp/mod.ts` exits `0`!), `ServiceMcpStdioHandle` (`D5=B` `oauth` & `filterToolsForPrincipal` nest inside `ServiceMcpOptions` with **`+0` extra exports**!). | **F-5 & F-16 PASS** (`11→16→18 ≤ 20`; `src/mcp/` **`11 ≤ 12`** immediate children; combined + `./src/mcp/mod.ts` single-EP `doc --lint` exit `0`) |
| `@netscript/mcp` (Layer 2) | unchanged | **+0** | unchanged | Dev-time OpenAPI introspection (`#1126`/`#1137`/`#1139`), docs, CLI only; never imported by `@netscript/service`. | **Layering preserved** |

**Locked final 18-symbol export map of `@netscript/service/mcp` (`7` runtime + `11` types = `18 ≤ 20`):**
- Runtime (7): `createServiceMcpRegistrar` (S3), `createNetScriptMcpFilter` (S3), `ServiceMcpConfigError` (S3), `MCP_DEFAULTS` (S3), `MCP_ERROR_CODES` (S3), `createMcpMount` (S4b), `createServiceMcpStdioServer` (S4c) — while in-memory bridging lives on `StartedMcpSurface.createInMemoryBridge(...)` (keeping runtime exports at 7 and total at **18 ≤ 20**!).
- Types (11): `ServiceMcpRegistrar` (S3), `ServiceMcpAuthMode` (S3), `ServiceMcpOptions` (S3), `ServiceMcpToolInfo` (S3), `ServiceMcpFilterOptions` (S3), `ServiceMcpErrorCode` (S3), `ServiceMcpMount` (S4b), `StartedMcpSurface` (S4b), `ServiceMcpStdioOptions` (S4b), `ServiceMcpCredentialsFactory` (S4b), `ServiceMcpStdioHandle` (S4c) — all vendor-free structural interfaces (zero `@orpc/*`, `@modelcontextprotocol/*`, or `hono` imports in public signatures!).

**Locked vendor-free public signatures (`packages/service/src/mcp/{mod,types,filter,registrar,mount,stdio-server}.ts`):**
```ts
export const MCP_ERROR_CODES: {
  readonly INVALID_ICON_URI: 'MCP_INVALID_ICON_URI';
  readonly INVALID_META_JSON: 'MCP_INVALID_META_JSON';
  readonly UNDECLARED_ACCESS_POLICY: 'MCP_UNDECLARED_ACCESS_POLICY';
  readonly NON_PROCEDURE_FALLBACK: 'MCP_NON_PROCEDURE_FALLBACK';
  readonly OVERLAY_UNMARKED_FORBIDDEN: 'MCP_OVERLAY_UNMARKED_FORBIDDEN';
  readonly NON_CONTRACT_AUTHZ_UNSUPPORTED: 'MCP_NON_CONTRACT_AUTHZ_UNSUPPORTED';
  readonly SCOPES_WITHOUT_AUTHZ: 'MCP_SCOPES_WITHOUT_AUTHZ';
  readonly REQUIRES_AUTHN: 'MCP_REQUIRES_AUTHN';
  readonly ALLOWED_HOSTS_REQUIRED: 'MCP_ALLOWED_HOSTS_REQUIRED';
  readonly ROUTE_OVERLAP: 'MCP_ROUTE_OVERLAP';
  readonly BATCH_UNSUPPORTED: 'MCP_BATCH_UNSUPPORTED';
  readonly NON_HTTP_CONTEXT_REQUIRED: 'MCP_NON_HTTP_CONTEXT_REQUIRED';
  readonly TOOL_RESULT_TOO_LARGE: 'TOOL_RESULT_TOO_LARGE';
  readonly TOOL_PROGRESS_EVENT_TOO_LARGE: 'TOOL_PROGRESS_EVENT_TOO_LARGE';
  readonly TOOL_PROGRESS_BYTES_EXCEEDED: 'TOOL_PROGRESS_BYTES_EXCEEDED';
  readonly TOOL_PROGRESS_LIMIT_EXCEEDED: 'TOOL_PROGRESS_LIMIT_EXCEEDED';
  readonly TOOL_BINARY_RESULT_DISABLED: 'TOOL_BINARY_RESULT_DISABLED';
  readonly TOOL_BINARY_RESULT_TOO_LARGE: 'TOOL_BINARY_RESULT_TOO_LARGE';
  readonly TOOL_EMPTY_STREAM_RESULT: 'TOOL_EMPTY_STREAM_RESULT';
};

export type ServiceMcpErrorCode = (typeof MCP_ERROR_CODES)[keyof typeof MCP_ERROR_CODES];

export const MCP_DEFAULTS: {
  readonly path: '/api/mcp';
  readonly transport: 'http';
  readonly authMode: 'service-default';
  readonly legacy: 'stateless';
  readonly responseMode: 'auto';
  readonly disableHostValidation: false;
  readonly maxRequestBodySize: 1_048_576;
  readonly maxResultBytes: 65_536;
  readonly maxWireResultBytes: 163_840;
  readonly maxProgressEventBytes: 16_384;
  readonly maxExchangeProgressBytes: 262_144;
  readonly maxProgressEvents: 256;
  readonly allowBinaryResults: false;
  readonly maxBinaryBytes: 262_144;
  readonly maxTraversalDepth: 32;
  readonly timeoutMs: 30_000;
  readonly streamingTimeoutMs: 120_000;
  readonly keepAliveMs: 30_000;
  readonly allowDeprecated: false;
  readonly allowAuthnResponseHeaders: false;
  readonly teardownGraceMs: 5_000;
  readonly filterToolsForPrincipal: false;
};

export class ServiceMcpConfigError extends Error {
  readonly code: ServiceMcpErrorCode;
  readonly details?: Readonly<Record<string, unknown>>;
  constructor(code: ServiceMcpErrorCode, message: string, details?: Readonly<Record<string, unknown>>);
}

export type ServiceMcpAuthMode = 'service-default' | 'per-procedure';
export type ServiceMcpCredentialsFactory = () =>
  | Readonly<Record<string, string>>
  | Promise<Readonly<Record<string, string>>>;

export interface ServiceMcpToolInfo {
  readonly name: string;
  readonly procedurePath: readonly string[];
  readonly title?: string;
  readonly description?: string;
  readonly annotations?: Readonly<Record<string, boolean | string | undefined>>;
}

export interface ServiceMcpOptions {
  readonly path?: `/${string}`;                    // default '/api/mcp'
  readonly transport?: 'http' | 'none';            // default 'http'
  readonly serverInfo?: { readonly name?: string; readonly version?: string; readonly instructions?: string };
  readonly authMode?: ServiceMcpAuthMode;          // default 'service-default'
  readonly hasCredential?: (request: Request) => boolean; // default: Authorization or X-Api-Key header present
  readonly legacy?: 'stateless' | 'reject';        // default 'stateless'
  readonly responseMode?: 'auto' | 'sse' | 'json'; // default 'auto'
  readonly allowedHosts?: readonly string[];
  readonly allowedOrigins?: readonly string[];     // exact scheme://host[:port] origins
  readonly disableHostValidation?: boolean;        // default false
  readonly maxRequestBodySize?: number;            // default 1_048_576 (1 MiB)
  readonly maxResultBytes?: number;                // default 65_536 (64 KiB JSON payload)
  readonly maxWireResultBytes?: number;            // default 163_840 (160 KiB final CallToolResult JSON; NetScript registerTool wrapper)
  readonly maxProgressEventBytes?: number;         // default 16_384 (16 KiB)
  readonly maxExchangeProgressBytes?: number;      // default 262_144 (256 KiB)
  readonly maxProgressEvents?: number;             // default 256 (counted even without progressToken)
  readonly allowBinaryResults?: boolean;           // default false
  readonly maxBinaryBytes?: number;                // default 262_144 (256 KiB aggregate raw bytes)
  readonly maxTraversalDepth?: number;             // default 32
  readonly timeoutMs?: number;                     // default 30_000 (single combined HTTP admission/unary deadline)
  readonly streamingTimeoutMs?: number;            // default 120_000 (rescheduled on SAME admission timer for streaming tools)
  readonly keepAliveMs?: number;                   // default 30_000
  readonly toolPrefix?: string;
  readonly allowDeprecated?: boolean;              // default false
  readonly allowAuthnResponseHeaders?: boolean;    // default false
  readonly teardownGraceMs?: number;               // default 5_000 (hard-close ceiling on stalled cancel/drain)
  readonly filterToolsForPrincipal?: boolean;      // D5=B: static, side-effect-free tools/list visibility (default false)
  readonly oauth?: {                               // D5=B: RFC 9728 Protected Resource Metadata + 401/403 step-up (zero plugins/auth dep)
    readonly resourceServerUrl: URL;
    readonly oauthMetadata: Readonly<Record<string, unknown>>;
    readonly serviceDocumentationUrl?: URL;
    readonly scopesSupported?: readonly string[];  // omitted -> statically collected from exposed access.authorization.scopes
    readonly resourceName?: string;
    readonly dangerouslyAllowInsecureIssuerUrl?: boolean;
  };
}

export interface ServiceMcpFilterOptions {
  readonly allowDeprecated?: boolean;
  readonly strictContractAuth?: boolean;
  readonly hasProcedureFallback?: boolean;
  readonly anonymousOnly?: boolean;
  readonly filterToolsForPrincipal?: boolean;
  readonly principal?: {
    readonly subject?: string;
    readonly scopes?: readonly string[];
    readonly roles?: readonly string[];
  };
  readonly onRejectedInternal?: (path: readonly string[]) => void;
}

export interface ServiceMcpRegistrar {
  readonly tools: readonly ServiceMcpToolInfo[];
  readonly mcpAnonymousPaths: ReadonlySet<string>;
  register(
    server: unknown,
    options?: {
      readonly context?: (ctx: unknown) => Record<string, unknown> | Promise<Record<string, unknown>>;
    },
  ): Promise<{ readonly tools: Readonly<Record<string, ServiceMcpToolInfo>> }>;
}

export function createNetScriptMcpFilter(
  options?: ServiceMcpFilterOptions,
): (procedure: unknown, path: readonly string[]) => boolean;

export function createServiceMcpRegistrar(
  router: Record<string, unknown>,
  options?: ServiceMcpOptions,
): ServiceMcpRegistrar;

export interface ServiceMcpStdioOptions {
  readonly credentials?: ServiceMcpCredentialsFactory;
  /**
   * Required when the service registered `.withContext(...)` and exposes MCP over non-HTTP
   * transports (`stdio` or `createInMemoryBridge`), supplying custom non-HTTP context fields
   * merged with auto-injected `{ db, principal, requestId, traceHeaders }`.
   */
  readonly context?: (info: {
    readonly credentials: Readonly<Record<string, string>>;
    readonly signal: AbortSignal;
  }) => Record<string, unknown> | Promise<Record<string, unknown>>;
}

export interface ServiceMcpStdioHandle {
  readonly tools: readonly ServiceMcpToolInfo[];
  close(): Promise<void>;
}

/** Runtime MCP handle exposed on `StartedService.mcp` (and `RunningService.mcp`). */
export interface StartedMcpSurface {
  readonly path?: string;
  readonly tools: readonly ServiceMcpToolInfo[];
  createInMemoryBridge(options?: ServiceMcpStdioOptions): Promise<{
    send(message: Readonly<Record<string, unknown>>): Promise<unknown>;
    close(): Promise<void>;
  }>;
}

/**
 * Opaque structural mount port passed into `ServiceBuilder.withMcp(mount)` (B7: adapts
 * `StreamProxyMount`'s port-isolation pattern so `service-builder-impl.ts` never imports
 * `@netscript/service/mcp` runtime, adding sync `validateSync` for `build()` and async
 * `bindRuntime` for `start()` / `serve()` / lazy first `fetch()`).
 */
export interface ServiceMcpMount {
  readonly kind: 'netscript.service.mcp-mount';
  readonly options: Readonly<ServiceMcpOptions>;
  /**
   * Runs synchronously inside `ServiceBuilder.build()` BEFORE `installAuth()` / `pipelineConfig()`.
   * Validates route overlaps, prod Host policy, icon URIs, and eager router leaves (throwing
   * `ServiceMcpConfigError` synchronously in `build()`), and returns live MCP-scoped anonymous
   * path accessors populated both eagerly now and dynamically when `bindRuntime()` resolves lazy branches.
   */
  validateSync(binding: Readonly<{
    readonly serviceName: string;
    readonly serviceId: symbol;
    readonly router: Record<string, unknown>;
    readonly hasCustomContext: boolean;
    readonly hasHttpOriginCheck?: boolean;
    readonly existingRoutePaths?: readonly string[];
  }>): {
    readonly path: `/${string}`;
    readonly transport: 'http' | 'none';
    readonly mcpAnonymousPaths: ReadonlySet<string>;
    readonly isMcpAnonymousPath: (procedureKey: string) => boolean;
    readonly mountOrigins?: readonly string[];
  };
  /**
   * Resolves lazy router branches, projects the authoritative MCP router, validates non-HTTP
   * context obligations, and binds the HTTP / OAuth 2.1 / stdio surface.
   */
  bindRuntime(binding: Readonly<{
    readonly wrappedRouter: Record<string, unknown>;
    readonly createNonHttpHandlerContext: (info: {
      readonly credentials: Readonly<Record<string, string>>;
      readonly custom?: Readonly<Record<string, unknown>>;
      readonly signal: AbortSignal;
    }) => Record<string, unknown>;
  }>): Promise<
    StartedMcpSurface & {
      handleHttp?(dispatch: Readonly<{
        readonly request: Request;
        readonly createHandlerContext: (trace?: {
          readonly traceHeaders?: Readonly<Record<string, string>>;
          readonly requestId?: string;
        }) => Promise<Record<string, unknown>>;
      }>): Promise<Response>;
      close(): Promise<void>;
    }
  >;
}

export function createMcpMount(options?: ServiceMcpOptions): ServiceMcpMount;
export function createServiceMcpStdioServer(
  service: Readonly<{
    readonly name: string;
    readonly mcp?: StartedMcpSurface;
    stop(): Promise<void>;
  }>,
  options?: ServiceMcpStdioOptions,
): Promise<ServiceMcpStdioHandle>;
```
- **Handler Context Propagation Contract (`B7` HTTP + non-HTTP, measured in Probe M2):**
  - `ServiceBuilder.build()` invokes `mount.validateSync(...)` *before* `installAuth()` / `pipelineConfig()`, wiring `isMcpAnonymousPath` into `buildServiceProcedureAuthConfig` so lazy branches resolved later are reflected automatically in `enforceProcedureAuth` under `isMcpExchangeForService(serviceId)`.
  - **HTTP MCP (`handleHttp`):** The builder-mounted Hono route in `service-builder-impl.ts` passes `createHandlerContext`, which invokes `buildRpcContext(c, traceContext)` (`service-pipeline-wiring.ts:96-152`), so every HTTP MCP tool handler receives full `ServiceHandlerContext<TCustom>` (`db`, `.withContext(c)` custom fields, `principal`, `requestId`, `traceHeaders`) without importing Hono `Context` into `./mcp`.
  - **Non-HTTP (`stdio` & `createInMemoryBridge`):** Auto-injects `{ db, principal, requestId, traceHeaders }` via `createNonHttpHandlerContext`; merges optional `options.context({ credentials, signal })`; and **fails closed** with `ServiceMcpConfigError('MCP_NON_HTTP_CONTEXT_REQUIRED')` if a service registered `.withContext(...)` (`hasCustomContext: true`) starts non-HTTP MCP without supplying `options.context`.
- **Disabled-MCP import behavior:** Because `ServiceBuilder.withMcp` references only pure-type `packages/service/src/mcp/types.ts`, services that do not import `@netscript/service/mcp` load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules (verified via `deno info` in S4b).

#### 3.2 Complete HTTP guard order, bounded single-pass parsing, and method/era/auth matrix (**measured** in Probe M3)

Exact HTTP execution order on `mcpPath` (default `/api/mcp`):
1. **Outermost Hono CORS (`packages/service/src/middleware/service-cors.ts:83-105`, D2=A / B3):** Mirroring `isRpcPreflightTarget`, `createServiceCorsMiddleware` receives `isMcpPreflightTarget` and `mount.options.allowedOrigins`: on `OPTIONS` preflight to `mcpPath`, it appends `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` to explicit `allowHeaders` AND **intersects** the resolved service origin with `mcp.allowedOrigins` (when configured). Origins permitted by the service generally (e.g. `https://service.acme.example`) but excluded from `mcp.allowedOrigins` receive `204` **without** `Access-Control-Allow-Origin` on `OPTIONS` (matching `POST` `403`, `0` authn), while non-MCP routes (e.g. `/api/orders`) retain standard service CORS (**measured** in Probe M3).
2. **Method gate + RFC 9728 OAuth discovery (`D5=B`):** When `options.oauth` is configured, `GET`/`OPTIONS`/`HEAD` on `/.well-known/oauth-protected-resource<mcpPath>` (and `/.well-known/oauth-authorization-server`) are served via `@modelcontextprotocol/server@2.4.0`'s `oauthMetadataResponse(...)` with `scopes_supported` statically collected from exposed procedures' `access.authorization.scopes` (`200` on `GET`, `405` on `POST`, `204` on `OPTIONS`; **measured** in Probe M6). On `mcpPath` itself, any method other than `POST` (`GET`, `DELETE`, `PUT`, `PATCH`, `HEAD`) returns **HTTP `405 Method Not Allowed`** (`Allow: POST, OPTIONS`; `0` authn/tool dispatch, matching stateless `createLegacyStatelessFallback`).
3. **`Host` DNS-rebinding gate:** Validates `Host` against `allowedHosts` (`403` on missing/invalid/foreign `Host`). When `allowedHosts` is omitted and `disableHostValidation !== true`: in production (`NETSCRIPT_ENV=production` / `DENO_ENV=production`) or on non-loopback `serve({ hostname })`, `build()`/`serve()` **throws `MCP_ALLOWED_HOSTS_REQUIRED`**; in non-production (`development`/`test`, including direct `build().fetch()` without a listener!), defaults to `localhostAllowedHostnames()` (`localhost`, `127.0.0.1`, `[::1]`, rejecting foreign `Host` with `403`—**measured** in Probe M3).
4. **Exact browser `Origin` gate:** Absent `Origin` passes (non-browser MCP clients). Present `Origin` MUST match an exact `scheme://host[:port]` entry in `allowedOrigins` (defaulting to the service's `withCors()` exact allowlist / `NETSCRIPT_CORS_ORIGINS`); empty, `null`, malformed, or port-mismatched `Origin` fails **HTTP `403`** (`0` authn; **measured** in Probe M3).
5. **Pre-authenticator cookie/header sink check (`procedure-auth.ts:207-220`):** Checked **strictly BEFORE** `authenticator.authenticate()`. If `(authenticator.mayEmitSetCookies || hasIncomingCookie || authenticator.mayEmitResponseHeaders)` and `allowAuthnResponseHeaders !== true`, fails immediately with **HTTP `503`** (`0` `authenticate()` calls; **measured** in Probe M3) so single-use refresh tokens are never burned. When `allowAuthnResponseHeaders: true`, side-effect headers are validated inside a protected boundary (throwing getters → `503`) and committed strictly before SSE headers flush.
6. **Single combined end-to-end exchange deadline + bounded single-pass body read (`readBoundedJsonBody(req, maxRequestBodySize, exchangeSignal)`, D3=B / B4, BEFORE `JSON.parse` & BEFORE `createMcpHandler`):**
   - At HTTP admission (`exchangeStartedAt = performance.now()`), the mount allocates **ONE shared `exchangeController`** armed at `options.timeoutMs` (default `30_000`) combining `AbortSignal.any([req.signal, exchangeController.signal])`.
   - Validates `Content-Type: application/json` (`415`), reads UTF-8 body under `exchangeSignal` up to `maxRequestBodySize` (`504` + `Connection: close` on deadline — owner-ratified under `D3=B`, noting `408` is the conventional HTTP status for stalled client uploads — and `413 Payload Too Large` on oversize BEFORE parsing or authn, **measured** in Probe M3), parses JSON once (`400 -32700` on invalid JSON), rejects legacy JSON-RPC batch arrays (`Array.isArray(parsedBody)` → `400 -32600 MCP_BATCH_UNSUPPORTED`), and rejects out-of-scope `subscriptions/listen` (`-32601 Method not found`).
   - **Budget continuity & streaming rescheduling (no timer reset!):** If `parsedBody` is `method: 'tools/call'` targeting a statically declared streaming procedure (an `eventIterator` output leaf identified at `validateSync`/`bindRuntime`), the mount reschedules that **SAME** timer to `Math.max(1, (exchangeStartedAt + streamingTimeoutMs) - performance.now())` (never adding a fresh full window on top of body read); unary calls keep the **exact same `exchangeStartedAt + timeoutMs` deadline** across `authenticator.authenticate(...)`, `TimeoutHandlerPlugin` / `NetScriptUnaryTimeoutRacePlugin` (configured with remaining budget `Math.max(1, deadlineAt - performance.now())`), and `readBoundedStreamAsBlob` (**measured** in Probe M3: `80 ms` upload + `95 ms` unary handler aborts at single `140 ms` budget, whereas `85 ms` upload + `80 ms` stream succeeds under `300 ms` rescheduled budget). Passes `{ authInfo, parsedBody }` to `createMcpHandler.fetch(req, { authInfo, parsedBody })` (zero double body reads!).
7. **HTTP-edge authentication, `401`/`403` `WWW-Authenticate` challenges, & `filterToolsForPrincipal` (`D5=B`):**
   - Under `authMode: 'service-default'`: runs `authenticator.authenticate(...)` + `validatePrincipalExpiry(...)` on every `POST`; absent, invalid, or expired credentials fail **HTTP `401`** before `createMcpHandler` (emitting `WWW-Authenticate: Bearer error="invalid_token", resource_metadata="..."` via `bearerAuthChallengeResponse` whenever `options.oauth` is configured).
   - Under `authMode: 'per-procedure'`: checks `options.hasCredential(req)` (default: non-blank `Authorization` or `X-Api-Key` header). If `false` (absent): skips `authenticate()`, proceeds anonymous (`principal = undefined`), routes `tools/list` and `tools/call` through the static `authentication: 'none'` registrar (`anonRegistrar`—zero protected tools registered or listed, zero execution side effects; **measured** in Probe M3!). If `true` (present): runs `authenticate()` + `validatePrincipalExpiry()`; invalid or expired credentials fail **HTTP `401`** immediately (**measured** in Probe M3!).
   - When `options.oauth` is configured, each authenticated tool carries static `scopeChallenge: requireScopes(...scopes)` on `McpServer.registerTool` (matching contract `access.authorization.scopes`) AND `authInfo.resourceMetadataUrl`, so `createMcpHandler`'s `findScopeChallenge` returns **HTTP `403`** `WWW-Authenticate: Bearer error="insufficient_scope", scope="...", resource_metadata="..."` BEFORE dispatching the handler (`0` handler calls, **measured** in Probe M6!).
   - When `options.filterToolsForPrincipal === true`, listing/registration for authenticated callers runs NetScript's pure static, side-effect-free `filterToolsForPrincipal(procedure, principal)` predicate (matching `authorizeRequirements()` all-scopes & all-roles checks—`0` fallback authz calls; **measured** in Probe M6). Note the explicit interaction: enabling `filterToolsForPrincipal: true` omits unpermitted tools from `McpServer._registeredTools` (so `tools/list` hides them cleanly while missing calls yield `-32602`), whereas leaving it `false` with `oauth` preserves discoverability + HTTP `403 insufficient_scope` step-up challenges.
8. **Route overlap & custom-mount protection:** Default `/api/mcp` sits inside `DEFAULT_PROTECTED_PREFIXES = ['/api']`. Custom paths outside `/api` (e.g., `/custom/mcp`, **measured** in Probe M3) are automatically registered into the authn guard list under `'service-default'` and into `ContractPolicyBindingOptions` (`mcpMountPath`), and build-time overlap checks reject collisions with `/health*`, `/api/openapi.json`, `/api/docs`, service-info, RPC prefixes/aliases, `deferredRoutes`, `streamMounts`, and `retiredPaths` (`MCP_ROUTE_OVERLAP`).

---

### §4. Single-authn SSE handoff, unified shutdown across all 4 transports, and deadlines

#### 4.1 Exchange-scoped `RequestPrincipalScope` + `AuthInfo` identity bridge (**measured** in Probe M3)
- `McpRequestState` assumes `principalScope` ownership from `createAuthnMiddleware`; `createAuthnMiddleware`'s `finally` ends the scope only if streaming ownership was not taken.
- NetScript threads a fresh opaque per-exchange `AuthInfo` through `handler.fetch(req, { authInfo, parsedBody })` and resolves the verified `Principal` + `httpOtelContext` from a module-private `WeakMap<AuthInfo, VerifiedExchangeState>`, defeating SDK `2.4.0`'s `request.clone()` on legacy `2025-11-25` (`createMcpHandler.ts:506-512`).
- Single-settlement `settleExchange()` ensures `principalScope.end()`, `reader.cancel()`, `activeExchanges.delete()`, and `tracker.leaveCall()` execute **strictly once** for **both** delayed SSE completion AND mid-stream client disconnect through the same Hono scope owner across **both** Deno abort modes (**measured** `scopeEndCount === 1` per exchange in Probe M3).

#### 4.2 Unified lifecycle across `start()`, `serve()`, `stdio`, direct `build().fetch()`, and all 4 transports (`D3=B`, **source-inspected** & **measured** in Probe M4)
- **Shared lifecycle tracker across `start()` AND `serve()` (`service-builder-impl.ts:744-801`, `service-listener.ts:131`):** S4c refactors `ServiceBuilder.serve()` (`:782-801`) and `startServiceListener(...)` (`service-listener.ts:131`) to share the same `createServiceLifecycleTracker()` + `ServiceShutdownCoordinator` used by `startServiceLifecycle(...)` (`service-builder-impl.ts:744-775`, `started-service.ts:201-290`), so `RunningService.stop()` and `StartedService.stop()` execute the **exact same 3-phase MCP shutdown**:
  - **Phase 1 (`state = 'draining'`, `shutdownController.abort()`):** Admission fence rejects new MCP calls (`503` / `-32000`), aborts `shutdownSignal` into every active procedure's `effectiveSignal`, and waits up to `drainTimeoutMs` for `inFlight === 0` (including active SSE exchanges holding their own `tracker.enterCall()`).
  - **Phase 2 (`state = 'closing'`, `closeController.abort()`, hard teardown ceiling `teardownGraceMs = 5_000` before hooks):** Calls `mcpHandler.close()`, closes every remaining entry in NetScript's **`activeExchanges`** (single-use modern `2026-07-28` & legacy `2025-11-25` HTTP servers, removed on `settleExchange()`) AND **`activeSessions`** (reusable `stdio` `start()`/`serve()` loops & in-memory bridges, kept across requests until `handle.close()` or `stop()`), fences any pending async `factory()` / `extensionsSettled()` straggler (`if (closing) { await s.close(); throw ...; }`—workaround for [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276), **measured** in Probe M4), cancels SSE readers, and races graceful stream/transport cancellation against `teardownGraceMs` (clearing the timer cleanly on normal completion). If stalled `stream.cancel()` or transport close hangs past `teardownGraceMs`, teardown fails closed via hard exchange/transport shutdown + scope revocation (**measured** `< 150 ms` under `35 ms` grace window in Probe M4).
  - **Phase 3 (`onShutdown` hooks + DB disposal under `cleanupTimeoutMs`):** Runs after bounded MCP teardown completes.
- **Direct `build().fetch()` (no `start()`/`serve()`):** Captures a fallback `cleanAsyncRoot` (`AsyncLocalStorage.snapshot()`) and lightweight per-app `activeExchanges` tracker so `ServiceApp.fetch()` works cleanly in unit tests and custom hosts; `createServiceMcpStdioServer(started)` and `StartedMcpSurface.createInMemoryBridge()` strictly require a `StartedService` from `start()`.

#### 4.3 Locked interceptor order & remaining-budget deadlines (`D3=B`, `#2714`, **measured** in Probes M3 & M4)
```text
0. HTTP Exchange Admission (service/src/mcp/http/handler.ts, timer started at `exchangeStartedAt`):
   One shared `exchangeController` governs bounded body read (`504`/`413`) -> authn -> handler dispatch
   (for statically marked streaming tools, reschedules SAME timer to `exchangeStartedAt + streamingTimeoutMs`;
   transitions to `teardownGraceMs` hard shutdown on abort/close).
1. routingInterceptors:
   (a) McpTelemetryRoutingPlugin (after: ['~tracing'] -> init runs LAST -> prepends OUTERMOST!)
       extracts _meta/HTTP trace via @opentelemetry/core propagators, filters W3C baggage, detaches ALS,
       opens SpanKind.SERVER span, and for AsyncIterator responses wraps response.body so serverSpan stays
       active across pulls/cleanup and ends strictly once in async-iterator `onFinish` (`finally`)
   (b) @orpc/opentelemetry TracingHandlerPlugin (name: '~tracing') -> opens child SpanKind.INTERNAL `orpc.<path>` span
2. interceptors (using `#2714` oRPC v2 TimeoutHandlerPlugin):
   (a) Per-exchange remaining budget `Math.max(1, deadlineAt - performance.now())` passed into
       `TimeoutHandlerPlugin` / `timeout` race so elapsed body + authn time NEVER resets for unary tools
3. clientInterceptors (outer -> inner, using `#2714` SignalSyncHandlerPlugin):
   (a) McpTelemetryClientPlugin — stamps gen_ai.tool.name, rpc.method, keys-only arg_keys onto active span
       (never re-captures shorter-lived INTERNAL oRPC span across streaming pulls!)
   (b) SignalSyncHandlerPlugin — binds AbortSignal <-> AsyncIteratorObject / ReadableStream (`#2714`)
   (c) NetScriptUnaryTimeoutRacePlugin — races unary completion against `exchangeSignal` (`ORPCError('TIMEOUT')`)
   (d) NetScriptMcpOutputGuardPlugin (`output-guard.ts`) — signal-aware binary reads
       (`readBoundedStreamAsBlob(stream, maxBinaryBytes, exchangeSignal)`) + single pre-pass §5
       structural/binary/depth/progress-count/empty-stream/error sanitization (zero double-encoding)
   (e) Outside the oRPC pipeline: `installResultCaps` (`output-guard.ts`), installed by `registrar.ts` on
       `server.registerTool` BEFORE `registrar.register(server)` — final `CallToolResult` size check
       (one `JSON.stringify`) + progress-message byte caps on a wrapped `ctx.mcpReq.notify` (Probe M7)
4. Procedure middleware (RFC 0012 wrapRouterWithProcedurePipeline, inputSchemasLengthAtUse: 0, ONCE):
   enforceProcedureAuth (incl. D1=A MCP-ALS-scoped `isMcpAnonymousPath`) -> withProcedureRateLimit
   -> Zod validateInput -> Handler (with `db` + `withContext` context) -> Zod validateOutput
```
*(Issue `#2714` is the follow-up slice adopting oRPC v2's `SignalSyncHandlerPlugin` and `TimeoutHandlerPlugin` referenced in [RFC 0013](./0013-orpc-v2-readiness.md#L353).)*
- **Stalled binary read deadline proof (Probe M4):** `readBoundedStreamAsBlob` wires `opts.signal` to `reader.cancel(signal.reason)`, races every `reader.read()` against abort, checks `aborted || signal.aborted` *after* `Promise.race` (defeating Web Streams' `{ done: true }` cancel race!), and releases `reader.releaseLock()` in `finally` (**measured** under 30 ms deadline: returns `TIMEOUT` in `< 46 ms`, `stalledStreamCancelled === true`, `stream.locked === false`).
- **Deno `2.9.8` abort conformance (`#1701`, measured in Probes M3 & M4):** Both delayed SSE completion and mid-stream disconnect pass through the same Hono scope owner in **both** `--unstable-no-legacy-abort` (zero warnings) and default Deno `2.9.8` abort mode (`scopeEndCount === 1`, live disconnect latency `< 1 ms`).

---

### §5. Single-pass MCP output, binary, progress, and error bounds (NetScript-owned result caps)

NetScript bounds tool output in two places, and neither re-runs `OpenAPIJsonSerializer`: single-pass structural guards inside `NetScriptMcpOutputGuardPlugin` (`output-guard.ts`), and one size check on the assembled `CallToolResult` in a `server.registerTool` wrapper:

> **Owner Decision `D3 = Option B`, amended 2026-12-05 (NetScript-owned result caps):** On `@orpc/mcp@2.0.0-beta.54`, `McpRegistrar` (`registrar.ts:512-558`) calls `toCallToolResult` / `toErrorCallToolResult` *after* interceptors return, so no interceptor sees the final result. Re-running `OpenAPIJsonSerializer` + double `JSON.stringify` inside an interceptor stays rejected. The earlier plan waited on an upstream option ([middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)); the maintainer declined it (closed not planned): a `CallToolResult` is one JSON message, the text copy of the JSON is spec-mandated, and wrapping `server.registerTool` caps the final size without oRPC changes. Therefore:
> 1. **`output-guard.ts` (single pass, inside the oRPC pipeline):** shared mutable `BinaryInspectState` (`inspectAndMeasureBinary`, `maxBinaryBytes`, `allowBinaryResults`), cycle & depth (`maxTraversalDepth`) guard, signal-aware bounded `ReadableStream` collection (`readBoundedStreamAsBlob`), unconditional `maxProgressEvents` yield counting (even without `_meta.progressToken`), `TOOL_EMPTY_STREAM_RESULT` detection on zero yields, and bounded domain error messages (`ORPCError` with OR without `data`, truncating oversized `err.message` by UTF-8 length without double serialization).
> 2. **`installResultCaps` (in `output-guard.ts`; `registrar.ts` installs it on `server.registerTool` before `registrar.register(server)`; measured in [Probe M7](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts)):** `maxResultBytes` from the UTF-8 length of `content[0].text`, which is already the payload's JSON string, so it costs no extra serialization; `maxWireResultBytes` from ONE `JSON.stringify` of the final `CallToolResult` (text copy + `structuredContent` + resource blocks + base64); per-message `maxProgressEventBytes` and cumulative `maxExchangeProgressBytes` from the UTF-8 length of each `notifications/progress` `message` (already a string) on a wrapped `ctx.mcpReq.notify`. Overflow returns a small `isError: true` envelope (`TOOL_RESULT_TOO_LARGE`, under 512 B), or `notify` throws an `ORPCError` that the registrar maps to an `isError` result while `for await` closes the source iterator. The SDK validates `structuredContent` only on success, so the envelope passes for tools that declare an `outputSchema` (Probe M7.3). Cost: one extra `JSON.stringify` per tool call, bounded by `maxWireResultBytes`. Progress messages are only sent when the client passes `_meta.progressToken`; `maxProgressEvents` in `output-guard.ts` still counts every yield. `measureActualMcpRepresentation` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts) stays as the reference byte formula, not production code.

| Budget (`MCP_DEFAULTS`) | Default | Ownership (`output-guard.ts` vs `installResultCaps`) & Failure Behavior |
|---|---|---|
| `maxResultBytes` | **`65_536`** (64 KiB) | Enforced by `installResultCaps` on the UTF-8 length of `content[0].text` (no extra serialization; `TOOL_RESULT_TOO_LARGE`, **measured** in Probe M7.2). `output-guard.ts` separately bounds oversized `ORPCError.message` (truncated `{ truncated: true }`, verified at `≤ 512 B` in Probe M2). |
| `maxWireResultBytes` | **`163_840`** (160 KiB) | Enforced by `installResultCaps` with one `JSON.stringify` of the final `CallToolResult` (text copy + `structuredContent` + resource blocks + `4/3` base64 overhead; `TOOL_RESULT_TOO_LARGE` `isError` envelope under 512 B, **measured** in Probe M7.3, consistent with the Probe M2 reference formula). |
| `maxProgressEventBytes` | **`16_384`** (16 KiB) | Enforced by `installResultCaps` on each `notifications/progress` `message` via the wrapped `ctx.mcpReq.notify` (`TOOL_PROGRESS_EVENT_TOO_LARGE`; source iterator closed, **measured** in Probe M7.4). |
| `maxExchangeProgressBytes` | **`262_144`** (256 KiB) | Cumulative byte cap across progress messages in one `tools/call`, same seam (`TOOL_PROGRESS_BYTES_EXCEEDED`, **measured** in Probe M7.4). |
| `maxProgressEvents` | **`256`** | Enforced in `output-guard.ts` (O(1) counter per yield, **unconditionally even without `_meta.progressToken`**): terminates stream + `source.return?.()` (`TOOL_PROGRESS_LIMIT_EXCEEDED`). |
| `allowBinaryResults` | **`false`** | Enforced in `output-guard.ts` (`inspectAndMeasureBinary` via shared mutable `BinaryInspectState` before buffering): rejects top-level `Blob`/`ReadableStream` & nested `Blob`s (`TOOL_BINARY_RESULT_DISABLED`). |
| `maxBinaryBytes` | **`262_144`** (256 KiB raw; `≈ 350 KiB` base64) | Enforced in `output-guard.ts`: shared mutable byte counter across sibling/nested `Blob`s + bounded `readBoundedStreamAsBlob` (**measured** two 24 B sibling Blobs = 48 B > 32 B rejected & stalled stream aborted at deadline in Probes M2/M4; `TOOL_BINARY_RESULT_TOO_LARGE` / `TIMEOUT`). |
| `maxTraversalDepth` | **`32`** | Enforced in `output-guard.ts`: depth + `WeakSet` cycle guard sanitizing cyclic/unsupported values to `INTERNAL_SERVER_ERROR` (`Internal Server Error`). |

- **Empty iterator & intended audience:** Zero-yield streaming tools map cleanly to `ORPCError('TOOL_EMPTY_STREAM_RESULT')` (without it, the SDK already returns its generic `isError` "Output validation error" for tools with an `outputSchema`; the NetScript code gives a clearer message and is not a correctness fix). Both `notifications/progress` yields and defined `ORPCError.message`/`data` are **model- and client-visible**—handlers MUST NEVER emit credentials, SQL, internal hostnames, or stack traces in them.

---

### §6. Distributed tracing & OTel GenAI/MCP semantic conventions (`@netscript/telemetry/mcp`, `#248`)

#### 6.1 Explicit `SpanKind.SERVER` MCP span, topological ordering, `@opentelemetry/core` propagators, & streaming `onFinish` (`D4=A`, **measured** in Probe M5)
- **Why NetScript opens its own `SpanKind.SERVER` span (`@orpc/opentelemetry@2.0.0-beta.54/dist/tracer.js:56`, source-inspected):** `OpenTelemetryTracer.startSpan` calls `this.tracer().startSpan(name, undefined, parentContext)` (`SpanKind.INTERNAL`), and OTel spans cannot change `SpanKind` after creation.
- **Exact span hierarchy, W3C propagators, & async-iterator `onFinish` (`@orpc/shared@2.0.0-beta.54/dist/plugin.js:6-36`, source-inspected & measured in Probe M5):**
  1. `McpTelemetryRoutingPlugin` declares **`after: ['~tracing']`** so `sortPlugins` runs its `init()` *after* `TracingHandlerPlugin` (`name: '~tracing'`), prepending NetScript's routing interceptor **outermost**.
  2. It extracts `_meta.traceparent` / `tracestate` / `baggage` using real **`@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator`** (`CompositePropagator`) so malformed percent-encoded `_meta.baggage` (e.g. `%E0%A4%A`, `%ZZ`) is ignored gracefully without throwing `URIError` (**measured** in Probe M5). Valid `_meta.traceparent` overrides HTTP parent (absent/malformed falls back to captured `httpOtelContext`); W3C `baggage` is **filtered on BOTH `_meta.baggage` AND HTTP fallback `baggage`** against `allowedBaggageKeys` (default empty allowlist); raw trace/baggage headers are stripped from `StandardRequest.headers` so `TracingHandlerPlugin` inherits NetScript's `SpanKind.SERVER` span; ambient caller ALS is detached via `lifecycle.cleanAsyncRoot`; and **`mcp.tools/call` (`SpanKind.SERVER`)** starts under the resolved parent (`parentSpanId` = remote `_meta` span or `@hono/otel` HTTP span).
  3. Underneath it, `TracingHandlerPlugin` creates its child `SpanKind.INTERNAL` `orpc.<path>` span (`parentSpanId === mcpServerSpan.spanId`, **measured** in Probe M5).
  4. When `opts.next()` returns `{ matched: true, response: { body } }` with an `AsyncIterator` body, **`routingInterceptors` MUST NOT call `serverSpan.end()` eagerly on `opts.next()` return**: instead it wraps `response.body` so every `next()` pull and `return()` cleanup runs inside `cleanSnapshot(() => otelContext.with(spanCtx, ...))` and **`serverSpan.end()` executes strictly once in async-iterator `finally` (`onFinish`)**. `McpTelemetryClientPlugin` stamps `gen_ai.tool.name`, `rpc.method`, and keys-only `netscript.mcp.arg_keys` onto the active span without re-capturing `@orpc/opentelemetry`'s shorter-lived inner `INTERNAL` span across streaming yields (**measured** `isRecording === true` across tick 1, tick 2, and `finally`, with `cleanupAlsObserved === undefined` and `ended === true` after completion in Probe M5!).
- **Span ownership alongside `#248`:** `@netscript/telemetry/ai` owns outbound client/agent `SpanKind.CLIENT` spans; `@netscript/telemetry/mcp` owns inbound service-side `SpanKind.SERVER` spans (`mcp.tools/call`); `@hono/otel` owns outer HTTP transport spans when falling back to HTTP parenting.
- **OTel pins and the `@orpc/opentelemetry` peer floor (`@orpc/opentelemetry@2.0.0-beta.54/package.json`, root `deno.json`, `deno.lock`):** `2.0.0-beta.54` declares peer `@opentelemetry/api >= 1.9.0` and `@opentelemetry/instrumentation >= 0.203.0`; an unpinned resolve picks `instrumentation@0.302.0`, which fails ESM load against `api@1.9.1`. Upstream fixed the range in middleapi/orpc#2594 ([middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)): the next release requires `@opentelemetry/api >=1.10.0` and `@opentelemetry/instrumentation >=0.302.0` (Node `>=22.15`). Probe M5 verified the D4=A behavior on today's pins (`instrumentation@0.223.2` + `api@1.9.1` + `core@2.12.1`: zero peer warnings, malformed `%` baggage such as `%E0%A4%A` and `%ZZ` handled without `URIError`). Because `0.1.0` waits on oRPC v2 GA, which ships the new floor, the workspace moves to `api ^1.10.0` / `instrumentation ^0.302.0` in [#2832](https://github.com/rickylabs/netscript/issues/2832) before S5; S5 then adds `@opentelemetry/core` on that same OTel line and re-runs the Probe M5 propagator checks there. **RFC 0013 Phase 2** (`#2672`, [rfcs/0013-orpc-v2-readiness.md:292,301](./0013-orpc-v2-readiness.md)) still swaps `@orpc/otel` → `@orpc/opentelemetry` in `packages/telemetry/src/orpc/tracing-plugin.ts` before S3.

---

### §7. Coexistence with `#1126` / `#1137` / `#1139` and `@netscript/ai` / `plugins/ai`

| Dimension | Dev-Time OpenAPI→MCP (`@netscript/mcp`, `#1126` / `#1139`) | Runtime Native MCP (`@netscript/service/mcp`, `#2712`) |
|---|---|---|
| **Audience** | Coding agents & IDEs inspecting any running HTTP app out-of-band | Runtime AI agents, workflows, and MCP clients calling service capabilities |
| **Source of truth** | Live HTTP `/api/openapi.json` | In-process oRPC v2 policy-wrapped canonical router (`McpRegistrar`) |
| **Works on v1 / unmodified / external HTTP APIs** | Yes | No (requires oRPC v2 + `mcpMeta({ enabled: true })` + `withMcp(createMcpMount(...))`) |
| **Authn / Authz / Quotas** | External HTTP headers + F2-gated `EndpointPolicy` (`#1139`) | Native RFC 0012 procedure pipeline (single-authn, contract scopes/roles, `withProcedureRateLimit`, internal-audience hard block) |
| **Progress & cancellation** | Request/response HTTP only | Native `AsyncIteratorObject` → `notifications/progress` + `AbortSignal` / `SignalSync` / `Timeout` |
| **Layer** | Layer 2 (`@netscript/mcp`, dev/CLI/docs) | Layer 4 (`@netscript/service/mcp`, production runtime) |

- **`#1137` (OpenAPI `summary`/`tags` enrichment):** Optional non-blocking `0.0.11` enhancement (not a hard blocker for `#2712` slices).
- **`#1139` (`invoke_service_operation`):** Remains F2-gated strictly for dev-time exploration inside `@netscript/mcp`.
- **`plugins/ai` (PR `#2590`) & `@netscript/ai/mcp` (`#950`, `#1702`):** Connects out-of-the-box via `legacy: 'stateless'` (`2025-11-25`) today and upgrades transparently to `2026-07-28` once `#1702` lands.

---

### §8. Empirical verification summary (**measured**)

```bash
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
deno check --no-lock --config <(echo '{"compilerOptions":{"lib":["esnext","dom"],"strict":true,"isolatedDeclarations":true}}') .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
```

| Probe | Verified Guarantees | Measured Outcome |
|---|---|---|
| **Isolated check** | Browser `lib: ["esnext", "dom"]`, `strict: true`, `isolatedDeclarations: true`, v1 (`1.16.6`) + v2 (`2.0.0-beta.54`) composition, `0` server/MCP modules in `deno info` | **PASS** |
| **F-5 `doc --lint` + `publish`** | Pure-type `types.ts` referenced from `mod.ts` (`+0` root exports) and exported on `./mcp` (S4b `16` & S4c `18` exports, structural `createServiceMcpStdioServer`) under `.llm/tools/run-deno-doc-lint.ts` | **PASS** (`combinedExitCode: 0`, `summary.totalErrors: 0`, `entrypointExitCodes["./src/mcp/mod.ts"]: 0`, `PUBLISH_DRY_RUN_EXIT: 0`) |
| **M1** | v1/v2 replace parity, **BOTH orders** of `mcpMeta` + `mcp.tool` via `projectAuthoritativeMcpRouter`, enriched `GET`/`DELETE` annotations, `icons`/`_meta`, collision `TypeError` | **PASS** |
| **M2** | HTTP + non-HTTP (`InMemoryTransport`) 1× authz & 1× quota parity, `FORBIDDEN` mismatch, lazy internal rejection, **D1=A Row 5 MCP-ALS-scoped `mcpAnonymousPaths`** (`0` authn over MCP while RPC on exact same `health` path still authenticates), **B7 context contract** (HTTP `db` + `withContext`, non-HTTP `db` auto + explicit `context`, negative `MCP_NON_HTTP_CONTEXT_REQUIRED`, sync `MCP_ROUTE_OVERLAP`), sibling 24 B+24 B Blobs rejected (> 32 B), final-size **reference formula** (495 B escaped JSON vs 900 B wire, 1,073 B error-without-`data` & 1,050 B mid-iterator error `≤ 512 B`), `BigInt`+`Date` | **PASS** |
| **M3** | Bounded body `413` BEFORE parse/authn, **D3=B stalled body `504` (`0` authn) + single combined exchange deadline** (`80 ms` upload + `95 ms` unary aborts at single `140 ms` budget; `85 ms` upload + `80 ms` stream succeeds under `300 ms` rescheduled timer), **D2=A split service vs MCP CORS**, `service-default` + `per-procedure`, same-Hono-owner delayed SSE + disconnect (`scopeEndCount === 1` each) | **PASS** in BOTH Deno abort modes |
| **M4** | Stalled binary `ReadableStream` under 30 ms deadline (`TIMEOUT`, cancelled, `locked === false`), **D3=B stalled-`cancel()` hard shutdown at `35 ms` `teardownGraceMs`**, pending async-factory fenced on `stop()`, unified shutdown closing modern `2026-07-28`, legacy `2025-11-25`, in-memory session, AND `stdio` `start()`/`serve()` loop | **PASS** in BOTH Deno abort modes |
| **M5** | **D4=A** pinned OTel 2.x (`instrumentation@0.223.2` + `api@1.9.1` + `core@2.12.1`, **zero peer warnings**) `W3CTraceContextPropagator` + `W3CBaggagePropagator` (malformed `%` baggage tolerance without `URIError`), outer `routingInterceptors` `SpanKind.SERVER` `mcp.tools/call` remaining active across streaming ticks & `finally` and ending strictly in `onFinish` (`ended === true` post-drain), child `SpanKind.INTERNAL` oRPC span, pull + cleanup ALS detachment (`cleanupAlsObserved === undefined`), keys-only redaction | **PASS** |
| **M6** | **D5=B** RFC 9728 `GET /.well-known/oauth-protected-resource/api/mcp` (`200` JSON with static `scopes_supported`, `POST` `405`, `OPTIONS` `204`), `401 invalid_token`, per-tool `403 insufficient_scope` `WWW-Authenticate` via `requireScopes` (`0` handler calls), pure static side-effect-free `filterToolsForPrincipal` on `tools/list` (`0` fallback authz calls) | **PASS** |
| **M7** ([mcp-register-tool-cap-probe.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts)) | **D3=B amended** `server.registerTool` wrapper on `@orpc/mcp@2.0.0-beta.54` + SDK `2.4.0` through `createMcpHandler`: under-cap results unchanged (1 `JSON.stringify`/call), `maxResultBytes` on the text copy rejects with `0` stringify calls, `maxWireResultBytes` catches the text-copy + `structuredContent` expansion, `isError` envelope `< 512 B` passes SDK output validation, per-message and cumulative progress caps map to `isError` and close the source iterator, control without the wrapper delivers the oversized result | **PASS** (`5 passed | 0 failed`) |

---

### §9. Downstream consumers & compatibility impact

- **Public API:** `0.0.11` adds strictly additive, zero-breaking subpaths (`@netscript/contracts/mcp`, `@netscript/telemetry/mcp` attributes). `0.1.0` adds `ServiceBuilder.withMcp(mount)` / `DefineServiceOptions.mcp` / `StartedService.mcp` / `RunningService.mcp` and `@netscript/service/mcp` (`+0` exports on `service/mod.ts`) riding **oRPC v2 GA (`RFC 0013`) + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.
- **Generated code & scaffolding:** No existing scaffolded service enables MCP automatically; services not importing `@netscript/service/mcp` load zero `@orpc/mcp` or `@modelcontextprotocol/server` modules.
- **Security posture:** Fail-closed across tool opt-in (`enabled: true`, `audience !== 'internal'`), HTTP auth (`service-default`, pre-authn cookie-sink rejection, single combined exchange deadline `504`/`413`, split MCP Origin/CORS preflight `D2=A`, fail-closed prod Host), OAuth 2.1 RFC 9728 + `401`/`403` `insufficient_scope` (`D5=B`), procedure authz (6-row matrix matching `procedure-auth.ts`, `runWithHttpMcpDeferred`, Row 5 MCP-ALS-scoped `mcpAnonymousPaths` `D1=A`), B7 handler context propagation (`db` + `withContext`, non-HTTP `MCP_NON_HTTP_CONTEXT_REQUIRED`), single-pass output/binary bounds plus NetScript's final `CallToolResult` caps (`D3=B` amended, `server.registerTool` wrapper), and telemetry privacy (keys-only, `@opentelemetry/core` W3C baggage allowlist, `onFinish` streaming span completion `D4=A`).
- **Release gate:** Downstream applications migrate once at `0.1.0`—gated on **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**; no upstream issue gates the `main` merge.

---

### §10. Executable, file-bounded slice decomposition & archetype gate mapping

Every slice is bounded strictly `< 30` files (max `15` files/slice), causes **zero F-16 folder growth** across all capped/over-cap directories (`packages/contracts/` `14/14`, `packages/telemetry/` `17`, `packages/telemetry/src/` `12/12`, `packages/telemetry/src/attributes/` `15/15`, `packages/service/src/builder/` `12/12`), keeps the new `packages/service/src/mcp/` subtree at **`11 ≤ 12` immediate children** (`6` at S3 → `7` at S4a → `9` [`8` files + `http/` subfolder of `3` files] at S4b → `11` at S4c), names exact concrete files, aligns `@netscript/service/mcp` exports progressively (`S3`: 11 → `S4b`: 16 → `S4c`: 18 ≤ 20), and maps required gates from `.llm/harness/gates/archetype-gate-matrix.md` and `SCOPE-docs.md`:

| Slice | Milestone | Blocking Deps | Exact Concrete Files (Count) | Archetype / Overlay Gates & Commands + Mandatory Negative Controls |
|---|---|---|---|---|
| **S0 (this PR)** | `0.0.11` | None (refs `#2671`, `#2672`, `#1698`) | `rfcs/0016-orpc-v2-auto-mcp.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/{supervisor,research,plan,worklog,context-pack,drift}.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/{mcp-v2-probes.ts,mcp-meta-isolated-check.ts,mcp-register-tool-cap-probe.ts,isolated-declarations.deno.json}` (**11 files**) | `SCOPE-docs.md`: `deno task docs:links`, standalone probe lint/check/test in both Deno abort modes (`mcp-v2-probes.ts` `6 passed | 0 failed`, zero peer warnings; `mcp-register-tool-cap-probe.ts` `5 passed | 0 failed`), `isolatedDeclarations` + `deno info` browser graph check, `git diff --stat origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` empty, confirmation review PASS. |
| **S1** | `0.0.11` | S0 accepted | `packages/contracts/{deno.json,src/domain/procedure-meta.ts,src/mcp/mod.ts,src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts,tests/procedure-meta-independence_test.ts}`, `packages/telemetry/{deno.json,src/orpc/mcp-mod.ts,src/orpc/mcp-attributes.ts,tests/mcp-attributes_test.ts}`, `docs/site/reference/contracts/index.md`, `docs/site/reference/telemetry/index.md`, `.llm/harness/debt/arch-debt.md` (**13 files**) | **Arch 1 (`contracts`) + Arch 2 (`telemetry`):** `F-1..F-19` via `deno task arch:check`, `deno task docs:exports-drift`, standalone `deno doc --lint packages/contracts/src/mcp/mod.ts` (exit `0`), zero new `combinedPrivateTypeRef` on `contracts` (records `contracts-mcp-cross-subpath-type-ref-2712` in `arch-debt.md` matching `sdk-in-process-transport-type-closure-451`), `run-deno-doc-lint.ts --root packages/telemetry` (exit `0`), `publish:dry-run` on both (exit `0`), `deno doc --json` F-5 (`≤ 20` on `./mcp`, `+0` on existing), zero F-16 folder growth (`contracts/` `14/14`, `telemetry/src/` `12/12`), `isolatedDeclarations` consumer test, `deno info` browser graph check (`0` server deps). Negatives: repeated `mcpMeta` clears prior limits; server import fails test. |
| **S2** | `chore/orpc-v2-shadow` | S1, RFC 0013 Phase 1 (`chore/orpc-v2-shadow` branch initialized), `#1699`, `#1701` | `.github/workflows/orpc-v2-shadow.yml`, `tests/shadow/orpc-v2-mcp-compat_test.ts` (**2 files**) | **Shadow CI lane (B8):** runs strictly on **`chore/orpc-v2-shadow`** (which adds `@orpc/mcp`, `@modelcontextprotocol/server`, and `@opentelemetry/core` on the OTel line [#2832](https://github.com/rickylabs/netscript/issues/2832) lands on to that branch's `deno.json` `catalog` — never read from `main` — alongside the workspace `@opentelemetry/api` + `@opentelemetry/instrumentation` pins), failing non-zero if any required key is missing (`deno eval 'const c=JSON.parse(await Deno.readTextFile("deno.json")).catalog ?? {}; for (const k of ["@orpc/mcp","@modelcontextprotocol/server","@opentelemetry/core"]) { if (!c[k]) throw new Error("missing shadow catalog key: "+k); }'`) and running `deno test --allow-all --unstable-no-legacy-abort tests/shadow/orpc-v2-mcp-compat_test.ts` + default-abort `deno test` against live beta/RC + `@modelcontextprotocol/server@2.4+`. |
| **S3** | `0.1.0` | S2, `#2672` (oRPC v2 GA + `tracing-plugin.ts`), `RFC 0019` (Drizzle v1), `RFC 0017` (Fresh 3), `#2714` *(oRPC v2 `SignalSync`/`Timeout` plugin adoption)* | `deno.json`, `deno.lock`, `packages/service/package.json`, `packages/contracts/{src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts}`, `packages/service/{deno.json,src/mcp/mod.ts,src/mcp/types.ts,src/mcp/projection.ts,src/mcp/filter.ts,src/mcp/registrar.ts,src/mcp/output-guard.ts,tests/mcp-registrar_test.ts,tests/mcp-output-guard_test.ts}`, `docs/site/reference/service/index.md` (**15 files**) | **Arch 1 + Arch 4:** adds `@orpc/mcp` & `@modelcontextprotocol/server` via root `deno.json` `catalog` + `packages/service/package.json` (`"catalog:"`) + `deno.lock`; exports S3's implemented `@netscript/service/mcp` symbols (`5` runtime + `6` types = `11 ≤ 20`, while `src/mcp/types.ts` declares shared pure structural interfaces; `src/mcp/` = `6 ≤ 12`). Gates: `deno task deps:check`, `deno task docs:exports-drift`, `deno task arch:check`, `run-deno-doc-lint.ts --root packages/service` (exits `0` both combined & per-entrypoint because `mod.ts` does not reference MCP types yet), `publish:dry-run`. Negatives: BOTH orders of `mcpMeta`+`mcp.tool`, unmarked/disabled/bare `mcp.tool`/`internal`/`optional`/deprecated (`0` reg/exec), collision `TypeError`, invalid icon URI, sibling nested Blobs, error-without-`data` message truncation, stalled binary read cancelled+unlocked, empty iterator, infinite without `progressToken`, static `filterToolsForPrincipal` (`0` fallback calls), plus the `installResultCaps` `registerTool` wrapper (`maxResultBytes` on the text copy, `maxWireResultBytes` on the final result, progress-message byte caps, `isError` envelope passing SDK output validation; port of Probe M7). The S3 wrapper resolves `maxResultBytes` per tool from `mcpMeta({ maxResultBytes })` by registered tool name (falling back to the service default), and progress-overflow tests run under both `responseMode: 'json'` and `responseMode: 'auto'` (SSE). |
| **S4a** | `0.1.0` | S3, RFC 0012 Stage 2 (`#2671`) | `packages/service/src/builder/service-pipeline-wiring.ts`, `packages/service/src/middleware/procedure-auth.ts`, `packages/service/src/runtime/http-auth-edge-state.ts`, `packages/service/src/auth/auth-middleware.ts`, `packages/service/src/auth/contract/{contract-policy.ts,contract-authorizer.ts,contract-overlay-authorizer.ts}`, `packages/service/src/mcp/policy-admission.ts`, `packages/service/tests/mcp-policy-admission_test.ts` (**9 files**) | **Arch 4:** `F-1..F-19` via `deno task arch:check` (`src/mcp/` = `7 ≤ 12`), `run-deno-test.ts`. Negatives: all 6 authorizer matrix rows (`runWithHttpMcpDeferred` keeps `httpAuthzVerified === false`; **D1=A Row 5 MCP-ALS-scoped `isMcpAnonymousPath` on `buildServiceProcedureAuthConfig` + `enforceProcedureAuth`** executes `authentication: 'none'` with `0` authn calls over MCP while non-MCP RPC/in-process callers on the exact same procedure STILL invoke authenticator; overlay unmarked & non-contract authz fail at `build()`; strict fallback requires indexed path; lazy branch rejection at `start()` & first admission; strictly 1× authz + 1× quota over HTTP & non-HTTP). |
| **S4b** | `0.1.0` | S4a, `#1699` | `packages/service/src/middleware/service-cors.ts`, `packages/service/src/mcp/{mod.ts,mount.ts,http/handler.ts,http/guards.ts,http/exchange-auth.ts}`, `packages/service/src/builder/{service-builder.ts,service-builder-impl.ts}`, `packages/service/src/types.ts`, `packages/service/tests/mcp-http-guards_test.ts`, `.llm/harness/debt/arch-debt.md` (**11 files**) | **Arch 4:** adds `createMcpMount` + `ServiceMcpMount` (`validateSync` + `bindRuntime` + `handleHttp`), `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpCredentialsFactory` to `@netscript/service/mcp` (`16 ≤ 20`; `packages/service/mod.ts` `+0` exports; `src/builder/` stays `12/12` via `mcp/mount.ts`; `src/mcp/` = `9 ≤ 12` immediate children via `http/` subfolder of `3 ≤ 12`). Records `service-mcp-cross-subpath-type-ref-2712` in `.llm/harness/debt/arch-debt.md` (mirroring `sdk-in-process-transport-type-closure-451`). Gates: `deno task arch:check`, `run-deno-doc-lint.ts --root packages/service` JSON asserting `combinedExitCode === 0`, `summary.totalErrors === 0`, `combinedPrivateTypeRef === 0`, and `entrypointExitCodes["./src/mcp/mod.ts"] === 0` (standalone single-file `mod.ts` cross-subpath `private-type-ref` is expected under the `+0` root-export constraint), `publish:dry-run` (exit `0`), `deno info packages/service/mod.ts` disabled-MCP check (`0` MCP modules). Negatives: **D2=A split CORS preflight**, `GET`/`DELETE` `405`, **D3=B single combined exchange deadline (`504` on stalled body + unary body+handler combined-budget `TIMEOUT` + streaming reschedule)**, `413`, batch `400`, `subscriptions/listen` `-32601`, exact `Origin` `403`, prod fail-closed `Host`, pre-authn cookie-sink `503` (`0` `authenticate()`), **D5=B RFC 9728 metadata + `401` + `403 insufficient_scope` (`0` handler calls)**, **B7 HTTP `db` + `withContext` propagation**, custom `/custom/mcp`, route overlaps (`sync validateSync` throw in `build()`). |
| **S4c** | `0.1.0` | S4b, `#1701` *(refs [typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276), not blocking: S4c fences pending factories itself)* | `packages/service/src/mcp/{mod.ts,lifecycle.ts,stdio-server.ts}`, `packages/service/src/runtime/started-service.ts`, `packages/service/src/builder/{service-builder-impl.ts,service-listener.ts,service-shutdown.ts}`, `packages/service/src/presets/define-service.ts`, `packages/service/src/types.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/service/tests/mcp-lifecycle_test.ts`, `packages/plugin/tests/plugin-service-mcp_test.ts` (**12 files**) | **Arch 4 + Plugin:** completes `@netscript/service/mcp` (`18 ≤ 20` = `7` runtime + `11` types: adds `createServiceMcpStdioServer`, `ServiceMcpStdioHandle`; `src/mcp/` reaches **`11 ≤ 12`** immediate children). Gates: `deno task arch:check`, `run-deno-doc-lint.ts --root packages/service` JSON asserting `combinedExitCode === 0`, `summary.totalErrors === 0`, `combinedPrivateTypeRef === 0`, and `entrypointExitCodes["./src/mcp/mod.ts"] === 0` (structural `createServiceMcpStdioServer` service param keeps `./src/mcp/mod.ts` standalone clean!), `run-deno-doc-lint.ts --root packages/plugin` (exit `0`), `publish:dry-run` (exit `0`), `deno test` in BOTH `--unstable-no-legacy-abort` and default Deno abort mode (`#1701`). Negatives: same-Hono-owner delayed SSE & disconnect (`scopeEndCount === 1`), pending `factory()`/`extensionsSettled()` fenced on `stop()`, **D3=B `teardownGraceMs` hard shutdown**, unified `start()` & `serve()` 3-phase shutdown closing modern + legacy + `stdio` + in-memory sessions, non-coop unary `TIMEOUT` race, **B7 non-HTTP `db` auto-injection + explicit `options.context` + `MCP_NON_HTTP_CONTEXT_REQUIRED` fail-closed negative**, dual-router plugin binding canonical nested `router` only. |
| **S5** | `0.1.0` | S4c, `#248`, [#2832](https://github.com/rickylabs/netscript/issues/2832) *(workspace OTel `api ^1.10.0` / `instrumentation ^0.302.0`, required by the `@orpc/opentelemetry` peer floor fixed in middleapi/orpc#2594)* | `deno.json`, `deno.lock`, `packages/telemetry/package.json`, `packages/telemetry/src/orpc/{mcp-mod.ts,mcp-telemetry-plugin.ts}`, `packages/telemetry/tests/mcp-telemetry-plugin_test.ts`, `packages/service/src/mcp/registrar.ts`, `packages/service/tests/mcp-telemetry_test.ts`, `docs/site/reference/telemetry/index.md` (**9 files**) | **Arch 2 + Arch 4:** builds on the OTel pins from #2832 (`@opentelemetry/api@^1.10.0`, `@opentelemetry/instrumentation@^0.302.0`) + adds `@opentelemetry/core` on the same OTel line in root `deno.json` `catalog` + `packages/telemetry/package.json` + `deno.lock` (`tracing-plugin.ts` already swapped to `@orpc/opentelemetry` in `#2672`); completes `@netscript/telemetry/mcp` (`6 ≤ 20`, zero F-16 growth on `telemetry/src/`) and updates `docs/site/reference/telemetry/index.md` (`mode: 'complete'`). Gates: `deno task arch:check`, `deno task deps:check`, `deno task docs:exports-drift`, `run-deno-doc-lint.ts --root packages/telemetry` (exit `0`), `publish:dry-run`. Negatives: `after: ['~tracing']` explicit `SpanKind.SERVER` span parenting `SpanKind.INTERNAL` oRPC child, **D4=A `@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator`** (Probe M5's malformed `%` baggage checks re-run on the #2832 line, no `URIError`, BOTH `_meta` & HTTP fallback filtered), **D4=A outer `routingInterceptors` async-iterator `onFinish` ending `SpanKind.SERVER` strictly post-drain**, pull + cleanup ALS detachment, keys-only redaction, `#248` client/server correlation. |
| **S6** | `0.1.0` | S4c, S5, `#2581` (landed PR `#2590`) *(optional non-blocking: `#1137`)* | `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`, `plugins/ai/README.md`, `packages/service/README.md`, `docs/site/services-sdk/mcp.md`, `docs/site/ai/mcp.md` (**5 files**) | **Integration + Docs + Release:** live `plugins/ai` (`plugin ai mcp add orders --service orders --path /api/mcp --auth ORDERS_MCP_TOKEN`) + `@netscript/ai/mcp` calling real `withMcp(createMcpMount(...))` service with authn/authz + OAuth metadata + `deno task e2e:cli` + `deno task docs:links` + `deno task docs:readme:check`. |

---

## Drawbacks

1. **Pre-GA upstream churn & upstream bug gates:** `@orpc/mcp` is currently `2.0.0-beta.54` and `@modelcontextprotocol/server` is `2.4.0`. One upstream bug stays open ([modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276)), and S4c fences it itself. The two oRPC reports are settled: [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593) was fixed upstream (peer floor raised; NetScript follows in [#2832](https://github.com/rickylabs/netscript/issues/2832)), and [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) was declined, so the result caps are NetScript code (§5). Isolating `@orpc/mcp` behind structural `ServiceMcpMount` (`B7`) and tracking live betas in Slice S2 absorbs churn without double-encoding (`D3=B`).
2. **Additional dependency in `@netscript/service` at `0.1.0`:** Adds `@orpc/mcp` and `@modelcontextprotocol/server@2.x` via root `deno.json` `catalog` + `packages/service/package.json` (`"catalog:"`) to `packages/service/src/mcp/` (strictly isolated behind `@netscript/service/mcp` so services not importing `./mcp` load zero MCP modules).
3. **Auth, context, & lifecycle coordination seams:** Transferring `RequestPrincipalScope` ownership, adding `runWithHttpMcpDeferred` + MCP-ALS-scoped `mcpAnonymousPaths`, intersecting MCP CORS preflight (`D2=A`), propagating `db`/`withContext` across HTTP and non-HTTP mounts (`B7`), unifying `serve()`/`start()` shutdown with `teardownGraceMs` hard teardown, and enforcing single-pass bounds require dedicated adversarial tests (Slices S3–S4c).
4. **OTel pin move before S5 ([#2832](https://github.com/rickylabs/netscript/issues/2832)):** the `@orpc/opentelemetry` peer floor fixed upstream (middleapi/orpc#2594) needs `@opentelemetry/api >=1.10.0` and `@opentelemetry/instrumentation >=0.302.0`, the OTel 3.x line, which needs Node `>=22.15` for Node consumers. The move is its own issue so S5 stays small; S5 then adds `@opentelemetry/core` on that line via `catalog:` in `packages/telemetry/package.json`.

---

## Rationale and alternatives

1. **Rely solely on OpenAPI→MCP (`#1126` / `#1139`) for runtime agents:** *Rejected.* Adds an extra HTTP hop, cannot share in-process contract authz/quotas cleanly, lacks native `AsyncIteratorObject` progress & `AbortSignal` cancellation, and requires exposing OpenAPI on internal services.
2. **Place `createMcpMount` inside Layer 2 `@netscript/mcp`:** *Rejected.* `@netscript/mcp` depends on `@netscript/fresh-ui/registry`, `@netscript/aspire`, `@netscript/plugin/health`, and `@netscript/telemetry/query` for dev/CLI tooling; importing it into production services violates layering.
3. **Re-export MCP mount types from `packages/service/mod.ts` or wire `@orpc/mcp` directly in `service-builder-impl.ts`:** *Rejected.* Re-exporting from `packages/service/mod.ts` grows an already-over-cap F-5 entrypoint (134 symbols), and direct wiring loads `@orpc/mcp` even for services that never use MCP. Keeping `types.ts` referenced via `import type` and giving `ServiceMcpMount` structural sync `validateSync` + async `bindRuntime` + `handleHttp` (`B7`, adapting `StreamProxyMount`'s port-isolation pattern) yields **+0 exports on `mod.ts`**, passes full-export-map `deno doc --lint` + `deno publish --dry-run`, propagates full `db` + `withContext` context, and loads zero MCP modules when disabled.
4. **Double-encode `OpenAPIJsonSerializer` output inside an interceptor (`D3=B` Alternative A):** *Rejected by owner.* Re-running the serializer and a second `JSON.stringify` on every call costs latency and allocations. The first revision made [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) a merge blocker instead; after upstream declined it (closed not planned), the owner ratified on 2026-12-05 the maintainer-suggested `server.registerTool` wrapper (§5), which measures the final result once and never re-serializes the payload.
5. **Stay on the OTel 2.x pins (`@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`) with the next `@orpc/opentelemetry`:** *Rejected (2026-12-05).* It loads on `2.0.0-beta.54`, but upstream raised the peer floor (middleapi/orpc#2594) and Deno would not enforce it, leaving a pair upstream no longer supports. The workspace moves first in [#2832](https://github.com/rickylabs/netscript/issues/2832).
6. **Serve only `2026-07-28` (`legacy: 'reject'`) by default:** *Rejected.* Breaks `@netscript/ai/mcp` (prior to `#1702`) and existing `2025-11-25` MCP clients; serving both eras from one factory with our `AuthInfo` bridge costs nothing while still allowing `legacy: 'reject'`.

---

## Breaking changes and migration

- **Milestone `0.0.11` (Slices S0–S1):** **Zero breaking changes.** `@netscript/contracts/mcp` and `@netscript/telemetry/mcp` attributes are strictly additive.
- **Milestone `0.1.0` (Slices S3–S6):** Rides the coordinated pre-1.0 cut-over alongside **oRPC v2 GA ([RFC 0013](./0013-orpc-v2-readiness.md), `#2672`), Drizzle v1 ([RFC 0019](./0019-drizzle-v1-database-architecture.md)), and Fresh 3 ([RFC 0017](./0017-fresh3-unified-web-runtime.md))** (on the OTel pins from [#2832](https://github.com/rickylabs/netscript/issues/2832)).
- **Contract migration from `0.0.11` to `0.1.0`:** Zero source edits required for `.meta(mcpMeta({ enabled: true, ... }))` calls—identical replace semantics hold in both versions, while `netscript migrate orpc-v2` migrates `.route(...)` → `.meta(routeMeta(...))` per RFC 0013.

---

## Prior art

- **RFC 0009 (`withStreamProxy`, `packages/service/src/builder/stream-proxy-mount.ts:40-58`):** Port-isolation pattern (`StreamProxyMount`) adapted by `ServiceMcpMount`, plus build-time overlap checks, pre-authn request-state handoff, and fail-closed `setCookies`/`responseHeaders` rules.
- **RFC 0012 (`rfcs/0012-orpc-router-client-pipeline.md`, PR `#2711`):** `VerifiedPrincipalRecord`, `RequestPrincipalScope`, `enforceProcedureAuth`, `buildServiceProcedureAuthConfig`, pre-authenticator cookie-sink check, `withProcedureRateLimit`, `StartedService`, and `cleanAsyncRoot` + `wrapDetachedAsyncIterator`.
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`, PR `#2674` & S3 PR `#2709`):** Browser-safe `defineMeta` helpers, scoped CORS preflight header injection (`service-cors.ts:83-105`), `@orpc/otel` → `@orpc/opentelemetry` swap in `tracing-plugin.ts`, `#2714`, `chore/orpc-v2-shadow`, and `0.0.11` → `0.1.0` staged rollout.
- **Epic `#1698` (`#1699`, `#1701`, `#1702`) & `@modelcontextprotocol/server@2.4.0`:** Dual-era `createMcpHandler`, `hostHeaderValidationResponse`, `oauthMetadataResponse`, `bearerAuthChallengeResponse`, `requireScopes`, and Deno HTTP abort conformance.
- **`@netscript/mcp` (`packages/mcp/src/application/runner/mcp-server.ts`):** Token/byte-bounded MCP tool results (`DEFAULT_TRUNCATION_POLICY`).

---

## Unresolved questions

All `D1`–`D5` and Round 3 `B2`–`B8` design questions are resolved in this revision; only external upstream GA items remain tracked:

1. **Upstream `@orpc/mcp@2.0.0` GA:** verified on `2.0.0-beta.54`; beta-to-GA shifts are tracked in Slice S2 on `chore/orpc-v2-shadow` before S3 lands. No upstream issue gates S3 (middleapi/orpc#2592 was declined; the result caps are NetScript code).
2. **Upstream [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276)** (`createMcpHandler.close()` misses requests still awaiting `factory()`; runtime-confirmed on `2.4.0`): S4c's factory closing fence covers it. Once upstream ships a fix, the fence can be dropped.
3. **Final acceptance:** `RFC 0016` number assigned (`rfcs/0016-orpc-v2-auto-mcp.md`); Fable 5.2 Round 1 blocking findings + advisories remediated (`11→16→18` export progression, OTel pin move in #2832, single combined exchange deadline, NetScript-owned result caps + no double-encoding, sync/async `ServiceMcpMount` + `db`/`withContext` + MCP-ALS-scoped `mcpAnonymousPaths`, zero F-16 folder growth, and complete S0–S6 inventories).

---

## Future possibilities

- **MCP `resources` and `prompts` exposure** via `@netscript/contracts/mcp`.
- **Full `plugins/auth` interactive consent & client registration workflows** layered cleanly on top of `0.1.0`'s RFC 9728 Resource Server (`options.oauth`) seam.
- **Dynamic tool catalogs & `notifications/tools/list_changed` / `subscriptions/listen`** backed by `createMcpHandler`'s `ServerEventBus` once authenticated subscription lifecycles are designed.
- **Per-tool MCP execution budgets & cost telemetry (`#950`)** feeding NetScript's agent-runtime control plane.
