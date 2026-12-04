---
rfc: 0016
title: oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)
status: Draft
authors: ["@rickylabs"]
created: 2026-11-29
tracking-issue: https://github.com/rickylabs/netscript/issues/2712
target-milestone: 0.0.11
---

# oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)

> **Status: Revised Draft (`rfc: 0016`, Owner-Ratified `D1=A, D2=A, D3=B, D4=A, D5=B`).** Tracking issue [#2712](https://github.com/rickylabs/netscript/issues/2712) tracks child implementation slices. Every statement about current NetScript or upstream behavior below is tagged as **source-inspected** (against `origin/main` `0b400469f` with Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, and `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`, `@opentelemetry/core@3.1.2`, `@opentelemetry/api@1.10.0`, and `@modelcontextprotocol/server@2.4.0`) or **measured** (from the standalone empirical probe suite in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts) and [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts), executed with `--no-lock --no-config` and zero workspace edits); target architecture and phased delivery steps are tagged as **derived**. Companion RFCs: [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`), [RFC 0017](./0017-fresh3-unified-web-runtime.md), and [RFC 0019](./0019-drizzle-v1-database-architecture.md). **Release gate constraint:** `0.1.0` runtime activation does **not** land until **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** land (and final post-`toCallToolResult` `B5` wire-size enforcement in `0.1.0` is explicitly gated on [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)).
>
> **Ratified Owner Design Decisions (`D1`–`D5`):**
> - **`D1 = Option A` (Row 5 authn-only `authentication: 'none'`):** `buildServiceProcedureAuthConfig` (`service-pipeline-wiring.ts`) and `enforceProcedureAuth` (`procedure-auth.ts`) bind an explicit `mcpAnonymousPaths` set for admitted `authentication: 'none'` MCP procedures so public MCP tools execute with **`0` authenticator calls** on Row 5 (`withAuthn` without `withAuthz`).
> - **`D2 = Option A` (Scoped MCP CORS preflight):** `service-cors.ts` (`isMcpPreflightTarget`) intersects service CORS origins with `mount.options.allowedOrigins` on MCP preflight so origins excluded by `mcp.allowedOrigins` receive `204` **without** `Access-Control-Allow-Origin` on `OPTIONS` (matching `POST` `403`), while non-MCP routes retain standard service CORS.
> - **`D3 = Option B` (Single exchange deadline + upstream issue tracking):** One end-to-end exchange deadline governs HTTP admission & bounded body read (`504`) through execution into `teardownGraceMs` hard-shutdown teardown (failing closed if stalled cleanup hangs). Target byte caps remain in this RFC, while `0.1.0` final post-`toCallToolResult` `B5` wire-size enforcement is explicitly gated on upstream [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) (no double-encoding wrapper). Companion upstream gaps filed at [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276) and [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593).
> - **`D4 = Option A` (`@opentelemetry/core` propagators, streaming `onFinish` spans, structural `ServiceMcpMount` seam, S2 shadow fix):** Real `W3CTraceContextPropagator` + `W3CBaggagePropagator` handle malformed `%` headers gracefully; single outer `routingInterceptors` wrapper ends `SpanKind.SERVER` strictly in async-iterator `onFinish`; `ServiceMcpMount` carries structural validation/binding methods mirroring `StreamProxyMount` (`+0` exports on `service/mod.ts`); S2 resolves against `chore/orpc-v2-shadow`'s catalog.
> - **`D5 = Option B` (OAuth 2.1 RFC 9728 + `insufficient_scope` + static `filterToolsForPrincipal` in `0.1.0`):** Nested inside `ServiceMcpOptions` (`@netscript/service/mcp` stays `18 ≤ 20` exports, zero `plugins/auth` dependency), using `@modelcontextprotocol/server@2.4.0` OAuth helpers + pure static side-effect-free `filterToolsForPrincipal` (`0` fallback authz calls).

---

## Summary

oRPC v2 ships `@orpc/mcp`, a first-party adapter (`McpRegistrar`) that projects oRPC routers directly onto `@modelcontextprotocol/server@2.x` (`McpServer`) with JSON Schema derivation, OpenAPI metadata fallback, `AsyncIteratorObject` progress notifications, cancellation propagation, and W3C `traceparent` forwarding. However, adopting raw `@orpc/mcp` directly inside NetScript exposes **seven empirically verified hazards** (**source-inspected** & **measured** against `@orpc/mcp@2.0.0-beta.54` and `@modelcontextprotocol/server@2.4.0` on Deno `2.9.8`): (1) `McpRegistrar` is **default-allow**, exposing every router procedure—including `access: { audience: 'internal' }` and unmarked routes—unless filtered, and reading `meta['~mcp/tool']` directly so a trailing `mcp.tool(...)` overrides NetScript metadata unless projected through an authoritative seam; (2) `@orpc/mcp` imports `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe, server-free invariant; (3) Hono's `createAuthnMiddleware` `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` before or during SSE tool execution, `createMcpHandler` clones `Request` before its `2025-11-25` legacy fallback (breaking `WeakMap<Request>`), `withAuthn`-only (`contractAuth: undefined`) calls authenticators even on `authentication: 'none'`, and naive mount-level HTTP authorization would trigger RFC 0012's `httpAuthzVerified` fast paths in `procedure-auth.ts:144-155`; (4) SDK `2.4.0`'s `handler.close()` still closes only started modern `inflight` instances—missing legacy `2025-11-25` exchanges and requests still awaiting `factory()` or `extensionsSettled()` ([typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276))—`serve()` uses a separate listener path (`service-builder-impl.ts`), and `TimeoutHandlerPlugin` alone does not abort stalled body reads, non-cooperative unary promises, stalled binary stream reads, or stalled `stream.cancel()` teardown; (5) `McpRegistrar` has no payload or projected-wire ceiling (post-`toCallToolResult` wire enforcement tracked in [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)), duplicates JSON with double-escaping into `content[0].text` + `structuredContent`, embeds arbitrary `Blob`/`ReadableStream` values on success and error, fails validation on empty `AsyncIteratorObject`s, and does not bound infinite pub-sub iterators; (6) upstream `METHOD_ANNOTATIONS` omits `destructiveHint` on `DELETE` and `GET`; and (7) `@orpc/opentelemetry@2.0.0-beta.54` calls `startSpan` with `options = undefined` (`SpanKind.INTERNAL`), orders plugins via topological `before`/`after` (not numeric `order`), and pulls `@opentelemetry/instrumentation@>=0.300.0` whose peer constraint fails ESM load on `@opentelemetry/api@1.9.1` ([middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)).

This RFC specifies a **fail-closed, contract-driven, router-native MCP surface** with **zero F-5 symbol growth on every existing entrypoint** (**derived**): browser-safe `@netscript/contracts/mcp` (`7` symbols ≤ 20; `+0` on `contracts/mod.ts`); `@netscript/service/mcp` (`18` symbols ≤ 20; **`+0` on `service/mod.ts`** via pure-type `packages/service/src/mcp/types.ts` verified passing full-export-map `deno doc --lint` and `deno publish --dry-run`) exporting `createMcpMount(...)` (returning structural `ServiceMcpMount` with validation/binding methods mirroring `StreamProxyMount`) passed into `ServiceBuilder.withMcp(mount)` / `defineService({ mcp })` / `createPluginService({ mcp })` (so services with MCP disabled load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules); strict binding to the single RFC 0012 policy-wrapped canonical nested router with distinct mount deferral (`runWithHttpMcpDeferred`, never `httpAuthzVerified`), explicit `mcpAnonymousPaths` for Row 5 public tools (`D1=A`), scoped MCP CORS preflight intersection (`D2=A`), single end-to-end exchange deadline + `teardownGraceMs` hard shutdown + `middleapi/orpc#2592` wire-cap gate (`D3=B`), OAuth 2.1 RFC 9728 metadata + `401`/`403` `insufficient_scope` challenges + pure static `filterToolsForPrincipal` (`D5=B`), unified shutdown across `start()`, `serve()`, HTTP SSE, stdio, and in-memory bridges, dual payload + projected-wire output ceilings, and explicit `SpanKind.SERVER` OTel telemetry on `@netscript/telemetry/mcp` (`6` symbols ≤ 20; `+0` on `attributes.ts` and `orpc.ts`) with `@opentelemetry/core` W3C propagators and async-iterator `onFinish` completion (`D4=A`). Additive `0.0.11` metadata and telemetry constants land first, shadow-branch verification runs on `chore/orpc-v2-shadow`, and runtime execution ships in `0.1.0` alongside **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.

---

## Motivation

### Why router-native MCP exposure matters (**source-inspected**)

NetScript services already define strongly typed, schema-validated, contract-authorized oRPC procedures (`@netscript/contracts` + `@netscript/service`), and NetScript already ships two complementary MCP capabilities:

1. **Dev-time introspection (`@netscript/mcp`, `#1126`):** `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts` fetches live `/api/openapi.json` documents out-of-band so coding agents can inspect running services without modifying service code. Execution (`invoke_service_operation`, `#1139`) is intentionally F2-gated for dev-time exploration.
2. **Runtime AI MCP client & Aspire service discovery (`@netscript/ai/mcp`, `plugins/ai`, PR `#2590`):** `@netscript/ai/mcp` consumes remote Streamable HTTP MCP servers via `StreamableHttpMcpTransport`, and `plugins/ai` (`plugin ai mcp add <id> --service <name> --path <path> --auth <ENV>`) discovers first-party NetScript services through Aspire environment variables.

What is missing is the **service-side runtime producer**: exposing a NetScript service's domain operations to runtime AI agents or external MCP clients currently requires hand-writing a separate `McpServer`, duplicating Zod schemas, manually wiring authn/authz/quotas, and re-implementing error masking, progress notifications, cancellation, and tracing—drifting away from the oRPC contract.

### Why raw `@orpc/mcp` cannot be dropped in unguarded (**source-inspected** & **measured**)

Source inspection of `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`, and `@modelcontextprotocol/server@2.4.0`, backed by standalone probes (`Probes M1–M6` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts)) and a browser-lib `isolatedDeclarations` check ([mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts)), exposes seven concrete pitfalls:

