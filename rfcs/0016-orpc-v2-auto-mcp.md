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

> **Status: Draft (`rfc: 0016`).** `RFC 0016` number assigned on Draft; formal acceptance still pending owner resolution of R3 `B2`–`B8`. Tracking issue [#2712](https://github.com/rickylabs/netscript/issues/2712) stays open to track child implementation slices. Every statement about current NetScript or upstream behavior below is tagged as **source-inspected** (against `origin/main` `05c97a7ae` after `#2709` with Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, and cached `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/shared@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1`) or **measured** (from the standalone empirical probe suite in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts) and [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts), executed with `--no-lock --no-config` and zero workspace edits); target architecture and phased delivery steps are tagged as **derived**. Companion RFCs: [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), and [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`). **Release gate constraint:** `0.1.0` runtime activation does **not** land until **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + NetScript DB overhaul (`#313`) land.

---

## Summary

oRPC v2 ships `@orpc/mcp`, a first-party adapter (`McpRegistrar`) that projects oRPC routers directly onto `@modelcontextprotocol/server@2.x` (`McpServer`) with JSON Schema derivation, OpenAPI metadata fallback, `AsyncIteratorObject` progress notifications, cancellation propagation, and W3C `traceparent` forwarding. However, adopting raw `@orpc/mcp` directly inside NetScript exposes **seven empirically verified hazards** (**source-inspected** & **measured** against `@orpc/mcp@2.0.0-beta.53` and `@modelcontextprotocol/server@2.3.1` on Deno `2.9.8`): (1) `McpRegistrar` is **default-allow**, exposing every router procedure—including `access: { audience: 'internal' }` and unmarked routes—unless filtered, and reading `meta['~mcp/tool']` directly so a trailing `mcp.tool(...)` overrides NetScript metadata unless projected through an authoritative seam; (2) `@orpc/mcp` imports `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe, server-free invariant; (3) Hono's `createAuthnMiddleware` `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` before or during SSE tool execution, `createMcpHandler` clones `Request` before its `2025-11-25` legacy fallback (breaking `WeakMap<Request>`), and naive mount-level HTTP authorization would trigger RFC 0012's `httpAuthzVerified` fast paths in `procedure-auth.ts:144-155`; (4) SDK 2.3.1's `handler.close()` closes only modern `inflight` instances (missing legacy `2025-11-25` and async-factory stragglers), `serve()` currently uses a separate listener path (`service-builder-impl.ts:760-778`), and `TimeoutHandlerPlugin` alone does not abort non-cooperative unary promises or stalled binary stream reads; (5) `McpRegistrar` has no payload or projected-wire ceiling, duplicates JSON with double-escaping into `content[0].text` + `structuredContent`, embeds arbitrary `Blob`/`ReadableStream` values on success and error, fails validation on empty `AsyncIteratorObject`s, and does not bound infinite pub-sub iterators; (6) upstream `METHOD_ANNOTATIONS` omits `destructiveHint` on `DELETE` and `GET`; and (7) `@orpc/opentelemetry@2.0.0-beta.53` calls `startSpan` with `options = undefined` (`SpanKind.INTERNAL`), orders plugins via topological `before`/`after` (not numeric `order`), and pulls `@opentelemetry/instrumentation@0.301.2` (`peer @opentelemetry/api@>=1.10.0 <1.11.0`), which throws `SyntaxError` (`export 'logs'` missing) on NetScript's pinned `@opentelemetry/api@^1.9.1`.

This RFC specifies a **fail-closed, contract-driven, router-native MCP surface** with **zero F-5 symbol growth on every existing entrypoint** (**derived**): browser-safe `@netscript/contracts/mcp` (`7` symbols ≤ 20; `+0` on `contracts/mod.ts`); `@netscript/service/mcp` (`17` symbols ≤ 20; **`+0` on `service/mod.ts`** via pure-type `packages/service/src/mcp/types.ts` verified passing full-export-map `deno doc --lint` and `deno publish --dry-run`) exporting `createMcpMount(...)` passed into `ServiceBuilder.withMcp(mount)` / `defineService({ mcp })` / `createPluginService({ mcp })` (so services with MCP disabled load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules); strict binding to the single RFC 0012 policy-wrapped canonical nested router with distinct mount deferral (`runWithHttpMcpDeferred`, never `httpAuthzVerified`) and an admission matrix matching `procedure-auth.ts:339-417` verbatim; bounded single-pass HTTP body parsing, scoped MCP CORS preflight headers (`service-cors.ts:83-105`), exact Origin/Host/cookie-sink rules, unified shutdown across all four transports under both `start()` and `serve()`, dual payload + projected-wire output ceilings, and explicit `SpanKind.SERVER` OTel GenAI/MCP tracing on `@netscript/telemetry/mcp` (`6` symbols ≤ 20; `+0` on `attributes.ts` and `orpc.ts`). Additive `0.0.11` metadata and telemetry constants land first, shadow-branch verification runs on `chore/orpc-v2-shadow`, and runtime execution ships in `0.1.0` alongside oRPC v2 GA and Prisma 8 (`#313`).

---

## Motivation

### Why router-native MCP exposure matters (**source-inspected**)

NetScript services already define strongly typed, schema-validated, contract-authorized oRPC procedures (`@netscript/contracts` + `@netscript/service`), and NetScript already ships two complementary MCP capabilities:

1. **Dev-time introspection (`@netscript/mcp`, `#1126`):** `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts` fetches live `/api/openapi.json` documents out-of-band so coding agents can inspect running services without modifying service code. Execution (`invoke_service_operation`, `#1139`) is intentionally F2-gated for dev-time exploration.
2. **Runtime AI MCP client & Aspire service discovery (`@netscript/ai/mcp`, `plugins/ai`, PR `#2590`):** `@netscript/ai/mcp` consumes remote Streamable HTTP MCP servers via `StreamableHttpMcpTransport`, and `plugins/ai` (`plugin ai mcp add <id> --service <name> --path <path> --auth <ENV>`) discovers first-party NetScript services through Aspire environment variables.

What is missing is the **service-side runtime producer**: exposing a NetScript service's domain operations to runtime AI agents or external MCP clients currently requires hand-writing a separate `McpServer`, duplicating Zod schemas, manually wiring authn/authz/quotas, and re-implementing error masking, progress notifications, cancellation, and tracing—drifting away from the oRPC contract.

### Why raw `@orpc/mcp` cannot be dropped in unguarded (**source-inspected** & **measured**)

Source inspection of `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/shared@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1`, backed by standalone probes (`Probes M1–M5` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts)) and a browser-lib `isolatedDeclarations` check ([mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts)), exposes seven concrete pitfalls:

1. **Default-allow exposure & raw `~mcp/tool` drift (`registrar.js:79,145-153`, source-inspected & measured in Probe M1):** Omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and deprecated operations. Moreover, `McpRegistrar` reads `meta['~mcp/tool']`, so a trailing `.meta(mcp.tool({ name: 'other' }))` after `mcpMeta(...)` alters the registered tool name unless NetScript projects `meta['mcp']` authoritatively before registration.
2. **Contract layer contamination (`@orpc/mcp/package.json`, source-inspected):** `@orpc/mcp` depends on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe boundary.
3. **HTTP authn, legacy `request.clone()`, and RFC 0012 `httpAuthzVerified` bypass hazards (`index.mjs:95,136,1173`, `auth-middleware.ts:178-180`, `procedure-auth.ts:144-155,339-417`, source-inspected & measured in Probe M3):**
   - `createMcpHandler` settles SSE `Response`s *before* or *during* tool execution, so Hono's `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` prematurely.
   - `classifyEntryRequest` calls `request.clone()` before invoking `serveLegacyRoute`, breaking `WeakMap<Request>` identity on every `2025-11-25` call.
   - `enforceProcedureAuth` fast-paths overlay unmarked leaves, non-contract authz, and unindexed leaves whenever `isHttpAuthzVerifiedForService` is `true`, and rejects non-contract authz (`hasNonContractAuthz`) or unmarked overlay leaves when `httpAuthzVerified` is `false`.
4. **Incomplete upstream shutdown, separate `serve()` listener path, & non-cooperative deadlines (`index.mjs:1500-1506`, `service-builder-impl.ts:760-778`, `timeout.js:10-61`, source-inspected & measured in Probe M4):** SDK 2.3.1's `handler.close()` tracks only modern `inflight` instances; `ServiceBuilder.serve()` bypasses `startServiceLifecycle`; and `TimeoutHandlerPlugin` alone does not abort non-cooperative unary promises or stalled binary stream reads.
5. **Unbounded representations & wire expansion (`registrar.js:210-301`, source-inspected & measured in Probes M2 & M4):** `McpRegistrar` enforces no payload or projected-wire limit, duplicates JSON with double-escaping into `content[0].text` + `structuredContent`, buffers top-level `ReadableStream`s unboundedly via `new Response(stream).blob()`, embeds nested `Blob`s on success and error, allows arbitrarily large defined-error `message`s even without `data`, fails validation on empty `AsyncIteratorObject`s, and loops forever on infinite pub-sub iterators.
6. **OpenAPI annotation delta (`registrar.js:17-23`, source-inspected & measured in Probe M1):** `METHOD_ANNOTATIONS` omits `destructiveHint: true` for `DELETE` and `destructiveHint: false` for `GET`/`HEAD`.
7. **OTel `SpanKind`, plugin ordering, & `@opentelemetry/api` peer crash (`tracer.js:56`, `plugin.js:6-36`, measured in Probe M5 & standalone negative control):** `@orpc/opentelemetry@2.0.0-beta.53` starts spans with `options = undefined` (`SpanKind.INTERNAL`), oRPC v2 `sortPlugins` uses topological `before`/`after` (not numeric `order`), and `@opentelemetry/instrumentation@0.301.2` requires `peer @opentelemetry/api@>=1.10.0 <1.11.0`, throwing `SyntaxError` (`export 'logs'` missing) on NetScript's pinned `@opentelemetry/api@^1.9.1`.

---

## Guide-level explanation

> **Derived design.** All service builder and preset call shapes below match current `origin/main` (`05c97a7ae`): `ServiceBuilder.withAuthz({ authorizer })`, flat `ServiceBuilder.withProcedureRateLimit({ limit, windowMs, store })`, `defineService(..., { auth: { authn, authz } })`, and `plugins/ai` Aspire `--auth` discovery (`plugins/ai/src/cli/mcp-discovery-runtime.test.ts:54-65`). Contract helper phased prerequisites are labeled explicitly (`accessMeta` arrives in RFC 0013 Phase 0b / `0.0.11`; `routeMeta` arrives in RFC 0013 Phase 2 / `0.1.0`; `mcpMeta` lands in S1 / `0.0.11`).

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
import { createService, type AuthenticatorPort, type ServiceRouter } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: Record<string, unknown>;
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
import { defineService, type AuthenticatorPort, type ServiceRouter } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: Record<string, unknown>;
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
import { createService, type AuthenticatorPort, type ServiceRouter } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount, createServiceMcpStdioServer } from '@netscript/service/mcp';

declare const authenticator: AuthenticatorPort;
declare const ordersContract: Record<string, unknown>;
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
| **5. Authn-only (`withAuthn`, no `withAuthz`)** | `'service-default'` authenticates at edge; `'per-procedure'` per credential/tool | Admitted only if every opted-in leaf declares `access.authentication: 'none' \| 'required'`, declares **no** `authorization.scopes`/`roles` (else throws `MCP_SCOPES_WITHOUT_AUTHZ`), and has `audience !== 'internal'`. | `lines 129-134, 166-337, 356` verifies principal (or allows `'none'`) + 1× quota. |
| **6. Explicitly public (`auth: { public: true, reason }`)** | Anonymous HTTP (Host/Origin/body limits active) | Every opted-in leaf MUST omit auth requirements or declare `access: { authentication: 'none' }`; any leaf requiring auth, scopes, roles, or `audience: 'internal'` throws `MCP_REQUIRES_AUTHN`. | `line 125` allows public execution + 1× `withProcedureRateLimit` if configured. |

#### 2.3 Validation timing & fail-closed filter (**derived**, verified in Probes M1 & M2)
- **Synchronous `build()`:** Walks eager router branches (`traverseContractProcedures`), validates §2.2 rules + icon URIs + tool-name collisions + route overlaps + Host policy, and notes any `Lazy` branches.
- **`async start()` / `async serve()`:** Eagerly runs `await mcpRuntime.prepare()` (resolving all `Lazy` branches through `projectAuthoritativeMcpRouter`, validating every resolved leaf against §2.2, and freezing the validated tool catalog) **before** opening the listener or returning `StartedService`.
- **Direct `ServiceApp.fetch()` (without `start()`/`serve()` on lazy router):** Runs `mcpRuntime.prepare()` inside a single-flight lock on first admission, clearing the promise on failure (never caching a broken route table). Defense-in-depth `createNetScriptMcpFilter` always returns literal `false` for denied leaves (`0` registered, `0` executed; **measured** for lazy internal branch in Probe M2).
- **Enriched OpenAPI annotations (proved in Probe M1):** `projectAuthoritativeMcpRouter` enriches upstream `@orpc/mcp`'s `METHOD_ANNOTATIONS` (which omits `destructiveHint`): `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true, destructiveHint: false }`; `PUT` → `{ idempotentHint: true }`; `DELETE` → `{ idempotentHint: true, destructiveHint: true }` (always overridable by explicit `mcpMeta({ annotations })`; downstream confirmation UX is client-dependent per the MCP spec).