1. **Default-allow exposure & raw `~mcp/tool` drift (`registrar.js:79,145-153`, source-inspected & measured in Probe M1):** Omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and deprecated operations. Moreover, `McpRegistrar` reads `meta['~mcp/tool']`, so a trailing `.meta(mcp.tool({ name: 'other' }))` after `mcpMeta(...)` alters the registered tool name unless NetScript projects `meta['mcp']` authoritatively before registration.
2. **Contract layer contamination (`@orpc/mcp/package.json`, source-inspected):** `@orpc/mcp` depends on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe boundary.
3. **HTTP authn, legacy `request.clone()`, and RFC 0012 `httpAuthzVerified` bypass hazards (`index.mjs:95,136,1173`, `auth-middleware.ts:178-180`, `procedure-auth.ts:144-155,339-417`, source-inspected & measured in Probe M3):**
   - `createMcpHandler` settles SSE `Response`s *before* or *during* tool execution, so Hono's `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` prematurely.
   - `classifyEntryRequest` calls `request.clone()` before invoking `serveLegacyRoute`, breaking `WeakMap<Request>` identity on every `2025-11-25` call.
   - `enforceProcedureAuth` fast-paths overlay unmarked leaves, non-contract authz, and unindexed leaves whenever `isHttpAuthzVerifiedForService` is `true`, and rejects non-contract authz (`hasNonContractAuthz`) or unmarked overlay leaves when `httpAuthzVerified` is `false`.
4. **Incomplete upstream shutdown, separate `serve()` listener path, & non-cooperative deadlines (`createMcpHandler.ts`, `service-builder-impl.ts`, `timeout.js:10-61`, source-inspected & measured in Probes M3 & M4):** SDK `2.4.0`'s `handler.close()` tracks only started modern `inflight` exchanges—missing legacy `2025-11-25` exchanges and requests awaiting `factory()` or `extensionsSettled()` ([typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276)); `ServiceBuilder.serve()` bypasses `startServiceLifecycle`; and `TimeoutHandlerPlugin` alone does not abort stalled HTTP request body reads, non-cooperative unary promises, stalled binary stream reads, or stalled `stream.cancel()` teardown.
5. **Unbounded representations & wire expansion (`registrar.ts:210-558`, source-inspected & measured in Probes M2 & M4, tracked upstream at [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)):** `McpRegistrar` enforces no payload or projected-wire limit, calls `toCallToolResult` after interceptors return (so exact final wire-size gating waits on `middleapi/orpc#2592`), duplicates JSON with double-escaping into `content[0].text` + `structuredContent`, buffers top-level `ReadableStream`s unboundedly via `new Response(stream).blob()`, embeds nested `Blob`s on success and error, allows arbitrarily large defined-error `message`s even without `data`, fails validation on empty `AsyncIteratorObject`s, and loops forever on infinite pub-sub iterators.
6. **OpenAPI annotation delta (`registrar.ts:17-23`, source-inspected & measured in Probe M1):** `METHOD_ANNOTATIONS` omits `destructiveHint: true` for `DELETE` and `destructiveHint: false` for `GET`/`HEAD`.
7. **OTel `SpanKind`, plugin ordering, & `@opentelemetry/api` peer crash (`tracer.js:56`, `plugin.js:6-36`, measured in Probe M5 & [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)):** `@orpc/opentelemetry@2.0.0-beta.54` starts spans with `options = undefined` (`SpanKind.INTERNAL`), oRPC v2 `sortPlugins` uses topological `before`/`after` (not numeric `order`), and `@opentelemetry/instrumentation@>=0.300.0` requires `peer @opentelemetry/api@>=1.10.0 <1.11.0`, failing ESM load on `@opentelemetry/api@1.9.1`.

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

#### 1.1 Dependency invariant & F-5 entrypoint placement (**source-inspected** & **derived**)
- `packages/contracts/mod.ts` currently exports **76** symbols (**measured** via `deno doc --json`), exceeding Doctrine F-5's 20-symbol cap. MCP metadata therefore lives on a dedicated subpath **`@netscript/contracts/mcp`** (`packages/contracts/mcp.ts`, registered in `packages/contracts/deno.json`), exporting **7 total symbols (≤ 20)** while adding **`+0` exports** to `packages/contracts/mod.ts` (only adding optional `readonly mcp?: NetScriptMcpMeta` inside existing `NetScriptProcedureMeta` in `packages/contracts/src/domain/procedure-meta.ts`).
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
| **5. Authn-only (`withAuthn`, no `withAuthz`, D1=A)** | `'service-default'` authenticates at edge; `'per-procedure'` per credential/tool | Admitted only if every opted-in leaf declares `access.authentication: 'none' \| 'required'`, declares **no** `authorization.scopes`/`roles` (else throws `MCP_SCOPES_WITHOUT_AUTHZ`), and has `audience !== 'internal'`. During MCP build/prepare, admitted `authentication: 'none'` canonical procedure keys populate **`mcpAnonymousPaths: ReadonlySet<string>`** passed into `buildServiceProcedureAuthConfig()` (`service-pipeline-wiring.ts`). | `enforceProcedureAuth` (`procedure-auth.ts:125-135`): checks `config.mcpAnonymousPaths?.has(procedureKey) === true` alongside `policy?.authentication === 'none'` so public MCP tools skip authentication (`0` authenticator calls, **measured** in Probe M2!), while protected leaves verify principal + 1× quota (`contractAuth: undefined`, `hasNonContractAuthz: false`). |
| **6. Explicitly public (`auth: { public: true, reason }`)** | Anonymous HTTP (Host/Origin/body limits active) | Every opted-in leaf MUST omit auth requirements or declare `access: { authentication: 'none' }`; any leaf requiring auth, scopes, roles, or `audience: 'internal'` throws `MCP_REQUIRES_AUTHN`. | `line 125` allows public execution + 1× `withProcedureRateLimit` if configured. |

#### 2.3 Validation timing & fail-closed filter (**derived**, verified in Probes M1 & M2)
- **Synchronous `build()`:** Walks eager router branches (`traverseContractProcedures`), validates §2.2 rules + icon URIs + tool-name collisions + route overlaps + Host policy, and notes any `Lazy` branches.
- **`async start()` / `async serve()`:** Eagerly runs `await mcpRuntime.prepare()` (resolving all `Lazy` branches through `projectAuthoritativeMcpRouter`, validating every resolved leaf against §2.2, and freezing the validated tool catalog) **before** opening the listener or returning `StartedService`.
- **Direct `ServiceApp.fetch()` (without `start()`/`serve()` on lazy router):** Runs `mcpRuntime.prepare()` inside a single-flight lock on first admission, clearing the promise on failure (never caching a broken route table). Defense-in-depth `createNetScriptMcpFilter` always returns literal `false` for denied leaves (`0` registered, `0` executed; **measured** for lazy internal branch in Probe M2).
- **Enriched OpenAPI annotations (proved in Probe M1):** `projectAuthoritativeMcpRouter` enriches upstream `@orpc/mcp`'s `METHOD_ANNOTATIONS` (which omits `destructiveHint`): `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true, destructiveHint: false }`; `PUT` → `{ idempotentHint: true }`; `DELETE` → `{ idempotentHint: true, destructiveHint: true }` (always overridable by explicit `mcpMeta({ annotations })`; downstream confirmation UX is client-dependent per the MCP spec).

---

### §3. Public surface (zero F-5 debt growth), HTTP matrix, credentials, and CORS/Origin/Host