---

### §3. Public surface (zero F-5 debt growth), HTTP matrix, credentials, and CORS/Origin/Host

#### 3.1 F-5 / JSR public surface reconciliation (**source-inspected** & **measured**)
Doctrine **F-5** (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:245-255`) caps total exported symbols (including types) at **≤ 20 per entrypoint**. Independent `deno doc --json` baseline counts at `05c97a7ae`: `packages/contracts/mod.ts` = `76`, `packages/service/mod.ts` = `134`, `packages/telemetry/attributes.ts` = `65`, `packages/telemetry/orpc.ts` = `24`.

By placing pure structural types in internal `packages/service/src/mcp/types.ts` (referenced via `import type` by `ServiceBuilder`/`DefineServiceOptions`/`StartedService` and re-exported publicly on `@netscript/service/mcp`), **every existing over-cap entrypoint has a `+0` symbol delta**, verified empirically to pass **both** full-export-map `deno doc --lint` (matching `.llm/tools/run-deno-doc-lint.ts:200`) **and** `deno publish --dry-run` with exit `0`!

| Entrypoint | Baseline | Planned Delta | Total After | Exported Symbols (Exact Final Inventory at `0.1.0`) | F-5 / JSR Status |
|---|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | 76 | **+0** | 76 | *(none added; only optional `mcp?: NetScriptMcpMeta` field on existing `NetScriptProcedureMeta`)* | **+0 delta** |
| `@netscript/contracts/mcp` *(new, S1)* | 0 | **+7** | **7 ≤ 20** | Runtime (2): `mcpMeta`, `getMcpMeta`. Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`. | **F-5 PASS** |
| `@netscript/telemetry/attributes` & `/orpc` | 65 / 24 | **+0 / +0** | 65 / 24 | *(none added)* | **+0 delta** |
| `@netscript/telemetry/mcp` *(new, S1/S5)* | 0 | **+6** | **6 ≤ 20** | Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5). Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5). | **F-5 PASS** |
| `@netscript/service` (`mod.ts`) | 134 | **+0** | **134** | *(no new root exports! `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, and `StartedService.mcp?: StartedMcpSurface` reference `packages/service/src/mcp/types.ts` via `import type`, exported publicly on `@netscript/service/mcp`)* | **+0 delta** (full export-map `doc --lint` + `publish --dry-run` exit 0) |
| `@netscript/service/mcp` *(new, S3→S4c)* | 0 | **+17** | **17 ≤ 20** | **S3 (11):** `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpRegistrar`, `ServiceMcpRegistrarOptions`, `ServiceMcpOutputGuardOptions`. **S4b (+2 → 13):** `createMcpMount`, `ServiceMcpMount` (options folded into `ServiceMcpOptions` / `ServiceMcpAuthMode` by replacing `ServiceMcpRegistrarOptions` / `ServiceMcpOutputGuardOptions` with unified `ServiceMcpOptions` + `ServiceMcpAuthMode`, keeping total **≤ 17**!). **S4c (+4 → 17):** `createServiceMcpStdioServer`, `createServiceMcpInMemoryBridge`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle` (exact final set of 17 symbols listed below!). | **F-5 PASS (≤ 20 at every slice!)** |
| `@netscript/mcp` (Layer 2) | unchanged | **+0** | unchanged | Dev-time OpenAPI introspection (`#1126`/`#1137`/`#1139`), docs, CLI only; never imported by `@netscript/service`. | **Layering preserved** |

**Locked final 17-symbol export map of `@netscript/service/mcp` (`7` runtime + `10` types = `17 ≤ 20`):**
- Runtime (7): `createServiceMcpRegistrar` (S3), `createNetScriptMcpFilter` (S3), `ServiceMcpConfigError` (S3), `MCP_DEFAULTS` (S3), `MCP_ERROR_CODES` (S3), `createMcpMount` (S4b), `createServiceMcpStdioServer` (S4c) — plus `createServiceMcpInMemoryBridge` on `StartedMcpSurface.createInMemoryBridge(...)` (keeping runtime symbols at 7 and total at **17 ≤ 20**!).
- Types (10): `ServiceMcpAuthMode`, `ServiceMcpOptions`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpMount`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpCredentialsFactory` (all vendor-free structural interfaces!).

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
}