#### 3.1 F-5 / JSR public surface reconciliation (**source-inspected** & **measured**)
Doctrine **F-5** (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:245-255`) caps total exported symbols (including types) at **≤ 20 per entrypoint**. Independent `deno doc --json` baseline counts at `0b400469f`: `packages/contracts/mod.ts` = `76`, `packages/service/mod.ts` = `134`, `packages/telemetry/attributes.ts` = `65`, `packages/telemetry/orpc.ts` = `24`.

By placing pure structural types in internal `packages/service/src/mcp/types.ts` (referenced via `import type` by `ServiceBuilder`/`DefineServiceOptions`/`StartedService` and re-exported publicly on `@netscript/service/mcp`), **every existing over-cap entrypoint has a `+0` symbol delta**, verified empirically to pass **both** full-export-map `deno doc --lint` (matching `.llm/tools/run-deno-doc-lint.ts:200`) **and** `deno publish --dry-run` with exit `0`!

| Entrypoint | Baseline | Planned Delta | Total After | Exported Symbols (Exact Final Inventory at `0.1.0`) | F-5 / JSR Status |
|---|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | 76 | **+0** | 76 | *(none added; only optional `mcp?: NetScriptMcpMeta` field on existing `NetScriptProcedureMeta`)* | **+0 delta** |
| `@netscript/contracts/mcp` *(new, S1)* | 0 | **+7** | **7 ≤ 20** | Runtime (2): `mcpMeta`, `getMcpMeta`. Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`. | **F-5 PASS** |
| `@netscript/telemetry/attributes` & `/orpc` | 65 / 24 | **+0 / +0** | 65 / 24 | *(none added)* | **+0 delta** |
| `@netscript/telemetry/mcp` *(new, S1/S5)* | 0 | **+6** | **6 ≤ 20** | Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5). Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5). | **F-5 PASS** |
| `@netscript/service` (`mod.ts`) | 134 | **+0** | **134** | *(no new root exports! `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, and `StartedService.mcp?: StartedMcpSurface` reference `packages/service/src/mcp/types.ts` via `import type`, exported publicly on `@netscript/service/mcp`)* | **+0 delta** (full export-map `doc --lint` + `publish --dry-run` exit 0) |
| `@netscript/service/mcp` *(new, S3→S4c)* | 0 | **+18** | **18 ≤ 20** | **S3 (11 = 5 runtime + 6 types):** `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, `ServiceMcpRegistrar`, `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`. **S4b (+2 → 13):** `createMcpMount`, `ServiceMcpMount` (structural binding/validation methods `B7` live inside `ServiceMcpMount` with `+0` extra exports). **S4c (+5 → 18):** `createServiceMcpStdioServer`, `StartedMcpSurface` (with `createInMemoryBridge(...)` method), `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpCredentialsFactory` (`D5=B` `oauth` & `filterToolsForPrincipal` nest inside `ServiceMcpOptions` with **`+0` extra exports**!). | **F-5 PASS (≤ 20 at every slice!)** |
| `@netscript/mcp` (Layer 2) | unchanged | **+0** | unchanged | Dev-time OpenAPI introspection (`#1126`/`#1137`/`#1139`), docs, CLI only; never imported by `@netscript/service`. | **Layering preserved** |

**Locked final 18-symbol export map of `@netscript/service/mcp` (`7` runtime + `11` types = `18 ≤ 20`):**
- Runtime (7): `createServiceMcpRegistrar` (S3), `createNetScriptMcpFilter` (S3), `ServiceMcpConfigError` (S3), `MCP_DEFAULTS` (S3), `MCP_ERROR_CODES` (S3), `createMcpMount` (S4b), `createServiceMcpStdioServer` (S4c) — while in-memory bridging lives on `StartedMcpSurface.createInMemoryBridge(...)` (keeping runtime exports at 7 and total at **18 ≤ 20**!).
- Types (11): `ServiceMcpRegistrar` (S3), `ServiceMcpAuthMode` (S3), `ServiceMcpOptions` (S3), `ServiceMcpToolInfo` (S3), `ServiceMcpFilterOptions` (S3), `ServiceMcpErrorCode` (S3), `ServiceMcpMount` (S4b), `StartedMcpSurface` (S4c), `ServiceMcpStdioOptions` (S4c), `ServiceMcpStdioHandle` (S4c), `ServiceMcpCredentialsFactory` (S4c) — all vendor-free structural interfaces!

**Locked vendor-free structural interfaces (`packages/service/src/mcp/types.ts`):**
```ts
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
  readonly maxWireResultBytes?: number;            // default 163_840 (160 KiB projected CallToolResult JSON)
  readonly maxProgressEventBytes?: number;         // default 16_384 (16 KiB)
  readonly maxExchangeProgressBytes?: number;      // default 262_144 (256 KiB)
  readonly maxProgressEvents?: number;             // default 256 (counted even without progressToken)
  readonly allowBinaryResults?: boolean;           // default false
  readonly maxBinaryBytes?: number;                // default 262_144 (256 KiB aggregate raw bytes)
  readonly maxTraversalDepth?: number;             // default 32
  readonly timeoutMs?: number;                     // default 30_000
  readonly streamingTimeoutMs?: number;            // default 120_000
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

/**
 * Opaque structural mount port passed into `ServiceBuilder.withMcp(mount)` (B7: mirrors
 * `StreamProxyMount` so `service-builder-impl.ts` never imports `@netscript/service/mcp` runtime!).
 */
export interface ServiceMcpMount {
  readonly kind: 'netscript.service.mcp-mount';
  readonly options: Readonly<ServiceMcpOptions>;
  /** Validates config/policy/overlap and prepares the bound MCP runtime before HTTP/lifecycle wiring. */
  prepareAndBind(binding: Readonly<{
    readonly serviceName: string;
    readonly serviceId: symbol;
    readonly router: unknown;
    readonly hasHttpOriginCheck?: boolean;
  }>): Promise<{
    readonly path: `/${string}`;
    readonly transport: 'http' | 'none';
    readonly mcpAnonymousPaths: ReadonlySet<string>;
    readonly mountOrigins?: readonly string[];
    readonly surface: StartedMcpSurface;
    handleHttp?(request: Request): Promise<Response>;
    close(): Promise<void>;
  }>;
}

export interface ServiceMcpStdioOptions {
  readonly credentials?: ServiceMcpCredentialsFactory;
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

export function createMcpMount(options?: ServiceMcpOptions): ServiceMcpMount;
export function createServiceMcpStdioServer(
  service: StartedService,
  options?: ServiceMcpStdioOptions,
): Promise<ServiceMcpStdioHandle>;
```
- **Disabled-MCP import behavior:** Because `ServiceBuilder.withMcp` references only pure-type `packages/service/src/mcp/types.ts`, services that do not import `@netscript/service/mcp` load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules (verified via `deno info` in S4b).

#### 3.2 Complete HTTP guard order, bounded single-pass parsing, and method/era/auth matrix (**measured** in Probe M3)

Exact HTTP execution order on `mcpPath` (default `/api/mcp`):
1. **Outermost Hono CORS (`packages/service/src/middleware/service-cors.ts:83-105`, D2=A / B3):** Mirroring `isRpcPreflightTarget`, `createServiceCorsMiddleware` receives `isMcpPreflightTarget` and `mount.options.allowedOrigins`: on `OPTIONS` preflight to `mcpPath`, it appends `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` to explicit `allowHeaders` AND **intersects** the resolved service origin with `mcp.allowedOrigins` (when configured). Origins permitted by the service generally (e.g. `https://service.acme.example`) but excluded from `mcp.allowedOrigins` receive `204` **without** `Access-Control-Allow-Origin` on `OPTIONS` (matching `POST` `403`, `0` authn), while non-MCP routes (e.g. `/api/orders`) retain standard service CORS (**measured** in Probe M3).
2. **Method gate + RFC 9728 OAuth discovery (`D5=B`):** When `options.oauth` is configured, `GET`/`OPTIONS`/`HEAD` on `/.well-known/oauth-protected-resource<mcpPath>` (and `/.well-known/oauth-authorization-server`) are served via `@modelcontextprotocol/server@2.4.0`'s `oauthMetadataResponse(...)` with `scopes_supported` statically collected from exposed procedures' `access.authorization.scopes` (`200` on `GET`, `405` on `POST`, `204` on `OPTIONS`; **measured** in Probe M6). On `mcpPath` itself, any method other than `POST` (`GET`, `DELETE`, `PUT`, `PATCH`, `HEAD`) returns **HTTP `405 Method Not Allowed`** (`Allow: POST, OPTIONS`; `0` authn/tool dispatch, matching stateless `createLegacyStatelessFallback`).
3. **`Host` DNS-rebinding gate:** Validates `Host` against `allowedHosts` (`403` on missing/invalid/foreign `Host`). When `allowedHosts` is omitted and `disableHostValidation !== true`: in production (`NETSCRIPT_ENV=production` / `DENO_ENV=production`) or on non-loopback `serve({ hostname })`, `build()`/`serve()` **throws `MCP_ALLOWED_HOSTS_REQUIRED`**; in non-production (`development`/`test`, including direct `build().fetch()` without a listener!), defaults to `localhostAllowedHostnames()` (`localhost`, `127.0.0.1`, `[::1]`, rejecting foreign `Host` with `403`—**measured** in Probe M3).
4. **Exact browser `Origin` gate:** Absent `Origin` passes (non-browser MCP clients). Present `Origin` MUST match an exact `scheme://host[:port]` entry in `allowedOrigins` (defaulting to the service's `withCors()` exact allowlist / `NETSCRIPT_CORS_ORIGINS`); empty, `null`, malformed, or port-mismatched `Origin` fails **HTTP `403`** (`0` authn; **measured** in Probe M3).
5. **Pre-authenticator cookie/header sink check (`procedure-auth.ts:207-220`):** Checked **strictly BEFORE** `authenticator.authenticate()`. If `(authenticator.mayEmitSetCookies || hasIncomingCookie || authenticator.mayEmitResponseHeaders)` and `allowAuthnResponseHeaders !== true`, fails immediately with **HTTP `503`** (`0` `authenticate()` calls; **measured** in Probe M3) so single-use refresh tokens are never burned. When `allowAuthnResponseHeaders: true`, side-effect headers are validated inside a protected boundary (throwing getters → `503`) and committed strictly before SSE headers flush.
6. **Exchange-deadline bounded single-pass body read (`readBoundedJsonBody(req, maxRequestBodySize, exchangeSignal)`, D3=B / B4, BEFORE `JSON.parse` & BEFORE `createMcpHandler`):** Validates `Content-Type: application/json` (`415`), reads UTF-8 body under the exchange deadline `AbortSignal` up to `maxRequestBodySize` (`504` + `Connection: close` on stalled upload deadline and `413 Payload Too Large` on oversize BEFORE parsing or authn—**measured** in Probe M3), parses JSON once (`400 -32700` on invalid JSON), rejects legacy JSON-RPC batch arrays (`Array.isArray(parsedBody)` → `400 -32600 MCP_BATCH_UNSUPPORTED`), and rejects out-of-scope `subscriptions/listen` (`-32601 Method not found`), then passes `{ authInfo, parsedBody }` to `createMcpHandler.fetch(req, { authInfo, parsedBody })` (reusing SDK `2.4.0`'s `parsedBody` fast path—zero double reads!).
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
- **Shared lifecycle tracker across `start()` AND `serve()` (`service-builder-impl.ts:722-779`, `service-listener.ts:85-120`):** S4c refactors `ServiceBuilder.serve()` and `startServiceListener(...)` to share the same `createServiceLifecycleTracker()` + `ServiceShutdownCoordinator` used by `startServiceLifecycle(...)` (`started-service.ts:201-290`), so `RunningService.stop()` and `StartedService.stop()` execute the **exact same 3-phase MCP shutdown**:
  - **Phase 1 (`state = 'draining'`, `shutdownController.abort()`):** Admission fence rejects new MCP calls (`503` / `-32000`), aborts `shutdownSignal` into every active procedure's `effectiveSignal`, and waits up to `drainTimeoutMs` for `inFlight === 0` (including active SSE exchanges holding their own `tracker.enterCall()`).
  - **Phase 2 (`state = 'closing'`, `closeController.abort()`, hard teardown ceiling `teardownGraceMs = 5_000` before hooks):** Calls `mcpHandler.close()`, closes every remaining entry in NetScript's **`activeExchanges`** (single-use modern `2026-07-28` & legacy `2025-11-25` HTTP servers, removed on `settleExchange()`) AND **`activeSessions`** (reusable `stdio` `start()`/`serve()` loops & in-memory bridges, kept across requests until `handle.close()` or `stop()`), fences any pending async `factory()` / `extensionsSettled()` straggler (`if (closing) { await s.close(); throw ...; }`—workaround for [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276), **measured** in Probe M4), cancels SSE readers, and races graceful stream/transport cancellation against `teardownGraceMs` (clearing the timer cleanly on normal completion). If stalled `stream.cancel()` or transport close hangs past `teardownGraceMs`, teardown fails closed via hard exchange/transport shutdown + scope revocation (**measured** `< 150 ms` under `35 ms` grace window in Probe M4).
  - **Phase 3 (`onShutdown` hooks + DB disposal under `cleanupTimeoutMs`):** Runs after bounded MCP teardown completes.
- **Direct `build().fetch()` (no `start()`/`serve()`):** Captures a fallback `cleanAsyncRoot` (`AsyncLocalStorage.snapshot()`) and lightweight per-app `activeExchanges` tracker so `ServiceApp.fetch()` works cleanly in unit tests and custom hosts; `createServiceMcpStdioServer(started)` and `StartedMcpSurface.createInMemoryBridge()` strictly require a `StartedService` from `start()`.

#### 4.3 Locked interceptor order & deadlines through body reads (`D3=B`, **measured** in Probes M3 & M4)
```text
1. routingInterceptors:
   (a) McpTelemetryRoutingPlugin (after: ['~tracing'] -> init runs LAST -> prepends OUTERMOST!)
       extracts _meta/HTTP trace via @opentelemetry/core propagators, filters W3C baggage, detaches ALS,
       opens SpanKind.SERVER span, and for AsyncIterator responses wraps response.body so serverSpan stays
       active across pulls/cleanup and ends strictly once in async-iterator `onFinish` (`finally`)
   (b) @orpc/opentelemetry TracingHandlerPlugin (name: '~tracing') -> opens child SpanKind.INTERNAL `orpc.<path>` span
2. interceptors:
   (a) TimeoutHandlerPlugin({ timeout: timeoutMs, streamingTimeout: streamingTimeoutMs })
3. clientInterceptors (outer -> inner):
   (a) McpTelemetryClientPlugin — stamps gen_ai.tool.name, rpc.method, keys-only arg_keys onto active span
       (never re-captures shorter-lived INTERNAL oRPC span across streaming pulls!)
   (b) SignalSyncHandlerPlugin — binds AbortSignal <-> AsyncIteratorObject / ReadableStream
   (c) NetScriptUnaryTimeoutRacePlugin — races unary completion against `signal` (ORPCError('TIMEOUT') at timeoutMs)
   (d) NetScriptMcpOutputGuardPlugin — signal-aware binary reads (`readBoundedStreamAsBlob(stream, maxBinaryBytes, signal)`)
       + §5 pre-registration / interceptor payload, projected-wire, error, & progress ceilings
4. Procedure middleware (RFC 0012 wrapRouterWithProcedurePipeline, inputSchemasLengthAtUse: 0, ONCE):
   enforceProcedureAuth -> withProcedureRateLimit -> Zod validateInput -> Handler -> Zod validateOutput
```
- **Stalled binary read deadline proof (Probe M4):** `readBoundedStreamAsBlob` wires `opts.signal` to `reader.cancel(signal.reason)`, races every `reader.read()` against abort, checks `aborted || signal.aborted` *after* `Promise.race` (defeating Web Streams' `{ done: true }` cancel race!), and releases `reader.releaseLock()` in `finally` (**measured** under 30 ms deadline: returns `TIMEOUT` in `< 46 ms`, `stalledStreamCancelled === true`, `stream.locked === false`).
- **Deno `2.9.8` abort conformance (`#1701`, measured in Probes M3 & M4):** Both delayed SSE completion and mid-stream disconnect pass through the same Hono scope owner in **both** `--unstable-no-legacy-abort` (zero warnings) and default Deno `2.9.8` abort mode (`scopeEndCount === 1`, live disconnect latency `< 1 ms`).

---

### §5. Bounded MCP output, wire, binary, progress, and error representations

NetScript specifies **both** serialized JSON payload limits AND **projected MCP `CallToolResult` wire JSON** target limits inside `NetScriptMcpOutputGuardPlugin` (sharing `McpRegistrar`'s `OpenAPIJsonSerializer` so `Date`/`BigInt` serialize cleanly before UTF-8 measurement):

> **Owner Decision `D3 = Option B` (No double-encoding wrapper; upstream wire-cap gate):** On `@orpc/mcp@2.0.0-beta.54`, `McpRegistrar` (`registrar.ts:512-558`) runs `toCallToolResult` / `toErrorCallToolResult` *after* client/handler interceptors return, so an outer NetScript interceptor cannot observe exact post-`toCallToolResult` wire bytes on every custom shape without running `OpenAPIJsonSerializer` twice. Per `D3 = Option B`, NetScript **retains** the target byte-budget options and pre-registration / interceptor / progress / error / binary bounds below while explicitly **gating `0.1.0` closure of exact post-`toCallToolResult` wire-size enforcement (`B5`) on upstream [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)** rather than shipping a double-encoding workaround.

| Budget (`MCP_DEFAULTS`) | Default | Exact Measurement & Enforcement | Failure Behavior |
|---|---|---|---|
| `maxResultBytes` | **`65_536`** (64 KiB) | UTF-8 bytes of `OpenAPIJsonSerializer`-encoded JSON payload of any final result or `ORPCError.toJSON()`. | Final result → `TOOL_RESULT_TOO_LARGE`. Error (with OR without `data`, including mid-iterator errors!) → truncated `message` + `data: { truncated: true, originalBytes }` (**measured** 1,073 B message-only error & 1,050 B mid-iterator error bounded `≤ 512 B` in Probe M2). |
| `maxWireResultBytes` | **`163_840`** (160 KiB) | UTF-8 bytes of the **actual projected `CallToolResult` JSON** (`JSON.stringify({ content: [{ type: 'text', text }], structuredContent: projectedForLegacy })` + `Math.ceil(binaryBytes / 3) * 4 + 96` base64 overhead), explicitly accounting for `content[0].text` double-escaping (`\"`, `\n`), `structuredContent` duplication, `2025-11-25` `{ result }` wrapper, and embedded base64 Blobs! | Rejects fail-closed with `TOOL_RESULT_TOO_LARGE` even when raw payload `≤ maxResultBytes` (**measured** 495 B escaped string exceeding 900 B wire cap rejected in Probe M2!). |
| `maxProgressEventBytes` | **`16_384`** (16 KiB) | Per-yield JSON payload byte cap (also checked against `maxWireResultBytes`). | Fails immediately on oversized early or final yield (`TOOL_PROGRESS_EVENT_TOO_LARGE`). |
| `maxExchangeProgressBytes` | **`262_144`** (256 KiB) | Cumulative JSON payload bytes across all yields in one `tools/call`. | Terminates stream + calls `source.return?.()` (`TOOL_PROGRESS_BYTES_EXCEEDED`). |
| `maxProgressEvents` | **`256`** | Total `eventIterator` yields—**counted unconditionally even without `_meta.progressToken`**. | Terminates stream + calls `source.return?.()` (`TOOL_PROGRESS_LIMIT_EXCEEDED`). |
| `allowBinaryResults` | **`false`** | Disjoint binary policy checked via shared mutable `BinaryInspectState` before buffering. | Rejects top-level `Blob`/`ReadableStream` and nested `Blob`s (incl. inside error `data`) before reading bytes (`TOOL_BINARY_RESULT_DISABLED`). |
| `maxBinaryBytes` | **`262_144`** (256 KiB raw; `≈ 350 KiB` base64) | Aggregate raw bytes across top-level + **all sibling/nested** `Blob`s and chunked `ReadableStream`s when `allowBinaryResults: true` (also contributes `4/3` base64 bytes toward `maxWireResultBytes`, which operators raise when enabling binary results!). | Shared mutable counter rejects sibling Blobs exceeding cap (**measured** two 24 B sibling Blobs = 48 B > 32 B rejected in Probe M2!) and aborts oversized/stalled streams mid-read (`TOOL_BINARY_RESULT_TOO_LARGE` / `TIMEOUT`). |
| `maxTraversalDepth` | **`32`** | Depth + `WeakSet` cycle guard during pre-serialization inspection. | Cyclic/unsupported values sanitized to `INTERNAL_SERVER_ERROR` (`Internal Server Error`). |

- **Empty iterator & intended audience:** Zero-yield streaming tools map cleanly to `ORPCError('TOOL_EMPTY_STREAM_RESULT')`. Both `notifications/progress` yields and defined `ORPCError.message`/`data` are **model- and client-visible**—handlers MUST NEVER emit credentials, SQL, internal hostnames, or stack traces in them.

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
- **`@opentelemetry/api@^1.10.0` peer alignment (measured negative control & [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)):** `deno eval --no-lock --no-config` importing `npm:@opentelemetry/api@1.9.1` + `npm:@orpc/opentelemetry@2.0.0-beta.54` fails ESM load (`@opentelemetry/instrumentation >=0.300.0`, peer `@opentelemetry/api@>=1.10.0 <1.11.0`, missing `'logs'` export). Slice S5 aligns root `deno.json` + `deno.lock` to `@opentelemetry/api@^1.10.0` and `@opentelemetry/core@^3.1.2` before importing `@orpc/opentelemetry@2.0.0`.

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
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
deno check --no-lock --config <(echo '{"compilerOptions":{"lib":["esnext","dom"],"strict":true,"isolatedDeclarations":true}}') .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
```

| Probe | Verified Guarantees | Measured Outcome |
|---|---|---|
| **Isolated check** | Browser `lib: ["esnext", "dom"]`, `strict: true`, `isolatedDeclarations: true`, v1 (`1.16.6`) + v2 (`2.0.0-beta.54`) composition, `0` server/MCP modules in `deno info` | **PASS** |
| **F-5 `doc --lint` + `publish`** | Pure-type `types.ts` referenced from `mod.ts` (`+0` root exports) and exported on `./mcp` | **PASS** (`DOC_LINT_EXIT: 0`, `PUBLISH_DRY_RUN_EXIT: 0`) |
| **M1** | v1/v2 replace parity, **BOTH orders** of `mcpMeta` + `mcp.tool` via `projectAuthoritativeMcpRouter`, enriched `GET`/`DELETE` annotations, `icons`/`_meta`, collision `TypeError` | **PASS** (`25–26 ms`) |
| **M2** | HTTP + non-HTTP (`InMemoryTransport`) 1× authz & 1× quota parity, `FORBIDDEN` mismatch, lazy internal rejection, **D1=A Row 5 `mcpAnonymousPaths`** (`0` authn on `none`), sibling 24 B+24 B Blobs rejected (> 32 B), 495 B escaped JSON rejected (> 900 B wire cap), 1,073 B error-without-`data` & 1,050 B mid-iterator error bounded `≤ 512 B`, `BigInt`+`Date` | **PASS** (`23–28 ms`) |
| **M3** | Bounded body `413` BEFORE parse/authn, **D3=B stalled body `504` at admission deadline (`0` authn)**, **D2=A split service vs MCP CORS** (`service.acme.example` `204` without `ACAO` on `/custom/mcp` + `POST` `403`, allowed on `/api/orders`), `service-default` + `per-procedure`, same-Hono-owner delayed SSE + disconnect (`scopeEndCount === 1` each) | **PASS** in BOTH Deno abort modes (`264–265 ms`) |
| **M4** | Stalled binary `ReadableStream` under 30 ms deadline (`TIMEOUT`, cancelled, `locked === false`), **D3=B stalled-`cancel()` hard shutdown at `35 ms` `teardownGraceMs`**, pending async-factory fenced on `stop()`, unified shutdown closing modern `2026-07-28`, legacy `2025-11-25`, in-memory session, AND `stdio` `start()`/`serve()` loop | **PASS** in BOTH Deno abort modes (`74–75 ms`) |
| **M5** | **D4=A** `@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator` (malformed `%` baggage tolerance without `URIError`), outer `routingInterceptors` `SpanKind.SERVER` `mcp.tools/call` remaining active across streaming ticks & `finally` and ending strictly in `onFinish` (`ended === true` post-drain), child `SpanKind.INTERNAL` oRPC span, pull + cleanup ALS detachment (`cleanupAlsObserved === undefined`), keys-only redaction | **PASS** (`7 ms`) |
| **M6** | **D5=B** RFC 9728 `GET /.well-known/oauth-protected-resource/api/mcp` (`200` JSON with static `scopes_supported`, `POST` `405`, `OPTIONS` `204`), `401 invalid_token`, per-tool `403 insufficient_scope` `WWW-Authenticate` via `requireScopes` (`0` handler calls), pure static side-effect-free `filterToolsForPrincipal` on `tools/list` (`0` fallback authz calls) | **PASS** (`4–5 ms`) |

---

### §9. Downstream consumers & compatibility impact

- **Public API:** `0.0.11` adds strictly additive, zero-breaking subpaths (`@netscript/contracts/mcp`, `@netscript/telemetry/mcp` attributes). `0.1.0` adds `ServiceBuilder.withMcp(mount)` / `DefineServiceOptions.mcp` / `StartedService.mcp` and `@netscript/service/mcp` (`+0` exports on `service/mod.ts`) riding **oRPC v2 GA (`RFC 0013`) + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**.
- **Generated code & scaffolding:** No existing scaffolded service enables MCP automatically; services not importing `@netscript/service/mcp` load zero `@orpc/mcp` or `@modelcontextprotocol/server` modules.
- **Security posture:** Fail-closed across tool opt-in (`enabled: true`, `audience !== 'internal'`), HTTP auth (`service-default`, pre-authn cookie-sink rejection, deadline-bounded body `504`/`413`, split MCP Origin/CORS preflight `D2=A`, fail-closed prod Host), OAuth 2.1 RFC 9728 + `401`/`403` `insufficient_scope` (`D5=B`), procedure authz (6-row matrix matching `procedure-auth.ts`, `runWithHttpMcpDeferred`, Row 5 `mcpAnonymousPaths` `D1=A`), output/binary bounds (`D3=B`, wire cap gated on `middleapi/orpc#2592`), and telemetry privacy (keys-only, `@opentelemetry/core` W3C baggage allowlist, `onFinish` streaming span completion `D4=A`).
- **Release gate:** Downstream applications migrate once at `0.1.0`—gated on **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)**, with final post-`toCallToolResult` `B5` wire-size closure gated on [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592).

---

### §10. Executable, file-bounded slice decomposition & archetype gate mapping

Every slice is bounded strictly `< 30` files (max `11` files/slice), names exact concrete files, aligns `@netscript/service/mcp` exports progressively (`S3`: 11 → `S4b`: 13 → `S4c`: 18 ≤ 20), and maps required gates from `.llm/harness/gates/archetype-gate-matrix.md` and `SCOPE-docs.md`:

| Slice | Milestone | Blocking Deps | Exact Concrete Files (Count) | Archetype / Overlay Gates & Commands + Mandatory Negative Controls |
|---|---|---|---|---|
| **S0 (this PR)** | `0.0.11` | None (refs `#2671`, `#2672`, `#1698`) | `rfcs/0016-orpc-v2-auto-mcp.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/{supervisor,research,plan,worklog,context-pack,drift}.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/{mcp-v2-probes.ts,mcp-meta-isolated-check.ts,isolated-declarations.deno.json}` (**10 files**) | `SCOPE-docs.md`: `deno task docs:links`, standalone probe lint/check/test in both Deno abort modes (`6 passed | 0 failed`), `isolatedDeclarations` + `deno info` browser graph check, `git diff --stat origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` empty, opposite-family architectural review PASS. |
| **S1** | `0.0.11` | S0 accepted | `packages/contracts/{deno.json,mcp.ts,src/domain/procedure-meta.ts,src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts,tests/procedure-meta-independence_test.ts}`, `packages/telemetry/{deno.json,mcp.ts,src/attributes/mcp.ts,tests/mcp-attributes_test.ts}` (**10 files**) | **Arch 1 (`contracts`) + Arch 2 (`telemetry`):** `F-1..F-19` via `deno task arch:check`, `deno run --allow-read --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/contracts` & `--root packages/telemetry`, `deno task --cwd packages/contracts publish:dry-run` & `--cwd packages/telemetry publish:dry-run`, `deno doc --json` F-5 (`≤ 20` on `./mcp`, `+0` on existing), `isolatedDeclarations` consumer test, `deno info` browser graph check (`0` server deps). Negatives: repeated `mcpMeta` clears prior limits; server import fails test. |
| **S2** | `chore/orpc-v2-shadow` | S1, RFC 0013 Phase 1 (`chore/orpc-v2-shadow` branch initialized), `#1699`, `#1701` | `.github/workflows/orpc-v2-shadow.yml`, `tests/shadow/orpc-v2-mcp-compat_test.ts` (**2 files**) | **Shadow CI lane (B8):** runs strictly on **`chore/orpc-v2-shadow`** (which adds `@orpc/mcp`, `@modelcontextprotocol/server`, and `@opentelemetry/api@^1.10.0` to that branch's `deno.json` `catalog` — never read from `main`), failing non-zero if any required key is missing (`deno eval 'const c=JSON.parse(await Deno.readTextFile("deno.json")).catalog ?? {}; for (const k of ["@orpc/mcp","@modelcontextprotocol/server","@opentelemetry/api"]) { if (!c[k]) throw new Error("missing shadow catalog key: "+k); }'`) and running `deno test --allow-all --unstable-no-legacy-abort tests/shadow/orpc-v2-mcp-compat_test.ts` + default-abort `deno test` against live beta/RC + `@modelcontextprotocol/server@2.4+`. |
| **S3** | `0.1.0` | S2, `#2672` (oRPC v2 GA), `RFC 0019` (Drizzle v1), `RFC 0017` (Fresh 3), [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) *(wire-cap close gate)*, `#2714` | `packages/contracts/{src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts}`, `packages/service/{deno.json,src/mcp/mod.ts,src/mcp/types.ts,src/mcp/projection.ts,src/mcp/filter.ts,src/mcp/registrar.ts,src/mcp/output-guard.ts,tests/mcp-registrar_test.ts,tests/mcp-output-guard_test.ts}` (**11 files**) | **Arch 1 + Arch 4:** exports S3's implemented `@netscript/service/mcp` symbols (`5` runtime: `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES` + `6` types: `ServiceMcpRegistrar`, `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode` = `11 ≤ 20`). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts`, `publish:dry-run`, `packages/service/deno.json` `publish.include` check. Negatives: BOTH orders of `mcpMeta`+`mcp.tool`, unmarked/disabled/bare `mcp.tool`/`internal`/`optional`/deprecated (`0` reg/exec), collision `TypeError`, invalid icon URI, sibling nested Blobs, error-without-`data` & mid-iterator error truncation, stalled binary read cancelled+unlocked, empty iterator, infinite without `progressToken`, static `filterToolsForPrincipal` (`0` fallback calls), plus upstream `middleapi/orpc#2592` wire-cap check. |
| **S4a** | `0.1.0` | S3, RFC 0012 Stage 2 (`#2671`) | `packages/service/src/builder/service-pipeline-wiring.ts`, `packages/service/src/middleware/procedure-auth.ts`, `packages/service/src/runtime/http-auth-edge-state.ts`, `packages/service/src/auth/auth-middleware.ts`, `packages/service/src/auth/contract/{contract-policy.ts,contract-authorizer.ts,contract-overlay-authorizer.ts}`, `packages/service/src/mcp/policy-admission.ts`, `packages/service/tests/mcp-policy-admission_test.ts` (**9 files**) | **Arch 4:** `F-1..F-19` via `deno task arch:check`, `run-deno-test.ts`. Negatives: all 6 authorizer matrix rows (`runWithHttpMcpDeferred` keeps `httpAuthzVerified === false`; **D1=A Row 5 `mcpAnonymousPaths` on `buildServiceProcedureAuthConfig` + `enforceProcedureAuth`** executes `authentication: 'none'` with `0` authn calls; overlay unmarked & non-contract authz fail at `build()`; strict fallback requires indexed path; lazy branch rejection at `start()` & first admission; strictly 1× authz + 1× quota over HTTP & non-HTTP). |
| **S4b** | `0.1.0` | S4a, `#1699` | `packages/service/src/middleware/service-cors.ts`, `packages/service/src/mcp/{mod.ts,http-handler.ts,http-guards.ts,exchange-auth.ts}`, `packages/service/src/builder/{service-mcp.ts,service-builder.ts,service-builder-impl.ts}`, `packages/service/src/types.ts`, `packages/service/tests/mcp-http-guards_test.ts` (**10 files**) | **Arch 4:** adds `createMcpMount` + `ServiceMcpMount` (with structural `prepareAndBind`, `B7`) to `@netscript/service/mcp` (`13 ≤ 20`; `packages/service/mod.ts` `+0` exports!). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts --root packages/service`, `publish:dry-run`, `deno info packages/service/mod.ts` disabled-MCP check (`0` `@orpc/mcp` / `@modelcontextprotocol/server` modules). Negatives: **D2=A split service vs MCP CORS preflight** (`204` without `ACAO` on excluded MCP origin while non-MCP routes retain `ACAO`), `GET`/`DELETE` `405`, **D3=B body deadline `504`** & `413` before parse/authn, batch `400`, `subscriptions/listen` `-32601`, exact `Origin` `403`, prod fail-closed `Host`, pre-authn cookie-sink `503` (`0` `authenticate()`), **D5=B RFC 9728 metadata + `401 invalid_token` + per-tool `403 insufficient_scope` (`requireScopes`, `0` handler calls)**, custom `/custom/mcp`, route overlaps. |
| **S4c** | `0.1.0` | S4b, `#1701`, [typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276) | `packages/service/src/mcp/{mod.ts,lifecycle.ts,stdio-server.ts}`, `packages/service/src/runtime/started-service.ts`, `packages/service/src/builder/{service-builder-impl.ts,service-listener.ts,service-shutdown.ts}`, `packages/service/src/presets/define-service.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/service/tests/mcp-lifecycle_test.ts`, `packages/plugin/tests/plugin-service-mcp_test.ts` (**11 files**) | **Arch 4 + Plugin:** completes `@netscript/service/mcp` (`18 ≤ 20`, `StartedMcpSurface.createInMemoryBridge`). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts --root packages/service` & `--root packages/plugin`, `publish:dry-run`, `deno test` in BOTH `--unstable-no-legacy-abort` and default Deno abort mode (`#1701`). Negatives: same-Hono-owner delayed SSE & mid-stream disconnect (`scopeEndCount === 1`), pending `factory()`/`extensionsSettled()` fenced on `stop()`, **D3=B `teardownGraceMs` hard shutdown** on stalled `cancel()`, unified `start()` & `serve()` 3-phase shutdown closing modern + legacy + `stdio` + in-memory sessions, non-coop unary `TIMEOUT` race, dual-router plugin binding canonical nested `router` only. |
| **S5** | `0.1.0` | S4c, `#248`, [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593) | `deno.json`, `deno.lock`, `packages/telemetry/{mcp.ts,src/mcp/mcp-telemetry-plugin.ts,tests/mcp-telemetry-plugin_test.ts}`, `packages/service/src/mcp/registrar.ts`, `packages/service/tests/mcp-telemetry_test.ts` (**7 files**) | **Arch 2 + Arch 4:** aligns `@opentelemetry/api@^1.10.0` + `@opentelemetry/core@^3.1.2` in `deno.json` + `deno.lock` before first `@orpc/opentelemetry@2.0.0` import; completes `@netscript/telemetry/mcp` (`6 ≤ 20`). Gates: `deno task arch:check`, `deno task deps:check`, `run-deno-doc-lint.ts --root packages/telemetry`, `publish:dry-run`. Negatives: `after: ['~tracing']` explicit `SpanKind.SERVER` span parenting `SpanKind.INTERNAL` oRPC child, **D4=A `@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator`** (malformed `%` baggage tolerance without `URIError`, BOTH `_meta` & HTTP fallback filtered), **D4=A outer `routingInterceptors` async-iterator `onFinish` ending `SpanKind.SERVER` strictly post-drain** (`isRecording === true` across pulls/`finally`), pull + cleanup ALS detachment, keys-only redaction, `#248` client/server correlation. |
| **S6** | `0.1.0` | S4c, S5, `#2581` (landed PR `#2590`) *(optional non-blocking: `#1137`)* | `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`, `plugins/ai/README.md`, `packages/service/README.md`, `docs/site/content/guides/mcp-services.md` (**4 files**) | **Integration + Docs + Release:** live `plugins/ai` (`plugin ai mcp add orders --service orders --path /api/mcp --auth ORDERS_MCP_TOKEN`) + `@netscript/ai/mcp` calling real `withMcp(createMcpMount(...))` service with authn/authz + OAuth metadata + `deno task e2e:cli` + `deno task docs:links` + `deno task docs:readme:check`. |

---

## Drawbacks

1. **Pre-GA upstream churn & upstream bug gates:** `@orpc/mcp` is currently `2.0.0-beta.54` and `@modelcontextprotocol/server` is `2.4.0`. Three concrete upstream gaps are tracked directly ([middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592), [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276), [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)); isolating `@orpc/mcp` behind structural `ServiceMcpMount` (`B7`) and tracking live betas in Slice S2 absorbs churn without double-encoding hacks (`D3=B`).
2. **Additional dependency in `@netscript/service` at `0.1.0`:** Adds `@orpc/mcp` and `@modelcontextprotocol/server@2.x` to `packages/service/src/mcp/` (strictly isolated behind `@netscript/service/mcp` so services not importing `./mcp` load zero MCP modules).
3. **Auth & lifecycle coordination seams:** Transferring `RequestPrincipalScope` ownership, adding `runWithHttpMcpDeferred` + `mcpAnonymousPaths`, intersecting MCP CORS preflight (`D2=A`), unifying `serve()`/`start()` shutdown with `teardownGraceMs` hard teardown, and enforcing projected bounds require dedicated adversarial tests (Slices S3–S4c).
4. **Coordinated `@opentelemetry/api@^1.10.0` + `@opentelemetry/core@^3.1.2` bump:** Required by `@orpc/opentelemetry@2.0.0` at `0.1.0` ([middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593)), including `deno.lock` update in S5.

---

## Rationale and alternatives

1. **Rely solely on OpenAPI→MCP (`#1126` / `#1139`) for runtime agents:** *Rejected.* Adds an extra HTTP hop, cannot share in-process contract authz/quotas cleanly, lacks native `AsyncIteratorObject` progress & `AbortSignal` cancellation, and requires exposing OpenAPI on internal services.
2. **Place `createMcpMount` inside Layer 2 `@netscript/mcp`:** *Rejected.* `@netscript/mcp` depends on `@netscript/fresh-ui/registry`, `@netscript/aspire`, `@netscript/plugin/health`, and `@netscript/telemetry/query` for dev/CLI tooling; importing it into production services violates layering.
3. **Re-export MCP mount types from `packages/service/mod.ts` or wire `@orpc/mcp` directly in `service-builder-impl.ts`:** *Rejected.* Re-exporting from `packages/service/mod.ts` grows an already-over-cap F-5 entrypoint (134 symbols), and direct wiring loads `@orpc/mcp` even for services that never use MCP. Keeping `types.ts` referenced via `import type` and giving `ServiceMcpMount` structural `prepareAndBind` (`B7`, mirroring `StreamProxyMount`) yields **+0 exports on `mod.ts`**, passes full-export-map `deno doc --lint` + `deno publish --dry-run`, and loads zero MCP modules when disabled.
4. **Double-encode `OpenAPIJsonSerializer` output inside an interceptor to work around `middleapi/orpc#2592` (`D3=B` Alternative A):** *Rejected by owner.* Double serialization hurts latency/allocations; gating final post-`toCallToolResult` wire-size closure in `0.1.0` on upstream `middleapi/orpc#2592` keeps streaming & unary hot paths single-pass.
5. **Serve only `2026-07-28` (`legacy: 'reject'`) by default:** *Rejected.* Breaks `@netscript/ai/mcp` (prior to `#1702`) and existing `2025-11-25` MCP clients; serving both eras from one factory with our `AuthInfo` bridge costs nothing while still allowing `legacy: 'reject'`.

---

## Breaking changes and migration

- **Milestone `0.0.11` (Slices S0–S1):** **Zero breaking changes.** `@netscript/contracts/mcp` and `@netscript/telemetry/mcp` attributes are strictly additive.
- **Milestone `0.1.0` (Slices S3–S6):** Rides the coordinated pre-1.0 cut-over alongside **oRPC v2 GA ([RFC 0013](./0013-orpc-v2-readiness.md), `#2672`), Drizzle v1 ([RFC 0019](./0019-drizzle-v1-database-architecture.md)), Fresh 3 ([RFC 0017](./0017-fresh3-unified-web-runtime.md))**, and `@opentelemetry/api@^1.10.0`.
- **Contract migration from `0.0.11` to `0.1.0`:** Zero source edits required for `.meta(mcpMeta({ enabled: true, ... }))` calls—identical replace semantics hold in both versions, while `netscript migrate orpc-v2` migrates `.route(...)` → `.meta(routeMeta(...))` per RFC 0013.

---

## Prior art

- **RFC 0009 (`withStreamProxy`, `packages/service/src/builder/stream-proxy-mount.ts`):** Structural mount port (`StreamProxyMount`), build-time overlap checks, pre-authn request-state handoff, and fail-closed `setCookies`/`responseHeaders` rules.
- **RFC 0012 (`rfcs/0012-orpc-router-client-pipeline.md`, PR `#2711`):** `VerifiedPrincipalRecord`, `RequestPrincipalScope`, `enforceProcedureAuth`, `buildServiceProcedureAuthConfig`, pre-authenticator cookie-sink check, `withProcedureRateLimit`, `StartedService`, and `cleanAsyncRoot` + `wrapDetachedAsyncIterator`.
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`, PR `#2674` & S3 PR `#2709`):** Browser-safe `defineMeta` helpers, scoped CORS preflight header injection (`service-cors.ts:83-105`), `chore/orpc-v2-shadow`, and `0.0.11` → `0.1.0` staged rollout.
- **Epic `#1698` (`#1699`, `#1701`, `#1702`) & `@modelcontextprotocol/server@2.4.0`:** Dual-era `createMcpHandler`, `hostHeaderValidationResponse`, `oauthMetadataResponse`, `bearerAuthChallengeResponse`, `requireScopes`, and Deno HTTP abort conformance.
- **`@netscript/mcp` (`packages/mcp/src/application/runner/mcp-server.ts`):** Token/byte-bounded MCP tool results (`DEFAULT_TRUNCATION_POLICY`).

---

## Unresolved questions

All `D1`–`D5` and Round 3 `B2`–`B8` design questions are resolved in this revision; only external upstream GA items remain tracked:

1. **Upstream `@orpc/mcp@2.0.0` GA & [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592) / [middleapi/orpc#2593](https://github.com/middleapi/orpc/issues/2593) convergence:** Verified empirically on `2.0.0-beta.54`; beta-to-GA shifts and upstream wire-cap / OTel peer resolution are tracked continuously in Slice S2 on `chore/orpc-v2-shadow` prior to `0.1.0` S3/S5 landings.
2. **Upstream [modelcontextprotocol/typescript-sdk#3276](https://github.com/modelcontextprotocol/typescript-sdk/issues/3276) (`createMcpHandler.close()` async factory/extensions window):** NetScript's factory closing fence mitigates this cleanly in `0.1.0` S4c while upstream tracks native SDK hardening.
3. **Final acceptance:** `RFC 0016` number assigned (`rfcs/0016-orpc-v2-auto-mcp.md`); ready for opposite-family architectural confirmation review after owner ratification of `D1=A, D2=A, D3=B, D4=A, D5=B`.

---

## Future possibilities

- **MCP `resources` and `prompts` exposure** via `@netscript/contracts/mcp`.
- **Full `plugins/auth` interactive consent & client registration workflows** layered cleanly on top of `0.1.0`'s RFC 9728 Resource Server (`options.oauth`) seam.
- **Dynamic tool catalogs & `notifications/tools/list_changed` / `subscriptions/listen`** backed by `createMcpHandler`'s `ServerEventBus` once authenticated subscription lifecycles are designed.
- **Per-tool MCP execution budgets & cost telemetry (`#950`)** feeding NetScript's agent-runtime control plane.