/** Opaque structural mount port passed into `ServiceBuilder.withMcp(mount)` (mirrors `StreamProxyMount`). */
export interface ServiceMcpMount {
  readonly kind: 'netscript.service.mcp-mount';
  readonly options: Readonly<ServiceMcpOptions>;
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
1. **Outermost Hono CORS (`packages/service/src/middleware/service-cors.ts:83-105` on `05c97a7ae`):** Mirroring `#2709`'s `isRpcPreflightTarget`, `createServiceCorsMiddleware` receives `isMcpPreflightTarget` and appends `MCP-Protocol-Version`, `Mcp-Method`, and `Mcp-Name` to explicit `allowHeaders` on `OPTIONS` preflight to `mcpPath`. Allowed preflight returns `204` with `Access-Control-Allow-Origin`; denied preflight returns `204` **without** `Access-Control-Allow-Origin` (`0` authn calls, `0` tool dispatch; **measured** in Probe M3).
2. **Method gate:** Any method other than `POST` (`GET`, `DELETE`, `PUT`, `PATCH`, `HEAD`) returns **HTTP `405 Method Not Allowed`** (`Allow: POST, OPTIONS`; `0` authn/tool dispatch, matching stateless `createLegacyStatelessFallback` `index.mjs:1066` across both `2026-07-28` and `2025-11-25`).
3. **`Host` DNS-rebinding gate:** Validates `Host` against `allowedHosts` (`403` on missing/invalid/foreign `Host`). When `allowedHosts` is omitted and `disableHostValidation !== true`: in production (`NETSCRIPT_ENV=production` / `DENO_ENV=production`) or on non-loopback `serve({ hostname })`, `build()`/`serve()` **throws `MCP_ALLOWED_HOSTS_REQUIRED`**; in non-production (`development`/`test`, including direct `build().fetch()` without a listener!), defaults to `localhostAllowedHostnames()` (`localhost`, `127.0.0.1`, `[::1]`, rejecting foreign `Host` with `403`—**measured** in Probe M3).
4. **Exact browser `Origin` gate:** Absent `Origin` passes (non-browser MCP clients). Present `Origin` MUST match an exact `scheme://host[:port]` entry in `allowedOrigins` (defaulting to the service's `withCors()` exact allowlist / `NETSCRIPT_CORS_ORIGINS`); empty, `null`, malformed, or port-mismatched `Origin` fails **HTTP `403`** (`0` authn; **measured** in Probe M3).
5. **Pre-authenticator cookie/header sink check (`procedure-auth.ts:207-220`):** Checked **strictly BEFORE** `authenticator.authenticate()`. If `(authenticator.mayEmitSetCookies || hasIncomingCookie || authenticator.mayEmitResponseHeaders)` and `allowAuthnResponseHeaders !== true`, fails immediately with **HTTP `503`** (`0` `authenticate()` calls; **measured** in Probe M3) so single-use refresh tokens are never burned. When `allowAuthnResponseHeaders: true`, side-effect headers are validated inside a protected boundary (throwing getters → `503`) and committed strictly before SSE headers flush.
6. **Bounded single-pass body read (`readBoundedJsonBody`, BEFORE `JSON.parse` & BEFORE `createMcpHandler`):** Validates `Content-Type: application/json` (`415`), reads UTF-8 body up to `maxRequestBodySize` (`413 Payload Too Large` BEFORE parsing or authn—**measured** in Probe M3), parses JSON once (`400 -32700` on invalid JSON), rejects legacy JSON-RPC batch arrays (`Array.isArray(parsedBody)` → `400 -32600 MCP_BATCH_UNSUPPORTED`), and rejects out-of-scope `subscriptions/listen` (`-32601 Method not found`), then passes `{ authInfo, parsedBody }` to `createMcpHandler.fetch(req, { authInfo, parsedBody })` (reusing SDK 2.3.1's `parsedBody` fast path at `index.mjs:1188,1466`—zero double reads!).
7. **HTTP-edge authentication & absent/invalid/expired credential distinction:**
   - Under `authMode: 'service-default'`: runs `authenticator.authenticate(...)` + `validatePrincipalExpiry(...)` on every `POST`; absent, invalid, or expired credentials all fail **HTTP `401`** before `createMcpHandler`.
   - Under `authMode: 'per-procedure'`: checks `options.hasCredential(req)` (default: non-blank `Authorization` or `X-Api-Key` header). If `false` (absent): skips `authenticate()`, proceeds anonymous (`principal = undefined`), routes `tools/list` and `tools/call` through the static `authentication: 'none'` registrar (`anonRegistrar`—zero protected tools registered or listed, zero execution side effects; **measured** in Probe M3!). If `true` (present): runs `authenticate()` + `validatePrincipalExpiry()`; invalid or expired credentials fail **HTTP `401`** immediately (**measured** in Probe M3!).
   - *(Note: dynamic per-principal scope-filtered `tools/list` is deferred cleanly to `## Unresolved questions` so `tools/list` never triggers arbitrary authorizer fallback side effects.)*
8. **Route overlap & custom-mount protection:** Default `/api/mcp` sits inside `DEFAULT_PROTECTED_PREFIXES = ['/api']`. Custom paths outside `/api` (e.g., `/custom/mcp`, **measured** in Probe M3) are automatically registered into the authn guard list under `'service-default'` and into `ContractPolicyBindingOptions` (`mcpMountPath`), and build-time overlap checks reject collisions with `/health*`, `/api/openapi.json`, `/api/docs`, service-info, RPC prefixes/aliases, `deferredRoutes`, `streamMounts`, and `retiredPaths` (`MCP_ROUTE_OVERLAP`).

---

### §4. Single-authn SSE handoff, unified shutdown across all 4 transports, and deadlines

#### 4.1 Exchange-scoped `RequestPrincipalScope` + `AuthInfo` identity bridge (**measured** in Probe M3)
- `McpRequestState` assumes `principalScope` ownership from `createAuthnMiddleware`; `createAuthnMiddleware`'s `finally` ends the scope only if streaming ownership was not taken.
- NetScript threads a fresh opaque per-exchange `AuthInfo` through `handler.fetch(req, { authInfo, parsedBody })` and resolves the verified `Principal` + `httpOtelContext` from a module-private `WeakMap<AuthInfo, VerifiedExchangeState>`, defeating SDK 2.3.1's `request.clone()` on legacy `2025-11-25` (`index.mjs:1173`).
- Single-settlement `settleExchange()` ensures `principalScope.end()`, `reader.cancel()`, `activeExchanges.delete()`, and `tracker.leaveCall()` execute **strictly once** for **both** delayed SSE completion AND mid-stream client disconnect through the same Hono scope owner across **both** Deno abort modes (**measured** `scopeEndCount === 1` per exchange in Probe M3).

#### 4.2 Unified lifecycle across `start()`, `serve()`, direct `build().fetch()`, and all 4 transports (**source-inspected** & **measured** in Probe M4)
- **Shared lifecycle tracker across `start()` AND `serve()` (`service-builder-impl.ts:722-779`, `service-listener.ts:85-120`):** S4c refactors `ServiceBuilder.serve()` and `startServiceListener(...)` to share the same `createServiceLifecycleTracker()` + `ServiceShutdownCoordinator` used by `startServiceLifecycle(...)` (`started-service.ts:201-290`), so `RunningService.stop()` and `StartedService.stop()` execute the **exact same 3-phase MCP shutdown**:
  - **Phase 1 (`state = 'draining'`, `shutdownController.abort()`):** Admission fence rejects new MCP calls (`503` / `-32000`), aborts `shutdownSignal` into every active procedure's `effectiveSignal`, and waits up to `drainTimeoutMs` for `inFlight === 0` (including active SSE exchanges holding their own `tracker.enterCall()`).
  - **Phase 2 (`state = 'closing'`, `closeController.abort()`, bounded teardown budget `mcpCloseTimeoutMs` before hooks):** Calls `mcpHandler.close()`, closes every remaining entry in NetScript's **`activeExchanges`** (single-use modern `2026-07-28` & legacy `2025-11-25` HTTP servers, removed on `settleExchange()`) AND **`activeSessions`** (reusable stdio & in-memory servers, kept across requests until `handle.close()` or `stop()`), fences any pending async-factory `register()` straggler (`if (closing) { await s.close(); throw ...; }`—**measured** in Probe M4), cancels SSE readers, and revokes remaining scopes.
  - **Phase 3 (`onShutdown` hooks + DB disposal under `cleanupTimeoutMs`):** Runs after bounded MCP teardown completes.
- **Direct `build().fetch()` (no `start()`/`serve()`):** Captures a fallback `cleanAsyncRoot` (`AsyncLocalStorage.snapshot()`) and lightweight per-app `activeExchanges` tracker so `ServiceApp.fetch()` works cleanly in unit tests and custom hosts; `createServiceMcpStdioServer(started)` and `StartedMcpSurface.createInMemoryBridge()` strictly require a `StartedService` from `start()`.

#### 4.3 Locked interceptor order & deadlines through body reads (**measured** in Probe M4)
```text
1. routingInterceptors:
   (a) McpTelemetryRoutingPlugin (after: ['~tracing'] -> init runs LAST -> prepends OUTERMOST!)
       resolves _meta.traceparent vs httpOtelContext, filters W3C baggage, detaches ALS, opens SpanKind.SERVER span
   (b) @orpc/opentelemetry TracingHandlerPlugin (name: '~tracing') -> opens child SpanKind.INTERNAL `orpc.<path>` span
2. interceptors:
   (a) TimeoutHandlerPlugin({ timeout: timeoutMs, streamingTimeout: streamingTimeoutMs })
3. clientInterceptors (outer -> inner):
   (a) McpTelemetryClientPlugin — stamps gen_ai.tool.name, rpc.method, keys-only arg_keys; wraps iterator next() + return()
   (b) SignalSyncHandlerPlugin — binds AbortSignal <-> AsyncIteratorObject / ReadableStream
   (c) NetScriptUnaryTimeoutRacePlugin — races unary completion against `signal` (ORPCError('TIMEOUT') at timeoutMs)
   (d) NetScriptMcpOutputGuardPlugin — signal-aware binary reads (`readBoundedStreamAsBlob(stream, maxBinaryBytes, signal)`)
       + §5 payload/projected-wire/error/progress ceilings
4. Procedure middleware (RFC 0012 wrapRouterWithProcedurePipeline, inputSchemasLengthAtUse: 0, ONCE):
   enforceProcedureAuth -> withProcedureRateLimit -> Zod validateInput -> Handler -> Zod validateOutput
```
- **Stalled binary read deadline proof (Probe M4):** `readBoundedStreamAsBlob` wires `opts.signal` to `reader.cancel(signal.reason)`, races every `reader.read()` against abort, checks `aborted || signal.aborted` *after* `Promise.race` (defeating Web Streams' `{ done: true }` cancel race!), and releases `reader.releaseLock()` in `finally` (**measured** under 30 ms deadline: returns `TIMEOUT` in `< 46 ms`, `stalledStreamCancelled === true`, `stream.locked === false`).
- **Deno `2.9.8` abort conformance (`#1701`, measured in Probes M3 & M4):** Both delayed SSE completion and mid-stream disconnect pass through the same Hono scope owner in **both** `--unstable-no-legacy-abort` (zero warnings) and default Deno `2.9.8` abort mode (`scopeEndCount === 1`, live disconnect latency `< 1 ms`).

---

### §5. Bounded MCP output, wire, binary, progress, and error representations

NetScript measures **both** the serialized JSON payload AND the **actual projected MCP `CallToolResult` wire JSON** inside `NetScriptMcpOutputGuardPlugin` (sharing `McpRegistrar`'s `OpenAPIJsonSerializer` so `Date`/`BigInt` serialize cleanly before UTF-8 measurement):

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

#### 6.1 Explicit `SpanKind.SERVER` MCP span, topological ordering, & real W3C baggage filtering (**measured** in Probe M5)
- **Why NetScript opens its own `SpanKind.SERVER` span (`@orpc/opentelemetry@2.0.0-beta.53/dist/tracer.js:56`, source-inspected):** `OpenTelemetryTracer.startSpan` calls `this.tracer().startSpan(name, undefined, parentContext)` (`SpanKind.INTERNAL`), and OTel spans cannot change `SpanKind` after creation.
- **Exact span hierarchy & topological ordering (`@orpc/shared@2.0.0-beta.53/dist/plugin.js:6-36`, source-inspected & measured in Probe M5):**
  1. `McpTelemetryRoutingPlugin` declares **`after: ['~tracing']`** so `sortPlugins` runs its `init()` *after* `TracingHandlerPlugin` (`name: '~tracing'`), prepending NetScript's routing interceptor **outermost**.
  2. It validates W3C `_meta.traceparent` (takes precedence over HTTP parent when valid; absent/malformed falls back to captured `httpOtelContext`), **filters W3C `baggage` on BOTH `_meta.baggage` AND HTTP fallback `baggage`** against `allowedBaggageKeys` (default empty allowlist—stripping untrusted keys like `tenant=`/`admin=` while keeping allowlisted keys), strips raw trace/baggage headers from `StandardRequest.headers` so `TracingHandlerPlugin` inherits NetScript's active span, detaches ambient caller ALS via `lifecycle.cleanAsyncRoot`, and starts **`mcp.tools/call` (`SpanKind.SERVER`)** under the resolved parent (`parentSpanId` = remote `_meta` span or `@hono/otel` HTTP span).
  3. Underneath it, `TracingHandlerPlugin` creates its child `SpanKind.INTERNAL` `orpc.<path>` span (`parentSpanId === mcpServerSpan.spanId`, **measured** in Probe M5).
  4. `McpTelemetryClientPlugin` stamps `gen_ai.tool.name`, `rpc.method`, `netscript.mcp.arg_keys` (keys-only; never raw values), `netscript.mcp.result_bytes`, and wraps `AsyncIteratorObject` so **both `next()` pulls AND `return()`/`finally` cleanup** execute inside detached ALS + active trace context (**measured** `cleanupAlsObserved === undefined` in Probe M5).
- **Span ownership alongside `#248`:** `@netscript/telemetry/ai` owns outbound client/agent `SpanKind.CLIENT` spans; `@netscript/telemetry/mcp` owns inbound service-side `SpanKind.SERVER` spans (`mcp.tools/call`); `@hono/otel` owns outer HTTP transport spans when falling back to HTTP parenting.
- **`@opentelemetry/api@^1.10.0` peer alignment (measured negative control):** `deno eval --no-lock --no-config` importing `npm:@opentelemetry/api@1.9.1` + `npm:@orpc/opentelemetry@2.0.0-beta.53` fails with `peer @opentelemetry/api@>=1.10.0 <1.11.0` and `SyntaxError` (`export 'logs'` missing at `@opentelemetry/instrumentation@0.301.2/dist/autoLoader.mjs:2:10`). Slice S5 aligns root `deno.json` + `deno.lock` to `@opentelemetry/api@^1.10.0` before importing `@orpc/opentelemetry@2.0.0`.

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
deno check --no-lock --config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
```

| Probe | Verified Guarantees | Measured Outcome |
|---|---|---|
| **Isolated check** | Browser `lib: ["esnext", "dom"]`, `strict: true`, `isolatedDeclarations: true`, v1+v2 composition, `0` server/MCP modules in `deno info` | **PASS** (`BROWSER_GRAPH_CLEAN_OK`) |
| **F-5 `doc --lint` + `publish`** | Pure-type `types.ts` referenced from `mod.ts` (`+0` root exports) and exported on `./mcp` | **PASS** (`DOC_LINT_EXIT: 0`, `PUBLISH_DRY_RUN_EXIT: 0`) |
| **M1** | v1/v2 replace parity, **BOTH orders** of `mcpMeta` + `mcp.tool` via `projectAuthoritativeMcpRouter`, enriched `GET`/`DELETE` annotations, `icons`/`_meta`, collision `TypeError` | **PASS** (`43–81 ms`) |
| **M2** | HTTP + non-HTTP (`InMemoryTransport`) 1× authz & 1× quota parity, `FORBIDDEN` mismatch, lazy internal rejection, sibling 24 B+24 B Blobs rejected (> 32 B), 495 B escaped JSON rejected (> 900 B wire cap), 1,073 B error-without-`data` & 1,050 B mid-iterator error bounded `≤ 512 B`, `BigInt`+`Date` | **PASS** (`49–54 ms`) |
| **M3** | Bounded body `413` BEFORE parse/authn, denied CORS preflight (`204`, no `ACAO`, `0` authn), custom mount `/custom/mcp`, `service-default` + `per-procedure` (anon `tools/list` static public-only, anon protected tool unregistered `-32602`, expired token `401`, foreign `Host` `403`), same-Hono-owner delayed SSE + disconnect (`scopeEndCount === 1` each) | **PASS** in BOTH Deno abort modes (`110–121 ms`) |
| **M4** | Stalled binary `ReadableStream` under 30 ms deadline → `TIMEOUT` (`< 46 ms`, cancelled, `locked === false`), pending async-factory fenced on `stop()`, unified shutdown closing modern `2026-07-28`, legacy `2025-11-25`, AND reusable in-process/stdio session | **PASS** in BOTH Deno abort modes (`43–46 ms`) |
| **M5** | Explicit NetScript `SpanKind.SERVER` `mcp.tools/call` via `after: ['~tracing']`, exact `parentSpanId` (`_meta` & HTTP fallback & malformed), child `SpanKind.INTERNAL` oRPC span, real W3C `Baggage` filtering on BOTH `_meta` & HTTP fallback, pull + `finally` cleanup ALS detachment (`cleanupAlsObserved === undefined`), keys-only redaction + pinned `1.9.1` peer-crash control | **PASS** (`12–20 ms`) |

---

### §9. Downstream consumers & compatibility impact

- **Public API:** `0.0.11` adds strictly additive, zero-breaking subpaths (`@netscript/contracts/mcp`, `@netscript/telemetry/mcp` attributes). `0.1.0` adds `ServiceBuilder.withMcp(mount)` / `DefineServiceOptions.mcp` / `StartedService.mcp` and `@netscript/service/mcp` (`+0` exports on `service/mod.ts`) riding oRPC v2 GA (`#2672`) + Prisma 8 (`#313`).
- **Generated code & scaffolding:** No existing scaffolded service enables MCP automatically; services not importing `@netscript/service/mcp` load zero `@orpc/mcp` or `@modelcontextprotocol/server` modules.
- **Security posture:** Fail-closed across tool opt-in (`enabled: true`, `audience !== 'internal'`), HTTP auth (`service-default`, pre-authn cookie-sink rejection, bounded body `413`, exact Origin/CORS, fail-closed prod Host), procedure authz (6-row matrix matching `procedure-auth.ts`, distinct `runWithHttpMcpDeferred`), dual payload + projected-wire resource bounds, and telemetry privacy (keys-only, W3C baggage allowlist).
- **Release gate:** Downstream applications migrate once at `0.1.0`—gated on **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + DB overhaul (`#313`).

---

### §10. Executable, file-bounded slice decomposition & archetype gate mapping

Every slice is bounded strictly `< 30` files (max `11` files/slice), names exact concrete files, aligns `@netscript/service/mcp` exports progressively (`S3`: 11 → `S4b`: 13 → `S4c`: 17 ≤ 20), and maps required gates from `.llm/harness/gates/archetype-gate-matrix.md` and `SCOPE-docs.md`:

| Slice | Milestone | Blocking Deps | Exact Concrete Files (Count) | Archetype / Overlay Gates & Commands + Mandatory Negative Controls |
|---|---|---|---|---|
| **S0 (this PR)** | `0.0.11` | None (refs `#2671`, `#2672`, `#1698`) | `rfcs/0016-orpc-v2-auto-mcp.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/{supervisor,research,plan,worklog,context-pack,drift}.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/{mcp-v2-probes.ts,mcp-meta-isolated-check.ts,isolated-declarations.deno.json}` (**10 files**) | `SCOPE-docs.md`: `deno task docs:links`, standalone probe lint/check/test in both Deno abort modes, `isolatedDeclarations` + `deno info` browser graph check, `git diff --stat origin/main...HEAD -- packages/ plugins/ deno.json deno.lock` empty, independent DESIGN-EVAL PASS. |
| **S1** | `0.0.11` | S0 accepted | `packages/contracts/{deno.json,mcp.ts,src/domain/procedure-meta.ts,src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts,tests/procedure-meta-independence_test.ts}`, `packages/telemetry/{deno.json,mcp.ts,src/attributes/mcp.ts,tests/mcp-attributes_test.ts}` (**10 files**) | **Arch 1 (`contracts`) + Arch 2 (`telemetry`):** `F-1..F-19` via `deno task arch:check`, `deno run --allow-read --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/contracts` & `--root packages/telemetry`, `deno task --cwd packages/contracts publish:dry-run` & `--cwd packages/telemetry publish:dry-run`, `deno doc --json` F-5 (`≤ 20` on `./mcp`, `+0` on existing), `isolatedDeclarations` consumer test, `deno info` browser graph check (`0` server deps). Negatives: repeated `mcpMeta` clears prior limits; server import fails test. |
| **S2** | `chore/orpc-v2-shadow` | S1, RFC 0013 Phase 1, `#1699`, `#1701` | `.github/workflows/orpc-v2-shadow.yml`, `tests/shadow/orpc-v2-mcp-compat_test.ts` (**2 files**) | **Shadow CI lane:** resolves live shadow catalog versions (`deno eval 'const c=JSON.parse(await Deno.readTextFile("deno.json")).catalog; console.log(c["@orpc/mcp"], c["@modelcontextprotocol/server"], c["@opentelemetry/api"]);'`) and runs `deno test --allow-all --unstable-no-legacy-abort tests/shadow/orpc-v2-mcp-compat_test.ts` + `deno test --allow-all tests/shadow/orpc-v2-mcp-compat_test.ts` against the workspace's live `@orpc/*` beta/RC + `@modelcontextprotocol/server@2.x` + `@opentelemetry/api@^1.10.0` (never hardcoded `beta.53`). |
| **S3** | `0.1.0` | S2, `#2672` (oRPC v2 GA), `#313` (Prisma 8), `#2714` | `packages/contracts/{src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts}`, `packages/service/{deno.json,src/mcp/mod.ts,src/mcp/types.ts,src/mcp/projection.ts,src/mcp/filter.ts,src/mcp/registrar.ts,src/mcp/output-guard.ts,tests/mcp-registrar_test.ts,tests/mcp-output-guard_test.ts}` (**11 files**) | **Arch 1 + Arch 4:** exports S3's implemented `@netscript/service/mcp` symbols (`createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, + S3 types = 11 ≤ 20). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts`, `publish:dry-run`, `packages/service/deno.json` `publish.include` check. Negatives: BOTH orders of `mcpMeta`+`mcp.tool`, unmarked/disabled/bare `mcp.tool`/`internal`/`optional`/deprecated (`0` reg/exec), collision `TypeError`, invalid icon URI, sibling nested Blobs, escaped wire cap, error-without-`data` & mid-iterator error truncation, stalled binary read cancelled+unlocked, empty iterator, infinite without `progressToken`. |
| **S4a** | `0.1.0` | S3, RFC 0012 Stage 2 (`#2671`) | `packages/service/src/runtime/http-auth-edge-state.ts`, `packages/service/src/auth/auth-middleware.ts`, `packages/service/src/auth/contract/{contract-policy.ts,contract-authorizer.ts,contract-overlay-authorizer.ts}`, `packages/service/src/mcp/policy-admission.ts`, `packages/service/tests/mcp-policy-admission_test.ts` (**7 files**) | **Arch 4:** `F-1..F-19` via `deno task arch:check`, `run-deno-test.ts`. Negatives: all 6 authorizer matrix rows matching `procedure-auth.ts:339-417` (`runWithHttpMcpDeferred` keeps `httpAuthzVerified === false`; overlay unmarked & non-contract authz fail at `build()`; strict fallback requires indexed path; lazy branch rejection at `start()` & first admission; strictly 1× authz + 1× quota over HTTP & non-HTTP). |
| **S4b** | `0.1.0` | S4a, `#1699` | `packages/service/src/middleware/service-cors.ts`, `packages/service/src/mcp/{mod.ts,http-handler.ts,http-guards.ts,exchange-auth.ts}`, `packages/service/src/builder/{service-mcp.ts,service-builder.ts,service-builder-impl.ts}`, `packages/service/src/types.ts`, `packages/service/tests/mcp-http-guards_test.ts` (**10 files**) | **Arch 4:** adds `createMcpMount` + `ServiceMcpMount` to `@netscript/service/mcp` (`13 ≤ 20`; `packages/service/mod.ts` `+0` exports!). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts --root packages/service`, `publish:dry-run`, `deno info packages/service/mod.ts` disabled-MCP check (`0` `@orpc/mcp` / `@modelcontextprotocol/server` modules). Negatives: allowed & denied CORS preflight (`204`, `0` authn, MCP headers appended on `mcpPath`), `GET`/`DELETE` `405`, bounded body `413` before parse, batch `400`, `subscriptions/listen` `-32601`, exact `Origin` `403`, prod fail-closed `Host` & direct `build().fetch()` Host, pre-authn cookie-sink `503` (`0` `authenticate()`), `service-default` & `per-procedure` absent/invalid/expired, custom `/custom/mcp`, route overlaps. |
| **S4c** | `0.1.0` | S4b, `#1701` | `packages/service/src/mcp/{mod.ts,lifecycle.ts,stdio-server.ts}`, `packages/service/src/runtime/started-service.ts`, `packages/service/src/builder/{service-builder-impl.ts,service-listener.ts,service-shutdown.ts}`, `packages/service/src/presets/define-service.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/service/tests/mcp-lifecycle_test.ts`, `packages/plugin/tests/plugin-service-mcp_test.ts` (**11 files**) | **Arch 4 + Plugin:** completes `@netscript/service/mcp` (`17 ≤ 20`). Gates: `deno task arch:check`, full export-map `run-deno-doc-lint.ts --root packages/service` & `--root packages/plugin`, `publish:dry-run`, `deno test` in BOTH `--unstable-no-legacy-abort` and default Deno abort mode (`#1701`). Negatives: same-Hono-owner delayed SSE & mid-stream disconnect (`scopeEndCount === 1`), pending async-factory fenced on `stop()`, unified `start()` & `serve()` 3-phase shutdown closing modern + legacy `2025-11-25` + stdio + in-memory sessions, non-coop unary `TIMEOUT` race, dual-router plugin binding canonical nested `router` only. |
| **S5** | `0.1.0` | S4c, `#248` | `deno.json`, `deno.lock`, `packages/telemetry/{mcp.ts,src/mcp/mcp-telemetry-plugin.ts,tests/mcp-telemetry-plugin_test.ts}`, `packages/service/src/mcp/registrar.ts`, `packages/service/tests/mcp-telemetry_test.ts` (**7 files**) | **Arch 2 + Arch 4:** aligns `@opentelemetry/api@^1.10.0` in `deno.json` + `deno.lock` before first `@orpc/opentelemetry@2.0.0` import; completes `@netscript/telemetry/mcp` (`6 ≤ 20`). Gates: `deno task arch:check`, `deno task deps:check`, `run-deno-doc-lint.ts --root packages/telemetry`, `publish:dry-run`. Negatives: `after: ['~tracing']` explicit `SpanKind.SERVER` span parenting `SpanKind.INTERNAL` oRPC child, exact `parentSpanId` (`_meta` vs HTTP fallback vs malformed), real W3C `Baggage` filtering on BOTH `_meta` & HTTP fallback, pull + `finally` cleanup ALS detachment, keys-only redaction, `#248` client/server correlation. |
| **S6** | `0.1.0` | S4c, S5, `#2581` (landed PR `#2590`) *(optional non-blocking: `#1137`)* | `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`, `plugins/ai/README.md`, `packages/service/README.md`, `docs/site/content/guides/mcp-services.md` (**4 files**) | **Integration + Docs + Release:** live `plugins/ai` (`plugin ai mcp add orders --service orders --path /api/mcp --auth ORDERS_MCP_TOKEN`) + `@netscript/ai/mcp` calling real `withMcp(createMcpMount(...))` service with authn/authz + `deno task e2e:cli` + `deno task docs:links` + `deno task docs:readme:check`. |

---

## Drawbacks

1. **Pre-GA upstream churn:** `@orpc/mcp` is currently `2.0.0-beta.53`. Isolating all `@orpc/mcp` imports inside `packages/service/src/mcp/` behind structural `ServiceMcpMount` and tracking live betas in Slice S2 absorbs churn, at the cost of maintaining the shadow check.
2. **Additional dependency in `@netscript/service` at `0.1.0`:** Adds `@orpc/mcp` and `@modelcontextprotocol/server@2.x` to `packages/service/src/mcp/` (strictly isolated behind `@netscript/service/mcp` so services not importing `./mcp` load zero MCP modules).
3. **Auth & lifecycle coordination seams:** Transferring `RequestPrincipalScope` ownership, adding `runWithHttpMcpDeferred`, unifying `serve()`/`start()` shutdown in `service-listener.ts`, and computing projected wire bounds add concurrency/boundary seams requiring dedicated adversarial tests (Slices S3–S4c).
4. **Coordinated `@opentelemetry/api@^1.10.0` bump:** Required by `@orpc/opentelemetry@2.0.0` at `0.1.0` (including `deno.lock` update in S5).

---

## Rationale and alternatives

1. **Rely solely on OpenAPI→MCP (`#1126` / `#1139`) for runtime agents:** *Rejected.* Adds an extra HTTP hop, cannot share in-process contract authz/quotas cleanly, lacks native `AsyncIteratorObject` progress & `AbortSignal` cancellation, and requires exposing OpenAPI on internal services.
2. **Place `createMcpMount` inside Layer 2 `@netscript/mcp`:** *Rejected.* `@netscript/mcp` depends on `@netscript/fresh-ui/registry`, `@netscript/aspire`, `@netscript/plugin/health`, and `@netscript/telemetry/query` for dev/CLI tooling; importing it into production services violates layering.
3. **Re-export MCP mount types from `packages/service/mod.ts` or wire `@orpc/mcp` directly in `service-builder-impl.ts`:** *Rejected.* Re-exporting from `packages/service/mod.ts` grows an already-over-cap F-5 entrypoint (134 symbols), and direct wiring loads `@orpc/mcp` even for services that never use MCP. Keeping `types.ts` referenced via `import type` and exported on `@netscript/service/mcp` yields **+0 exports on `mod.ts`**, passes full-export-map `deno doc --lint` + `deno publish --dry-run`, and loads zero MCP modules when disabled.
4. **Use upstream `mcp.tool(...)` directly in `@netscript/contracts` or default-allow filtering:** *Rejected.* Breaks browser-safe contracts and causes accidental exposure of internal/admin procedures.
5. **Serve only `2026-07-28` (`legacy: 'reject'`) by default:** *Rejected.* Breaks `@netscript/ai/mcp` (prior to `#1702`) and existing `2025-11-25` MCP clients; serving both eras from one factory with our `AuthInfo` bridge costs nothing while still allowing `legacy: 'reject'`.

---

## Breaking changes and migration

- **Milestone `0.0.11` (Slices S0–S1):** **Zero breaking changes.** `@netscript/contracts/mcp` and `@netscript/telemetry/mcp` attributes are strictly additive.
- **Milestone `0.1.0` (Slices S3–S6):** Rides the coordinated pre-1.0 cut-over governed by RFC 0013 (`#2672`, `@orpc/*@2.0.0` GA), RFC 0012 Stage 2 (`#2671`), and Prisma ORM 8 (`#313`), plus `@opentelemetry/api` `^1.9.1` → `^1.10.0`.
- **Contract migration from `0.0.11` to `0.1.0`:** Zero source edits required for `.meta(mcpMeta({ enabled: true, ... }))` calls—identical replace semantics hold in both versions, while `netscript migrate orpc-v2` migrates `.route(...)` → `.meta(routeMeta(...))` per RFC 0013.

---

## Prior art

- **RFC 0009 (`withStreamProxy`, `packages/service/src/builder/service-stream-proxy.ts`):** Structural mount port (`StreamProxyMount`), build-time overlap checks, pre-authn request-state handoff, and fail-closed `setCookies`/`responseHeaders` rules.
- **RFC 0012 (`rfcs/0012-orpc-router-client-pipeline.md`, PR `#2711`):** `VerifiedPrincipalRecord`, `RequestPrincipalScope`, `enforceProcedureAuth`, pre-authenticator cookie-sink check, `withProcedureRateLimit`, `StartedService`, and `cleanAsyncRoot` + `wrapDetachedAsyncIterator`.
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`, PR `#2674` & S3 PR `#2709`):** Browser-safe `defineMeta` helpers, scoped CORS preflight header injection (`service-cors.ts:83-105`), `chore/orpc-v2-shadow`, and `0.0.11` → `0.1.0` staged rollout.
- **Epic `#1698` (`#1699`, `#1701`, `#1702`) & `@modelcontextprotocol/server@2.3.1`:** Dual-era `createMcpHandler`, `hostHeaderValidationResponse`, and Deno HTTP abort conformance.
- **`@netscript/mcp` (`packages/mcp/src/application/runner/mcp-server.ts`):** Token/byte-bounded MCP tool results (`DEFAULT_TRUNCATION_POLICY`).

---

## Unresolved questions

Tracked as safe-to-defer follow-ups (non-blocking for RFC acceptance or Slices S1–S6):

1. **OAuth 2.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource`, RFC 9728) & `WWW-Authenticate` `insufficient_scope` challenges:** `@modelcontextprotocol/server@2.3.1` already ships `buildOAuthProtectedResourceMetadata` and `createScopeChallengeResponse`, and our `authMode: 'per-procedure'` + `AuthInfo` seam preserves full compatibility; full OAuth 2.1 Resource Server wiring belongs in a dedicated follow-up integrated with `plugins/auth`.
2. **Dynamic per-principal scope-filtered `tools/list` (`filterToolsForPrincipal`):** Deferred so `tools/list` stays strictly side-effect-free (no arbitrary authorizer fallback invocation during listing); anonymous `'per-procedure'` `tools/list` uses pure static `policy?.authentication === 'none'` contract metadata.
3. **Exact upstream `@orpc/mcp@2.0.0` GA API surface:** Verified on `2.0.0-beta.53`; beta-to-GA shifts are tracked continuously by Slice S2 on `chore/orpc-v2-shadow` before `0.1.0`.
4. **Final RFC number:** `RFC 0016` number assigned on Draft (`rfcs/0016-orpc-v2-auto-mcp.md`); formal acceptance is still pending owner resolution of R3 `B2`–`B8` (per [rfcs/README.md](./README.md)).

---

## Future possibilities

- **MCP `resources` and `prompts` exposure** via `@netscript/contracts/mcp`.
- **OAuth 2.1 MCP Resource Server integration (`plugins/auth`)** exposing RFC 9728 metadata and step-up scope challenges from contract `access.authorization.scopes`.
- **Dynamic tool catalogs & `notifications/tools/list_changed` / `subscriptions/listen`** backed by `createMcpHandler`'s `ServerEventBus` once authenticated subscription lifecycles are designed.
- **Per-tool MCP execution budgets & cost telemetry (`#950`)** feeding NetScript's agent-runtime control plane.
