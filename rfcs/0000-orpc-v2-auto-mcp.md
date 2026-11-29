---
rfc: 0000
title: oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)
status: Draft
authors: ["@rickylabs"]
created: 2026-11-29
tracking-issue: https://github.com/rickylabs/netscript/issues/2712
target-milestone: 0.0.11
---

# oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)

> **Status: Draft (`rfc: 0000`).** RFC number will be assigned by a maintainer upon acceptance. Tracking issue [#2712](https://github.com/rickylabs/netscript/issues/2712) stays open to track child implementation slices. Every statement about current NetScript or upstream behavior below is tagged as **source-inspected** (against `origin/main` `80c45587c` with Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, and cached `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1`) or **measured** (from the standalone empirical probe suite in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts) and [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts), executed with `--no-lock --no-config` and zero workspace edits); target architecture and phased delivery steps are tagged as **derived**. Companion RFCs: [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), and [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`). **Release gate constraint:** `0.1.0` runtime activation does **not** land until **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + NetScript DB overhaul (`#313`) land.

---

## Summary

oRPC v2 ships `@orpc/mcp`, a first-party adapter (`McpRegistrar`) that projects oRPC routers directly onto `@modelcontextprotocol/server@2.x` (`McpServer`) with JSON Schema derivation, OpenAPI metadata fallback, `AsyncIteratorObject` progress notifications, cancellation propagation, and W3C `traceparent` forwarding. However, adopting raw `@orpc/mcp` directly inside NetScript exposes **seven empirically verified hazards** (**source-inspected** & **measured** against `@orpc/mcp@2.0.0-beta.53` and `@modelcontextprotocol/server@2.3.1` on Deno `2.9.8`): (1) `McpRegistrar` is **default-allow**, exposing every router procedure—including `access: { audience: 'internal' }` and unmarked routes—unless filtered; (2) `@orpc/mcp` imports `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe, server-free invariant; (3) Hono's `createAuthnMiddleware` `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` before or during SSE tool execution, `createMcpHandler` clones `Request` before its `2025-11-25` legacy fallback (breaking `WeakMap<Request>`), and naive mount-level HTTP authorization would trigger RFC 0012's `httpAuthzVerified` fast paths in `procedure-auth.ts:144-155`; (4) SDK 2.3.1's `handler.close()` closes only modern `inflight` instances (leaving legacy `2025-11-25` and async-factory stragglers untracked), and `TimeoutHandlerPlugin` alone does not abort non-cooperative unary promises; (5) `McpRegistrar` has no output byte cap, duplicates JSON into `content[0].text` + `structuredContent`, base64-encodes arbitrary `Blob`/`ReadableStream` values on success and error, fails validation on empty `AsyncIteratorObject`s, and does not bound infinite pub-sub iterators; (6) upstream `METHOD_ANNOTATIONS` omits `destructiveHint` on `DELETE` and `GET`; and (7) `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2` (`peer @opentelemetry/api@>=1.10.0 <1.11.0`), which throws `SyntaxError` (`export 'logs'` missing) on NetScript's pinned `@opentelemetry/api@^1.9.1`.

This RFC specifies a **fail-closed, contract-driven, router-native MCP surface** organized into **F-5-compliant subpaths** (**derived**): browser-safe `@netscript/contracts/mcp` (`7` symbols ≤ 20, zero server deps, identical replace semantics across `0.0.11` and `0.1.0`); `@netscript/service/mcp` (`17` symbols ≤ 20) exporting `createMcpMount(...)` passed into `ServiceBuilder.withMcp(mount)` / `defineService({ mcp })` / `createPluginService({ mcp })` (mirroring RFC 0009's `withStreamProxy(mount)` so services with MCP disabled load **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules); strict binding to the single RFC 0012 policy-wrapped canonical nested router with distinct mount deferral (never setting `httpAuthzVerified`), full 6-row authorizer admission matrix, explicit HTTP method/CORS/Origin/Host/cookie-sink rules, NetScript-owned unified shutdown across all four transports, bounded MCP output/binary/progress/error serialization, and pre-span `routingInterceptors` OTel GenAI/MCP tracing on `@netscript/telemetry/mcp` (`6` symbols ≤ 20). Additive `0.0.11` metadata and telemetry constants land first, shadow-branch verification runs on `chore/orpc-v2-shadow`, and runtime execution ships in `0.1.0` alongside oRPC v2 GA and Prisma 8 (`#313`).

---

## Motivation

### Why router-native MCP exposure matters (**source-inspected**)

NetScript services already define strongly typed, schema-validated, contract-authorized oRPC procedures (`@netscript/contracts` + `@netscript/service`), and NetScript already ships two complementary MCP capabilities:

1. **Dev-time introspection (`@netscript/mcp`, `#1126`):** `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts` fetches live `/api/openapi.json` documents out-of-band so coding agents can inspect running services without modifying service code. Execution (`invoke_service_operation`, `#1139`) is intentionally F2-gated for dev-time exploration.
2. **Runtime AI MCP client & Aspire service discovery (`@netscript/ai/mcp`, `plugins/ai`, PR `#2590`):** `@netscript/ai/mcp` consumes remote Streamable HTTP MCP servers via `StreamableHttpMcpTransport`, and `plugins/ai` (`plugin ai mcp add <id> --service <name> --path <path> --auth <ENV>`) discovers first-party NetScript services through Aspire environment variables.

What is missing is the **service-side runtime producer**: exposing a NetScript service's domain operations to runtime AI agents or external MCP clients currently requires hand-writing a separate `McpServer`, duplicating Zod schemas, manually wiring authn/authz/quotas, and re-implementing error masking, progress notifications, cancellation, and tracing—drifting away from the oRPC contract.

### Why raw `@orpc/mcp` cannot be dropped in unguarded (**source-inspected** & **measured**)

Source inspection of `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1`, backed by five standalone probes (`Probes M1–M5` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts)) and a browser-lib `isolatedDeclarations` check ([mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts)), exposes seven concrete pitfalls:

1. **Default-allow exposure (`registrar.js:145-153`, measured in Probe M1):** Omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and deprecated operations (`12/12` exposed in Probe M1). Upstream `mcp.tool(...)` (`meta.js:8-25`) has no `enabled` switch.
2. **Contract layer contamination (`@orpc/mcp/package.json`, source-inspected):** `@orpc/mcp` depends on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, and `@modelcontextprotocol/server`. Importing it in `@netscript/contracts` breaks browser/edge consumers and violates `@netscript/contracts`'s server-free boundary.
3. **HTTP authn, legacy `request.clone()`, and RFC 0012 `httpAuthzVerified` bypass hazards (`index.mjs:95,136,1173`, `auth-middleware.ts:178-180`, `procedure-auth.ts:144-155`, source-inspected & measured in Probe M3):**
   - `createMcpHandler` settles SSE `Response`s *before* or *during* tool execution, so Hono's `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` prematurely.
   - `classifyEntryRequest` calls `request.clone()` before invoking `serveLegacyRoute`, so `reqCtx.requestInfo !== originalRequest` on every `2025-11-25` call (`legacySawOriginalRequestIdentity === false`).
   - `enforceProcedureAuth` (`packages/service/src/middleware/procedure-auth.ts:144-155`) fast-paths overlay unmarked leaves, path-only non-contract services, and unindexed leaves whenever `isHttpAuthzVerifiedForService` is `true`—so mount-level HTTP deferral MUST NEVER set `HTTP_AUTHZ_VERIFIED_SERVICES`.
4. **Incomplete upstream shutdown & non-cooperative deadlines (`index.mjs:1500-1506`, `timeout.js:10-61`, `signal-sync.js:31-44`, source-inspected & measured in Probe M4):**
   - SDK 2.3.1's `handler.close()` closes only modern `inflight` instances and `listenRouter`; legacy `2025-11-25` instances and async-factory completions racing `close()` are not tracked by `handler.close()`.
   - `TimeoutHandlerPlugin` only aborts `signal`, so non-cooperative unary handlers hang indefinitely unless raced at the MCP handler boundary, and non-cooperative async generators defer `finally` until their inner `await` settles.
5. **Unbounded representations (`registrar.js:210-301`, source-inspected & measured in Probes M2 & M4):** `McpRegistrar` enforces no JSON/text/progress/error byte limit, duplicates JSON into `content[0].text` + `structuredContent`, buffers entire top-level `ReadableStream`s via `new Response(stream).blob()`, embeds nested `Blob`s on both success and error responses, fails `McpServer.validateToolOutput` on empty `AsyncIteratorObject`s, and loops forever on infinite pub-sub iterators.
6. **OpenAPI annotation delta (`registrar.js:17-23`, measured in Probe M1):** `METHOD_ANNOTATIONS` maps `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true }` and `PUT`/`DELETE` → `{ idempotentHint: true }`—omitting `destructiveHint: true` for `DELETE` and `destructiveHint: false` for `GET`/`HEAD`.
7. **OTel span ordering & `@opentelemetry/api` peer crash (`handler.js:15,27-53`, measured in Probe M5 & standalone negative control):** `StandardHandler` runs `TracingHandlerPlugin` inside `routingInterceptors` *before* `clientInterceptors`, so trace-parent precedence and ALS root detachment must run in `routingInterceptors` ahead of `TracingHandlerPlugin`. Moreover, `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2` (`peer @opentelemetry/api@>=1.10.0 <1.11.0`), which throws `SyntaxError` (`export 'logs'` missing) on NetScript's pinned `@opentelemetry/api@^1.9.1` (**measured**).

---

## Guide-level explanation

> **Derived design.** All examples below match actual NetScript signatures on `origin/main` (`80c45587c`): `ServiceBuilder.withAuthz({ authorizer })`, flat `ServiceBuilder.withProcedureRateLimit({ limit, windowMs, store })`, `defineService(..., { auth: { authn, authz } })`, and `plugins/ai` Aspire `--auth` discovery (`plugins/ai/src/cli/mcp-discovery-runtime.test.ts:54-65`).

### 1. Opting procedures into MCP via `@netscript/contracts/mcp` (fail-closed)

Nothing in a service router is exposed over MCP unless the contract explicitly declares `mcpMeta({ enabled: true })`. `@netscript/contracts/mcp` is 100% browser-safe (zero `@orpc/mcp`, `@orpc/server`, `@orpc/openapi`, or `@modelcontextprotocol/server` imports).

**Phase 0 (`0.0.11`, additive on `@orpc/*@^1.16.6` — retain `.route(...)` per RFC 0013):**

```ts
import { accessMeta, baseContract } from '@netscript/contracts';
import { mcpMeta } from '@netscript/contracts/mcp';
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

**Phase 2 (`0.1.0`, oRPC v2 GA — `routeMeta` + `accessMeta` + `mcpMeta` with zero contract-call changes):**

```ts
import { accessMeta, baseContract, routeMeta } from '@netscript/contracts';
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
import { createService } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { ordersContract } from '@acme/contracts/orders';
import { ordersRouter } from './routers/orders.ts';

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
      streamingTimeoutMs: 120_000,
    }),
  )
  .withHealth()
  .serve({ port: 3001 });
```

Declarative preset (`defineService` using `ServiceGuardedAuthPolicy` `{ authn, authz }`):

```ts
import { defineService } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount } from '@netscript/service/mcp';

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

Start the service non-listening (`service.start()` from RFC 0012) and bind stdio or an in-memory bridge directly to the `StartedService` handle (so lifecycle, `stop()`, bound policy, quotas, and `cleanAsyncRoot` are always active):

```ts
import { createService } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMcpMount, createServiceMcpStdioServer } from '@netscript/service/mcp';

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

Because `withMcp` serves both MCP `2026-07-28` and stateless `2025-11-25` on `/api/mcp`, Aspire discovery (`PR #2590`) connects directly with matching `allowedHosts` and bearer credentials:

```bash
netscript plugin ai mcp add orders --service orders --path /api/mcp --auth ORDERS_MCP_TOKEN
```

---

## Reference-level explanation

### §1. Browser-safe contract metadata (`@netscript/contracts/mcp`)

#### 1.1 Dependency invariant & F-5 entrypoint placement (**source-inspected** & **derived**)
- `packages/contracts/mod.ts` currently exports **76** symbols (**measured** via `deno doc --json`), exceeding Doctrine F-5's 20-symbol entrypoint cap. To add zero debt to `mod.ts`, MCP metadata lives on a dedicated subpath **`@netscript/contracts/mcp`** (`packages/contracts/mcp.ts`, registered in `packages/contracts/deno.json` alongside `./streams`, `./commands`, `./crud`, `./query`, `./transform`), exporting **7 total symbols (≤ 20)**. `packages/contracts/src/domain/procedure-meta.ts` adds only the optional property `readonly mcp?: NetScriptMcpMeta` inside the existing `NetScriptProcedureMeta` interface (`+0` exports on `contracts/mod.ts`).
- `@netscript/contracts/mcp` MUST import **zero** server/runtime packages (`@orpc/mcp`, `@orpc/server`, `@orpc/openapi`, `@modelcontextprotocol/server`, `node:*`, or `Deno.*`).
- Verified in [mcp-meta-isolated-check.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts) under `strict: true`, `isolatedDeclarations: true`, browser `lib: ["esnext", "dom"]`, and `deno info` dependency-graph verification (`BROWSER_GRAPH_CLEAN_OK`). S1 expands `packages/contracts/tests/procedure-meta-independence_test.ts` to assert graph cleanliness via `deno info` in addition to static AST/specifier checks.

#### 1.2 Locked public signatures (**derived**, zero vendor types)

```ts
/** MCP tool behavior annotations mirrored structurally from the MCP specification. */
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

/** NetScript contract-level MCP tool exposure configuration (fail-closed opt-in). */
export interface NetScriptMcpMeta {
  /** Required explicit opt-in. Omitted or `false` excludes the procedure from MCP exposure. */
  readonly enabled: boolean;
  /** Override derived MCP tool name (defaults to `openapi.operationId ?? path.join('_')`). */
  readonly name?: string;
  /** Human-readable tool title (falls back to OpenAPI `summary`). */
  readonly title?: string;
  /** Tool description shown to models/clients (falls back to OpenAPI `description ?? summary`). */
  readonly description?: string;
  /** Explicit MCP tool annotations (merged over NetScript-enriched HTTP method defaults). */
  readonly annotations?: NetScriptMcpToolAnnotations;
  /** Optional MCP icons metadata (public/non-secret `https:` or `data:image/*` URLs only). */
  readonly icons?: readonly NetScriptMcpIcon[];
  /** Optional custom MCP `_meta` entries forwarded verbatim to `tools/list` (public, JSON-serializable, non-secret only). */
  readonly _meta?: Readonly<Record<string, unknown>>;
  /** Per-tool tighten-only ceiling for serialized JSON output in UTF-8 bytes (clamped to service `maxResultBytes`). */
  readonly maxResultBytes?: number;
  /** Per-tool tighten-only ceiling for `eventIterator` yields (clamped to service `maxProgressEvents`). */
  readonly maxProgressEvents?: number;
  /** Explicit opt-in to expose a procedure marked `deprecated: true` in OpenAPI metadata. */
  readonly allowDeprecated?: boolean;
}

/** Structural carrier matching any oRPC v1 or v2 contract or procedure leaf. */
export interface NetScriptMcpProcedureCarrier {
  readonly '~orpc': {
    readonly meta?: Readonly<Record<string, unknown>>;
  };
}

/** Structural mirror of `@orpc/contract@2.x` `MetaPlugin` (zero vendor imports). */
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

#### 1.3 Identical replace semantics across `0.0.11` & `0.1.0` and `mcp.tool(...)` precedence (**measured** in Probe M1, **derived**)
- **Replace semantics (locked for both v1 & v2):** Calling `.meta(mcpMeta(next))` after an earlier `.meta(mcpMeta(prev))` **replaces `meta['mcp']` wholesale** in BOTH `0.0.11` and `0.1.0`—clearing any omitted `maxResultBytes`, `maxProgressEvents`, `allowDeprecated`, `annotations`, `icons`, or `_meta` from `prev` (matching oRPC v1's top-level shallow key replacement so zero behavior changes during the `0.0.11` → `0.1.0` upgrade!). Authors composing presets spread plain objects explicitly (`mcpMeta({ ...baseMcp, name: 'custom' })`).
- **Complete 6-field dual-write in `0.1.0`:** When `incoming.enabled === true`, `mcpMeta(incoming)` writes all six upstream `@orpc/mcp` fields (`name`, `title`, `description`, `annotations`, `icons`, `_meta`) to `meta['~mcp/tool']` (verified on `tools/list` in Probe M1). When `incoming.enabled === false`, `mcpMeta` **deletes `meta['~mcp/tool']`** so no stale descriptor persists.
- **Icon & `_meta` validation:** Build-time MCP validation rejects any `icons[].src` whose scheme is not `https:` or `data:image/` (`ServiceMcpConfigError('MCP_INVALID_ICON_URI')`) and rejects non-JSON-serializable `_meta` entries. Both `icons` and `_meta` are public tool-catalog metadata and MUST NOT carry secrets or tenant-private data.
- **Deterministic precedence with upstream `mcp.tool(...)`:**
  1. Bare `mcp.tool(...)` without `mcpMeta({ enabled: true })` is **always denied fail-closed** (`meta.mcp?.enabled !== true`, **measured** in Probe M1).
  2. Mixing `mcp.tool(...)` and `mcpMeta(...)` on the same procedure is discouraged; if both appear in either order, NetScript's registrar treats **`meta.mcp` as authoritative** over `~mcp/tool` (and `.meta(mcp.tool(...)).meta(mcpMeta(...))` replaces `~mcp/tool` cleanly, **measured** in Probe M1).

---

### §2. Policy-wrapped router binding, authorizer admission matrix, and fail-closed filter

#### 2.1 Single validated, policy-wrapped canonical router (**source-inspected** & **derived**)
- `McpRegistrar` MUST bind **exclusively** to the single canonical nested `wrappedRouter` produced by `wrapRouterWithProcedurePipeline` (`packages/service/src/middleware/procedure-pipeline.ts:97`) inside `ServiceBuilder`—**never** an unwrapped raw router and **never** a plugin service's legacy flat `rpcRouter` (`packages/plugin/src/service/presentation/create-plugin-service.ts:198-200`).
- **Critical RFC 0012 fast-path separation (`packages/service/src/middleware/procedure-auth.ts:144-155`, source-inspected):**
  - `enforceProcedureAuth` bypasses procedure authz whenever `isHttpAuthzVerifiedForService(httpEdgeKey, serviceId)` is `true` (used by REST/RPC routes already authorized by Hono's `createAuthzMiddleware` for overlay unmarked leaves, path-only non-contract services, and unindexed aliases).
  - For `/api/mcp`, Hono's `createAuthzMiddleware` MUST **never** call `runWithHttpAuthzVerified` or `runWithHttpAuthnExempt`. Instead, it uses a dedicated package-private deferral marker (`runWithHttpMcpDeferred(c, serviceId, next)`) that recognizes the registered MCP mount path without stamping `HTTP_AUTHZ_VERIFIED_SERVICES`. Consequently, every `tools/call` executes full RFC 0012 `enforceProcedureAuth` and `withProcedureRateLimit` **strictly once** (**measured** `authzEvalCount === 1` in Probe M2).

#### 2.2 Complete 6-row authorizer admission matrix (**derived**, aligned with RFC 0012 §4)

Every exposed leaf's `access` metadata is normalized through NetScript's single bound contract-policy compiler (`packages/service/src/auth/contract/contract-procedure-index.ts`) so HTTP REST/RPC and MCP never diverge:

| Service Auth Posture | HTTP Edge on `/api/mcp` | Build / Prepare Admission Rule for `mcpMeta({ enabled: true })` Leaves | Per-Tool Runtime (`enforceProcedureAuth`) |
|---|---|---|---|
| **1. Strict `createContractAuthorizer` (no fallback)** | `'service-default'` authenticates at edge; `createAuthzMiddleware` defers via `runWithHttpMcpDeferred` (never sets `httpAuthzVerified`) | Every opted-in leaf MUST be present in the bound `policiesByPath` with explicit `access` (`authentication: 'none' \| 'required'`, `audience !== 'internal'`, `authentication !== 'optional'`). Missing/unindexed leaves throw `ServiceMcpConfigError('MCP_UNDECLARED_ACCESS_POLICY')`. | 1× `enforceProcedureAuth` against bound `policiesByPath` + 1× `withProcedureRateLimit`. |
| **2. Strict `createContractAuthorizer` + `ProcedureAuthorizerPort` fallback** | Same as #1 | Indexed leaves follow contract policy; unmarked leaves admitted **only** when `fallback` implements `ProcedureAuthorizerPort` (path-only `MatchAwareAuthorizerPort` fallback rejected with `MCP_NON_PROCEDURE_FALLBACK`). `audience: 'internal'` & `authentication: 'optional'` remain hard-rejected. | 1× `enforceProcedureAuth` (contract policy or `fallback.authorizeProcedure`) + 1× `withProcedureRateLimit`. |
| **3. `createContractOverlayAuthorizer`** | Same as #1 | **Fail-closed for MCP:** every opted-in leaf MUST either declare explicit `access` metadata OR have a `ProcedureAuthorizerPort` fallback. Unmarked overlay leaves without a `ProcedureAuthorizerPort` throw `ServiceMcpConfigError('MCP_OVERLAY_UNMARKED_FORBIDDEN')` (never fast-pathed!). | 1× `enforceProcedureAuth` on declared policy or `ProcedureAuthorizerPort` (never bypassed via `httpAuthzVerified`) + 1× `withProcedureRateLimit`. |
| **4. Path-only / non-contract `withAuthz({ authorizer })`** | Rejected unless `ProcedureAuthorizerPort` | **Fail-closed at `build()` (`MCP_NON_CONTRACT_AUTHZ_UNSUPPORTED`)** unless `authorizer` implements `ProcedureAuthorizerPort` (a path-only authorizer sees only `POST /api/mcp` and cannot authorize individual tools). | 1× `authorizer.authorizeProcedure` + 1× `withProcedureRateLimit`. |
| **5. Authn-only (`withAuthn`, no `withAuthz`)** | `'service-default'` authenticates at edge; `'per-procedure'` per tool | Admitted only if every opted-in leaf declares `access.authentication` (`'none'` or `'required'`), declares **no** `authorization.scopes`/`roles` (else throws `MCP_SCOPES_WITHOUT_AUTHZ` so scopes can never silently go unenforced!), and has `audience !== 'internal'`. | 1× `enforceProcedureAuth` (principal verification) + 1× `withProcedureRateLimit`. |
| **6. Explicitly public (`auth: { public: true, reason }`)** | Anonymous HTTP (Host/Origin/body limits still active) | Every opted-in leaf MUST omit auth requirements or declare `access: { authentication: 'none' }`; any leaf requiring auth, scopes, roles, or `audience: 'internal'` throws `MCP_REQUIRES_AUTHN`. | No authn/authz; 1× `withProcedureRateLimit` still enforced if configured. |

#### 2.3 Validation timing (synchronous `build()`, lazy routers, `start()`, first admission) (**derived**)
Because `ServiceBuilder.build()` is synchronous while upstream `McpRegistrar` walks routers asynchronously (`walkProcedureContractsAsync`) and caches `this.routes` (`registrar.js:135-155`):
1. **At synchronous `ServiceBuilder.build()`:** Synchronously walks all eager router branches via `traverseContractProcedures`, validating every rule in §2.2 + §2.4 (internal audience, optional auth, policy completeness, icon URIs, tool-name collisions, route overlaps, production `allowedHosts`). Records whether any `isLazy(...)` branch is present.
2. **At `async start()` / `async serve()`:** Eagerly invokes `await mcpRuntime.prepare()` (resolving all lazy branches, running the exact same validation over resolved leaves, and freezing the validated tool catalog) **before** opening the HTTP listener or resolving `StartedService`. Startup fails loudly if any lazy leaf violates MCP policy!
3. **On direct `ServiceApp.fetch()` without `start()`/`serve()` (lazy router):** Runs `mcpRuntime.prepare()` inside a single-flight lock on first admission; if validation throws, the rejected promise is **cleared** (never caching a failed/partial route table) and the request fails closed (`500` / startup error). As defense-in-depth, `createNetScriptMcpFilter` ALWAYS returns literal `false` for any denied leaf (`registrar.js:146` excludes a leaf only on strict `=== false`), guaranteeing zero registration and zero execution for denied leaves.

#### 2.4 Fail-closed filter, tool naming, and OpenAPI annotation enrichment (**source-inspected** & **measured** in Probe M1)
- **Filter order:** (1) `getMcpMeta(contract)?.enabled !== true` → `return false`; (2) `access?.audience === 'internal'` → build/prepare throw `MCP_INTERNAL_PROCEDURE_FORBIDDEN` + filter returns `false`; (3) `access?.authentication === 'optional'` → build/prepare throw `MCP_OPTIONAL_AUTH_UNSUPPORTED` + filter returns `false`; (4) `openapiMeta?.deprecated === true` without opt-in → `return false`; (5) §2.2 admission rules → build/prepare throw + filter returns `false`.
- **Tool naming (`registrar.js:81`):** `toolPrefix + (mcpMeta.name ?? openapiMeta.operationId ?? path.join('_'))`; collisions fail fast with `TypeError` (**measured** in Probe M1).
- **IO wire shapes (measured in Probe M1):** Non-object inputs wrap under `{ input }`; void inputs accept `{}`; non-object outputs return raw JSON on `2026-07-28` and `{ result: ... }` on `2025-11-25`; `Date` and `BigInt` serialize via `OpenAPIJsonSerializer` (**measured** in Probes M1 & M2).
- **OpenAPI annotation enrichment:** Upstream `@orpc/mcp@2.0.0-beta.53` (`registrar.js:17-23`) emits only `{ readOnlyHint: true }` for `GET`/`HEAD`/`QUERY` and `{ idempotentHint: true }` for `PUT`/`DELETE` (**measured** in Probe M1). NetScript's registrar wrapper enriches derived defaults (always overridable by explicit `mcpMeta({ annotations })`):

| OpenAPI Method | Upstream `@orpc/mcp` (**source-inspected** & **measured**) | NetScript Enriched Defaults (**derived**) |
|---|---|---|
| `GET`, `HEAD`, `QUERY` | `{ readOnlyHint: true }` | `{ readOnlyHint: true, destructiveHint: false }` |
| `POST`, `PATCH` | `{}` | `{}` |
| `PUT` | `{ idempotentHint: true }` | `{ idempotentHint: true }` |
| `DELETE` | `{ idempotentHint: true }` | `{ idempotentHint: true, destructiveHint: true }` |

*(Note: how clients interpret `readOnlyHint`/`destructiveHint` for user confirmation prompts is client-dependent per the MCP specification; NetScript's responsibility is emitting accurate, explicit hints.)*

---

### §3. Public surface (F-5 & JSR), HTTP matrix, credentials, and browser access

#### 3.1 F-5 / JSR public surface reconciliation (**source-inspected** & **derived**)
Doctrine **F-5** (`docs/architecture/doctrine/09-anti-patterns-and-fitness-functions.md:245-255`) caps total exported symbols (including types) at **≤ 20 per entrypoint**. Independent `deno doc --json` baseline counts at `80c45587c` are: `packages/contracts/mod.ts` = `76`, `packages/service/mod.ts` = `134`, `packages/telemetry/attributes.ts` = `65`, `packages/telemetry/orpc.ts` = `24`. This RFC avoids adding debt to those entrypoints by placing new surfaces on **compliant subpaths (≤ 20 symbols each)** and mirroring RFC 0009's structural `StreamProxyMount` pattern:

| Entrypoint | Baseline Symbols | Planned Delta | Total After | Exported Symbols (Exact Inventory) | F-5 / JSR Status |
|---|---|---|---|---|---|
| `@netscript/contracts` (`mod.ts`) | 76 | **+0** | 76 | *(none added; only optional `mcp?: NetScriptMcpMeta` field on existing `NetScriptProcedureMeta`)* | **Zero growth** |
| `@netscript/contracts/mcp` *(new)* | 0 | **+7** | **7 ≤ 20** | Runtime (2): `mcpMeta`, `getMcpMeta`. Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`. | **F-5 PASS** |
| `@netscript/telemetry/attributes` & `/orpc` | 65 / 24 | **+0 / +0** | 65 / 24 | *(none added)* | **Zero growth** |
| `@netscript/telemetry/mcp` *(new)* | 0 | **+6** | **6 ≤ 20** | Runtime (2): `MCP_ATTRS`, `createMcpTelemetryPlugin`. Types (4): `McpAttrKey`, `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext`. | **F-5 PASS** |
| `@netscript/service` (`mod.ts`) | 134 | **+2 types, +0 runtime** | 136 | Types (2): `ServiceMcpMount`, `StartedMcpSurface` (plus `withMcp(mount: ServiceMcpMount)` on `ServiceBuilder`, `mcp?: ServiceMcpMount` on `DefineServiceOptions`, `mcp?: StartedMcpSurface` on `StartedService`). | Mirrors RFC 0009 `StreamProxyMount`; existing `Refactor` verdict (`10-codebase-verdict-and-handoff.md:56`); **+0 runtime exports** |
| `@netscript/service/mcp` *(new)* | 0 | **+17** | **17 ≤ 20** | Runtime (7): `createMcpMount`, `createServiceMcpStdioServer`, `createServiceMcpInMemoryBridge`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`. Types (10): `ServiceMcpMount`, `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpCredentialsFactory`. | **F-5 PASS** |
| `@netscript/mcp` (Layer 2) | unchanged | **+0** | unchanged | Strictly Layer 2 dev/CLI/docs/OpenAPI-introspection; NEVER imported by `@netscript/service`. | **Layering preserved** |

- **Disabled-MCP import behavior:** Because `ServiceBuilder.withMcp(mount: ServiceMcpMount)` takes a structural port (like `withStreamProxy(mount: StreamProxyMount)`), importing `@netscript/service` without `@netscript/service/mcp` loads **zero** `@orpc/mcp` or `@modelcontextprotocol/server` modules at parse or runtime!
- **Locked standalone helper signatures (`@netscript/service/mcp`):**
  - `export function createMcpMount(options?: ServiceMcpOptions): ServiceMcpMount`
  - `export function createServiceMcpStdioServer(service: StartedService, options?: ServiceMcpStdioOptions): Promise<ServiceMcpStdioHandle>` (always takes `StartedService`—resolving the earlier worklog ambiguity and guaranteeing lifecycle, bound policy, and `stop()` wiring!)
  - `export function createServiceMcpInMemoryBridge(service: StartedService, options?: ServiceMcpStdioOptions): Promise<ServiceMcpStdioHandle>`
- **Full JSR / doc-lint gate:** Every slice touching an exported subpath runs `deno doc --lint` across the package's full export map, consumer-import compilation under `isolatedDeclarations: true`, and `deno publish --dry-run`.

#### 3.2 Complete HTTP method, protocol-era, and auth-mode matrix (**source-inspected** & **measured** in Probe M3)

| Inbound HTTP Request on `mcpPath` (default `/api/mcp`) | `authMode: 'service-default'` (Guarded) | `authMode: 'per-procedure'` (Guarded) | Public (`auth: { public: true }`) |
|---|---|---|---|
| **`OPTIONS`** (CORS preflight) | Handled outermost by Hono `createServiceCorsMiddleware` (`packages/service/src/middleware/service-cors.ts:59`); short-circuits `204` or denied per exact `withCors()` allowlist (`0` authn calls, `0` tool executions; **measured** in Probe M3). | Same. | Same. |
| **`GET` or `DELETE`** | Rejected with **HTTP `405 Method Not Allowed`** (`Allow: POST, OPTIONS`; `0` tool dispatch; matches stateless `createLegacyStatelessFallback` `index.mjs:1066`; **measured** in Probe M3). | Same (`405`). | Same (`405`). |
| **`POST` legacy JSON-RPC batch array (`[...]`)** | Rejected fail-closed with **HTTP `400 Bad Request`** (`code: -32600`, `MCP_BATCH_UNSUPPORTED`) BEFORE `createMcpHandler` (aligns with `2025-11-25` single-message POST spec & prevents mixed-scope batching; **measured** in Probe M3). | Same (`400`). | Same (`400`). |
| **`POST` `subscriptions/listen`** | Rejected fail-closed with JSON-RPC **`-32601 Method not found`** (`subscriptions/listen` is out-of-scope and disabled; **measured** in Probe M3). | Same (`-32601`). | Same (`-32601`). |
| **`POST` `server/discover`, `initialize`, `notifications/initialized`, `ping`** | Requires valid HTTP-edge authn (`401` on missing/invalid/expired). `200` (or `202` for notification) after authn. | Anonymous allowed when no credential header is sent; **HTTP `401`** if an invalid/expired credential header IS sent. | Allowed (`200`/`202`). |
| **`POST` `tools/list`** | Requires valid HTTP-edge authn (`401` on missing/invalid/expired). Lists all enabled tools by default; if `filterToolsForPrincipal: true`, lists only tools the principal is authorized to call. | If anonymous: lists **only** tools declaring `access.authentication === 'none'` (protected tool schemas are hidden unless `listProtectedToolsAnonymously: true` is opted in for OAuth discovery). If authenticated: lists all enabled tools (or principal-filtered if `filterToolsForPrincipal: true`). | Lists all enabled public tools. |
| **`POST` `tools/call`** | Requires valid HTTP-edge authn (`401` on missing/invalid/expired), then 1× RFC 0012 `enforceProcedureAuth` + `withProcedureRateLimit` (returning MCP `isError: true` with `FORBIDDEN`/`RATE_LIMITED`/domain error on denial). | `authentication: 'none'` runs anonymous; `authentication: 'required'` requires authenticated principal (`UNAUTHORIZED` if anonymous, `401` at edge if invalid/expired credential was sent), then runs scopes/roles/quotas. | Runs public procedure + `withProcedureRateLimit`. |

#### 3.3 Credentials, RFC 0012 pre-authenticator sink check, Host & exact Origin/CORS policy (**measured** in Probe M3, **derived**)
- **Accepted credentials & absent/expired verification:** HTTP `/api/mcp` delegates credential parsing to the service's `AuthenticatorPort` (`Authorization: Bearer ...`, API keys, etc.). Absent credentials under `'service-default'` return HTTP `401`; malformed, invalid, or `validatePrincipalExpiry`-failed credentials return HTTP `401` under **both** `'service-default'` and `'per-procedure'` before `createMcpHandler` runs.
- **RFC 0012 pre-authenticator sink check (`procedure-auth.ts:207-220`, measured in Probe M3):**
  - Strictly **BEFORE** calling `authenticator.authenticate(...)`, NetScript checks `(authenticator.mayEmitSetCookies === true || hasIncomingCookie)` and `authenticator.mayEmitResponseHeaders === true`.
  - When `allowAuthnResponseHeaders !== true` (default `false`), the request fails closed immediately with **HTTP `503`** (`authn.set-cookies-sink-required`) with **`0` calls to `authenticate()`** (**measured** in Probe M3), ensuring single-use refresh tokens are never burned!
  - When `allowAuthnResponseHeaders === true`, `responseHeaders`/`setCookies` are validated inside a protected boundary (throwing getters → `503`, matching `service-stream-proxy.ts:167`) and committed **strictly onto the initial HTTP response headers before any SSE body bytes flush** (post-header side effects are impossible once SSE starts).
- **Fail-closed production `Host` validation:**
  - If `allowedHosts` is omitted AND `disableHostValidation !== true`: defaults to `localhostAllowedHostnames()` **only** when the listener is loopback (`127.0.0.1`, `localhost`, `::1`) AND environment is non-production (`NETSCRIPT_ENV !== 'production'` and `DENO_ENV !== 'production'`).
  - In production or on non-loopback bindings (`0.0.0.0`, external hostname), omitting `allowedHosts` without `disableHostValidation: true` **throws `ServiceMcpConfigError('MCP_ALLOWED_HOSTS_REQUIRED')` at `build()`/`serve()` time**.
- **Exact browser `Origin` & Hono CORS coordination (closing SDK hostname-only gap, measured in Probe M3):**
  - SDK 2.3.1's `originValidationResponse` matches hostnames only (ignoring scheme/port) and allows empty `Origin` headers. NetScript does **not** rely on it for browser requests.
  - Instead: (1) Hono `createServiceCorsMiddleware` runs outermost and handles `OPTIONS` preflight + CORS response headers with exact `scheme://host[:port]` matching and wildcard-with-credentials prohibition (`service-cors.ts:44-69`); (2) on `POST` to `mcpPath`, if an `Origin` header is **present**, NetScript validates the **exact** serialized origin (`scheme://host[:port]`) against `allowedOrigins` (defaulting to the service's `withCors()` exact allowlist / `NETSCRIPT_CORS_ORIGINS`, rejecting empty/whitespace/`null`/malformed/port-mismatched origins with **HTTP `403`**—**measured** in Probe M3: `http://localhost:9999` → `403`, `null` → `403`); (3) if `Origin` is **absent** (non-browser MCP clients: CLI, server-to-server, Aspire `plugins/ai`), the request proceeds to Host validation and authn.
- **Route mounting & overlap checks:** Default `path: '/api/mcp'` sits inside `DEFAULT_PROTECTED_PREFIXES = ['/api']`; custom paths outside `/api` (e.g., `'/mcp'`) are explicitly registered into the authn guard list under `'service-default'` AND into `ContractPolicyBindingOptions` (`mcpMountPath`). Build-time overlap checks reject collisions with `/health*`, `/api/openapi.json`, `/api/docs`, service-info, RPC prefixes/aliases, `deferredRoutes`, `streamMounts`, and `retiredPaths` (`ServiceMcpConfigError('MCP_ROUTE_OVERLAP')`).

---

### §4. Single-authn SSE handoff, unified shutdown ownership, and deadlines

#### 4.1 Exchange-scoped `RequestPrincipalScope` + `AuthInfo` identity bridge (**measured** in Probe M3)
- **SSE premature-end fix:** `McpRequestState` (parallel to RFC 0009's `streamState`) takes ownership of `principalScope` from `createAuthnMiddleware`. `createAuthnMiddleware`'s `finally` ends `principalScope` only if the MCP wrapper did not assume streaming ownership. For `text/event-stream` responses, the MCP wrapper monitors `rawResponse.body` via a wrapped `ReadableStream` that calls `settleExchange()` on stream `done`, error, `cancel`, `request.signal` abort, or `closeSignal` abort; for non-SSE responses, `settleExchange()` runs synchronously before returning.
- **Legacy `request.clone()` fix:** NetScript threads a fresh opaque per-exchange `AuthInfo` object through `handler.fetch(req, { authInfo })` and resolves the verified `Principal` from a module-private `WeakMap<AuthInfo, VerifiedExchangeState>`—identical across **both** `2026-07-28` and `2025-11-25` (**measured** `fallbackAuthCalls === 0` and `scopeEndCount === 1` over live `Deno.serve` + Hono in Probe M3).
- **Single-settlement idempotency:** `settleExchange()` is guarded by a `settled` boolean so `principalScope.end()`, `reader.cancel()`, `activeExchanges.delete()`, and `lifecycle.leaveCall()` each execute **strictly once** (**measured** `scopeEndCount === 1` in Probe M3 under BOTH default Deno abort mode and `--unstable-no-legacy-abort`).

#### 4.2 Unified NetScript shutdown & deadline ownership across all 4 transports (**source-inspected** & **measured** in Probe M4)
Because SDK 2.3.1's `handler.close()` (`index.mjs:1500-1506`) tracks only modern `inflight` instances and misses legacy `2025-11-25` transports and async-factory stragglers, NetScript owns the exchange lifecycle directly across **modern HTTP `2026-07-28`, legacy HTTP `2025-11-25`, stdio, and in-process** under **both `start()` and `serve()`** (integrating with `packages/service/src/runtime/started-service.ts:201-290`):

1. **Admission fence:** Rejects any new MCP exchange once `lifecycle.state !== 'running'` (HTTP `503` via `serviceStoppingResponse` or JSON-RPC `-32000 Server shutting down`).
2. **Async-factory fence + unified `activeExchanges` set:** Every per-request/per-session `McpServer` (modern, legacy, stdio, in-process) checks `closing` *after* `await registrar.register(server)` resolves; if shutting down, it immediately closes the server and aborts (closing the async-factory race!). Otherwise it adds the exchange to NetScript's `activeExchanges` set and removes it in `settleExchange()`.
3. **SSE `tracker.enterCall()` ownership:** Because `guardedApp.fetch` (`started-service.ts:206-211`) releases its HTTP call slot when `innerApp.fetch` returns the SSE `Response`, the MCP SSE wrapper acquires its own `tracker.enterCall()` *before* returning the streaming `Response` and releases it in `settleExchange()`. Thus `StartedService.stop()`'s drain phase (`started-service.ts:235-245`) waits for in-flight SSE MCP calls up to `drainTimeoutMs`!
4. **3-phase shutdown (identical in `start()` and `serve()`):**
   - **Phase 1 (`state = 'draining'`, `shutdownController.abort()`):** Admission fenced; `shutdownSignal` aborts into every procedure's `effectiveSignal = combineAbortSignals(signal, lifecycle.shutdownSignal)` (`procedure-pipeline.ts:286`); waits up to `drainTimeoutMs` for `inFlight === 0`.
   - **Phase 2 (`state = 'closing'`, `closeController.abort()`):** Calls `mcpHandler.close()`, closes every remaining server in `activeExchanges` (covering legacy `2025-11-25`, stdio, and in-process—**measured** in Probe M4), cancels SSE readers, and revokes remaining `RequestPrincipalScope`s.
   - **Phase 3 (`onShutdown` hooks + DB disposal under `cleanupTimeoutMs`):** Runs identically to RFC 0012.

#### 4.3 Locked interceptor/plugin execution order & non-cooperative unary deadlines (**measured** in Probe M4, **derived**)
```text
1. routingInterceptors:
   (a) McpTelemetryRoutingPlugin (order: 1000) — validates _meta.traceparent vs httpOtelContext fallback,
       strips untrusted baggage, runs downstream inside lifecycle.cleanAsyncRoot.runDetached()
   (b) @orpc/opentelemetry TracingHandlerPlugin — starts `orpc.<path>` span under resolved parent
2. interceptors:
   (a) TimeoutHandlerPlugin({ timeout: timeoutMs, streamingTimeout: streamingTimeoutMs })
3. clientInterceptors (outer -> inner):
   (a) McpTelemetryClientPlugin — stamps mcp.*/gen_ai.*/keys-only attributes & wraps iterators per-pull
   (b) SignalSyncHandlerPlugin — binds AbortSignal <-> AsyncIteratorObject / ReadableStream
   (c) NetScriptUnaryTimeoutRacePlugin — races unary procedure completion against `signal` so even
       non-cooperative unary handlers fail with ORPCError('TIMEOUT') at timeoutMs (measured in Probe M4)
   (d) NetScriptMcpOutputGuardPlugin — enforces §5 output/binary/progress/empty-stream/error bounds
4. Procedure middleware (RFC 0012 wrapRouterWithProcedurePipeline, inputSchemasLengthAtUse: 0, ONCE):
   enforceProcedureAuth -> withProcedureRateLimit -> Zod validateInput -> Handler -> Zod validateOutput
```
- **Transport teardown vs cooperative handler cleanup (measured in Probe M4):** NetScript guarantees bounded MCP transport teardown at `timeoutMs` (default `30_000 ms`, **measured** unary `~80 ms` with `timeout: 80`) and `streamingTimeoutMs` (default `120_000 ms`, **measured** `~84 ms`). Immediate backend resource cleanup (`finally` running before inner I/O finishes) requires cooperative `signal` wiring inside handlers, which is documented as a mandatory handler contract for MCP-enabled tools.
- **Deno `2.9.8` abort semantics (`#1701`, measured in Probe M3 & M4):** Live `Deno.serve` HTTP SSE client disconnect propagated to the oRPC procedure's `signal` in **`0.6 ms`** under `--unstable-no-legacy-abort` (zero warnings) and **`0.4 ms`** under default Deno `2.9.8` abort flags (where Deno emits its legacy warning on normal response completion, without harming delayed SSE delivery because `request.signal` stays un-aborted while the SSE stream remains open—**measured** in Probe M3 across BOTH Deno abort modes). S4 keeps `#1701`'s conformance bar by testing delayed SSE delivery and mid-stream disconnect under both Deno abort modes.

---

### §5. Bounded MCP output, binary, progress, and error representations

#### 5.1 Reconciled byte & event ceilings (**measured** in Probes M2 & M4, **derived**)
Upstream `McpRegistrar` serializes via `OpenAPIJsonSerializer`, duplicates JSON into `content[0].text` + `structuredContent`, embeds nested `Blob`s on both success and error responses, reads top-level `ReadableStream`s unboundedly via `new Response(stream).blob()`, and projects non-object outputs into `{ result: ... }` on `2025-11-25`. NetScript bounds every representation explicitly inside `NetScriptMcpOutputGuardPlugin` (using the same `OpenAPIJsonSerializer` instance passed to `McpRegistrar`):

| Budget Constant (`MCP_DEFAULTS`) | Default | Scope & Exact Measurement Point | Failure Behavior |
|---|---|---|---|
| `maxResultBytes` | **`65_536`** (64 KiB) | UTF-8 byte length of the `OpenAPIJsonSerializer`-encoded JSON of any final unary/terminal result (plus `+12` byte reserve for non-object `2025-11-25` `{"result":...}` projection) and any defined `ORPCError.toJSON()`. Because MCP mirrors JSON into `content[0].text` + `structuredContent`, total JSON wire size stays `≤ 2 × maxResultBytes + framing`. | Final result: `ORPCError('TOOL_RESULT_TOO_LARGE', { data: { bytes, maxBytes } })`. Defined error `data`: truncated cleanly to `{ truncated: true, originalBytes }` while keeping `{ defined: true, code, message }` (**measured** in Probe M2). |
| `maxProgressEventBytes` | **`16_384`** (16 KiB) | UTF-8 byte length of each `OpenAPIJsonSerializer`-encoded `eventIterator` yield (clamped `≤ maxResultBytes`). | Fails immediately on oversized early or final yield (`TOOL_PROGRESS_EVENT_TOO_LARGE`, **measured** in Probe M4). |
| `maxExchangeProgressBytes` | **`262_144`** (256 KiB) | Cumulative UTF-8 bytes across all `eventIterator` yields in one `tools/call`. | Terminates stream & calls `source.return?.()` (`TOOL_PROGRESS_BYTES_EXCEEDED`). |
| `maxProgressEvents` | **`256`** | Total yields from an `eventIterator`—**counted unconditionally even when `_meta.progressToken` is absent** (preventing silent infinite-loop bypasses; **measured** in Probe M4). | Terminates stream & calls `source.return?.()` (`TOOL_PROGRESS_LIMIT_EXCEEDED`). |
| `allowBinaryResults` | **`false`** | Separate binary/stream policy (disjoint from JSON `maxResultBytes`). | Rejects top-level `Blob`/`ReadableStream` and nested `Blob`s (including inside error `data`) **before reading bytes** (`TOOL_BINARY_RESULT_DISABLED`, **measured** `streamPulledWhenDisabled === 0` in Probe M2). |
| `maxBinaryBytes` | **`262_144`** (256 KiB raw; `≈ 350 KiB` base64) | Applies **only** when `allowBinaryResults: true`; bounds **aggregate raw bytes** across top-level + all nested `Blob`/`ReadableStream`s in one tool call (separate from JSON `maxResultBytes`). | Top-level `ReadableStream` is read incrementally in bounded chunks and cancelled immediately once cumulative bytes `> maxBinaryBytes` (`TOOL_BINARY_RESULT_TOO_LARGE`, **measured** stopping at 2 chunks / 48 B > 32 B in Probe M2). |
| `maxTraversalDepth` | **`32`** | Depth + `WeakSet` cycle guard during pre-serialization binary/cycle inspection. | Cyclic or unsupported non-serializable values sanitized to `INTERNAL_SERVER_ERROR` (`Internal Server Error`) with zero stack/internal leakage (**measured** in Probe M2). |

#### 5.2 Finite-progress contract & intended audience (**measured** in Probes M2 & M4, **derived**)
- **Infinite pub-sub exclusion:** Procedures returning unbounded `eventIterator` subscriptions (`plugins/workers`, `plugins/sagas`, `plugins/triggers`) MUST NOT declare `mcpMeta({ enabled: true })`; `maxProgressEvents` + `streamingTimeoutMs` enforce fail-closed defense-in-depth.
- **Empty iterator guard:** Schema-typed `eventIterator` procedures completing with 0 yields fail cleanly with `ORPCError('TOOL_EMPTY_STREAM_RESULT')` instead of hitting `McpServer.validateToolOutput`'s opaque missing-`structuredContent` error (**measured** in Probe M4).
- **`Date` & `BigInt` safety:** Because `OpenAPIJsonSerializer` runs before UTF-8 byte counting, `Date` and `BigInt` serialize cleanly (`"99500"`, ISO-8601) without crashing `JSON.stringify` (**measured** in Probe M2).
- **Intended audience for progress yields and defined `ORPCError.data`:** Both `notifications/progress` messages and defined error `data` are **model- and client-visible** (identical visibility to tool `structuredContent`). Handlers MUST treat progress payloads and defined error `data` as untrusted-client outputs—never including credentials, database connection strings, internal hostnames, or raw stack traces. Uncaught exceptions remain masked to `Internal Server Error` (**measured** in Probe M2).

---

### §6. Distributed tracing & OTel GenAI/MCP semantic conventions (`@netscript/telemetry/mcp`, `#248`)

#### 6.1 Pre-span trace-parent resolution & per-pull ALS detachment (**measured** in Probe M5, **derived**)
Because `StandardHandler` runs `TracingHandlerPlugin` in `routingInterceptors` *before* `clientInterceptors` (`handler.js:15,27-53`):
1. The HTTP MCP wrapper captures `httpOtelContext = otelContext.active()` (from `@hono/otel`) and attaches it to the per-exchange `VerifiedExchangeState` (keyed by `AuthInfo`).
2. `McpTelemetryRoutingPlugin` runs in `routingInterceptors` **ahead of `TracingHandlerPlugin`** (`order: 1000`):
   - Validates `request.headers['traceparent']` (copied by `McpRegistrar` from `ctx.mcpReq._meta`) against strict W3C format (`/^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/` with non-zero traceId and spanId).
   - **Valid `_meta.traceparent`:** Takes precedence over any conflicting HTTP `traceparent` (extracting into `ROOT_CONTEXT`; **measured** Case A in Probe M5).
   - **Absent or malformed `_meta.traceparent`:** Deletes malformed `traceparent`/`tracestate` headers and rebinds `httpOtelContext` so `TracingHandlerPlugin` parents cleanly under the active HTTP span (**measured** Cases B & C in Probe M5).
   - **Untrusted `baggage` scrubbing:** Strips inbound `_meta.baggage` by default (only keys listed in `allowedBaggageKeys?: readonly string[]` pass through), preventing untrusted MCP clients from injecting internal baggage keys.
   - **RFC 0012 ALS isolation:** Executes downstream inside `lifecycle.cleanAsyncRoot.runDetached(() => otelContext.with(resolvedParentCtx, () => next()))`, and `McpTelemetryClientPlugin` wraps `AsyncIteratorObject` outputs per-pull (`wrapDetachedAsyncIterator`) so poisoned caller ALS never leaks on pull 1 or subsequent pulls while `traceId` stays intact (**measured** Case D in Probe M5).

#### 6.2 Span ownership alongside `#248` & redaction defaults (**derived**, measured in Probe M5)
- **Span ownership:** `@netscript/telemetry/ai` (`#248`, `createOtelAiTelemetry`) owns **outbound client/agent** LLM & tool-call spans (`SpanKind.CLIENT`). `@netscript/telemetry/mcp` (`createMcpTelemetryPlugin`) owns **inbound service-side** MCP execution spans (`SpanKind.SERVER`, parented by the agent's `_meta.traceparent` or HTTP `traceparent`).
- **Attributes (`MCP_ATTRS` on `@netscript/telemetry/mcp`, 6 total symbols ≤ 20):** `mcp.method.name`, `mcp.protocol.version`, `mcp.session.id`, `netscript.rpc.transport` (`'mcp'`), paired with `GEN_AI_ATTRS` (`gen_ai.operation.name: 'execute_tool'`, `gen_ai.tool.name`, `rpc.method`), `netscript.mcp.arg_keys` (sorted top-level key names only), and `netscript.mcp.result_bytes`. Raw argument values and raw outputs are **never** recorded by default (**measured** in Probe M5: `TOP_SECRET_VALUE` absent from all recorded spans).

#### 6.3 `@opentelemetry/api` peer-graph alignment (**measured**)
- **Pinned negative control (measured):** Running `deno eval --no-lock --no-config` importing `npm:@opentelemetry/api@1.9.1` alongside `npm:@orpc/opentelemetry@2.0.0-beta.53` emits Deno's peer warning (`@opentelemetry/instrumentation@0.301.2` requires `peer @opentelemetry/api@>=1.10.0 <1.11.0`) and throws `SyntaxError: The requested module '@opentelemetry/api' does not provide an export named 'logs'` at `@opentelemetry/instrumentation/0.301.2/dist/autoLoader.mjs:2:10`.
- **Alignment rule:** Before importing `@orpc/opentelemetry@2.0.0` in Phase 2 (`0.1.0`), root `deno.json` catalog `"@opentelemetry/api"` MUST be aligned to `^1.10.0` (satisfying `>=1.10.0 <1.11.0`) alongside `@opentelemetry/instrumentation` workspace pins (verified passing in Probe M5).

---

### §7. Coexistence with `#1126` / `#1137` / `#1139` and `@netscript/ai` / `plugins/ai`

`@orpc/mcp` (`#2712`) and OpenAPI→MCP introspection (`#1126`) solve distinct problems and **coexist cleanly**:

| Dimension | Dev-Time OpenAPI→MCP (`@netscript/mcp`, `#1126` / `#1139`) | Runtime Native MCP (`@netscript/service/mcp`, `#2712`) |
|---|---|---|
| **Primary audience** | Coding agents & developer IDEs inspecting any running app during development | Runtime AI agents, workflows, and external MCP clients calling service capabilities |
| **Source of truth** | Out-of-band HTTP fetch of `/api/openapi.json` | In-process oRPC v2 contract & policy-wrapped router (`McpRegistrar`) |
| **Works on v1 / unmodified / external HTTP APIs** | Yes | No (requires oRPC v2 + explicit `mcpMeta({ enabled: true })` + `withMcp(createMcpMount(...))`) |
| **Authn / Authz / Quotas** | External HTTP headers + F2-gated `EndpointPolicy` (`#1139`) | Native RFC 0012 procedure pipeline (single-authn, contract scopes/roles, `withProcedureRateLimit`, internal-audience hard block) |
| **Progress & cancellation** | Request/response HTTP only | Native `AsyncIteratorObject` → `notifications/progress` + `AbortSignal` / `SignalSync` / `Timeout` |
| **Package layer** | Layer 2 (`@netscript/mcp`, dev/CLI/docs) | Layer 4 (`@netscript/service/mcp`, production runtime) |

- **`#1137` (OpenAPI `summary`/`tags` enrichment):** **Optional non-blocking `0.0.11` enhancement** (not a hard blocker for any `#2712` slice). When `#1137` lands, services omitting explicit `mcpMeta.title`/`description` automatically inherit richer OpenAPI descriptions.
- **`#1139` (`invoke_service_operation`):** Remains F2-gated strictly for dev-time HTTP exploration in `@netscript/mcp`; runtime AI agents use `/api/mcp` via `#2712`.
- **`plugins/ai` (`#2581` / PR `#2590`) & `@netscript/ai/mcp` (`#950`, `#1702`):** `netscript plugin ai mcp add <id> --service <svc> --path /api/mcp --auth <ENV>` connects out-of-the-box via `legacy: 'stateless'` (`2025-11-25`) today and upgrades transparently to `2026-07-28` once `#1702` migrates `@netscript/ai/mcp`.

---

### §8. Empirical verification summary (**measured**)

All claims about `@orpc/contract@1.16.6`, `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, `@modelcontextprotocol/server@2.3.1`, and Hono `4.13.22` were verified on Deno `2.9.8` with zero workspace/lockfile edits:

```bash
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
deno check --no-lock --config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
```

| Probe | Verified Guarantees | Measured Outcome |
|---|---|---|
| **Isolated check** | Browser `lib: ["esnext", "dom"]`, `strict: true`, `isolatedDeclarations: true`, v1 + v2 consumer composition, zero server/MCP modules in `deno info` graph | **PASS** (`BROWSER_GRAPH_CLEAN_OK`) |
| **M1** | v1/v2 `mcpMeta` replace parity, full `icons`/`_meta` dual-write, mixed `mcp.tool` precedence, upstream default-allow (`12/12`) vs fail-closed filter (`7/12`), OpenAPI annotation delta, primitive/void/array IO across `2025-11-25` & `2026-07-28`, collision `TypeError` | **PASS** (`46–54 ms`) |
| **M2** | Auth-before-validation, cross-service brand rejection, scope `FORBIDDEN`, strictly 1× authz eval, quota `RATE_LIMITED`, `BigInt`+`Date` via `OpenAPIJsonSerializer`, oversized error `data` truncation, cyclic/error sanitization, `allowBinaryResults: false` (`0` stream pulls), `allowBinaryResults: true` incremental `maxBinaryBytes` abort (stops at 2 chunks / 48 B > 32 B) | **PASS** (`20–21 ms`) |
| **M3** | Real Hono + CORS `OPTIONS` preflight (`204`, `0` authn/dispatch), `GET`/`DELETE` `405`, exact port-aware `Origin` (`http://localhost:9999` & `null` → `403`), pre-authn cookie-sink `503` (`0` `authenticate()` calls), batch `400`, `subscriptions/listen` `-32601`, live `Deno.serve` delayed SSE single-authn (`fallbackAuthCalls === 0`, `scopeEndCount === 1`), legacy `request.clone()` + `AuthInfo` bridge, `server/discover` | **PASS** in BOTH Deno abort modes (`96–99 ms`) |
| **M4** | `TOOL_EMPTY_STREAM_RESULT`, oversized early progress rejection, infinite iterator bounded WITHOUT `progressToken` (`finally` ran), non-cooperative unary `TIMEOUT` race (`~80 ms`), live `Deno.serve` SSE cancel latency **`0.4–0.6 ms`**, unified NetScript shutdown closing BOTH modern `2026-07-28` & legacy `2025-11-25` + async-factory fence | **PASS** in BOTH Deno abort modes (`91–94 ms`) |
| **M5** | Pre-span `routingInterceptors` `_meta.traceparent` precedence over conflicting HTTP traceparent, HTTP fallback when absent/malformed, untrusted `baggage` scrub, per-pull ALS detachment on `AsyncIteratorObject`, keys-only `netscript.mcp.arg_keys` (`TOP_SECRET_VALUE` absent) + pinned `1.9.1` peer-crash negative control (`export 'logs'` `SyntaxError`) | **PASS** (`13–14 ms`) |

---

### §9. Downstream consumers & compatibility impact

- **Public API:** `0.0.11` adds strictly additive, zero-breaking subpaths (`@netscript/contracts/mcp`, `@netscript/telemetry/mcp` attributes). `0.1.0` adds `ServiceBuilder.withMcp(mount)` / `DefineServiceOptions.mcp` / `StartedService.mcp` and `@netscript/service/mcp` riding the already-planned oRPC v2 GA (`#2672`) + Prisma 8 (`#313`) cut-over.
- **Generated code & scaffolding:** No existing scaffolded service enables MCP automatically; services stay fail-closed until explicitly opted in. Services that do not import `@netscript/service/mcp` incur zero `@orpc/mcp` or `@modelcontextprotocol/server` module-load overhead.
- **Security posture:** Fail-closed by default across all five boundaries: tool opt-in (`enabled: true` required, `audience: 'internal'` forbidden), HTTP auth (`authMode: 'service-default'`, pre-authn cookie-sink rejection, exact Origin/CORS, fail-closed prod Host allowlist), procedure authz (6-row matrix, distinct mount deferral), resource bounds (64 KiB JSON, binary disabled by default, 256 progress events, unary + streaming timeouts), and telemetry privacy (keys-only recording, untrusted baggage scrubbed).
- **Release gate:** Downstream applications migrate once at `0.1.0`, which does **not** ship until **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + DB overhaul (`#313`) land.

---

### §10. Executable, file-bounded slice decomposition & acceptance gates

Every implementation slice is bounded strictly below the 30-file commit cap (max `≤ 12` files/slice), declares its exact files, archetype gates, and required negative controls:

| Slice | Milestone | Blocking Deps | Exact Files (File Count) | Archetype & Overlay Gates + Mandatory Negative Controls |
|---|---|---|---|---|
| **S0 (this PR)** | `0.0.11` | None (refs `#2671`, `#2672`, `#1698`) | `rfcs/0000-orpc-v2-auto-mcp.md`, `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/**` (**9 files**) | `SCOPE-docs.md`: `docs:links`, probe lint/check/test (both Deno abort modes), `isolatedDeclarations` browser graph check, independent DESIGN-EVAL PASS, zero workspace edits. |
| **S1** | `0.0.11` | S0 accepted | `packages/contracts/{deno.json,mcp.ts,src/domain/procedure-meta.ts,src/mcp/mcp-meta.ts,tests/mcp-meta_test.ts,tests/procedure-meta-independence_test.ts}`, `packages/telemetry/{deno.json,mcp.ts,src/attributes/mcp.ts,tests/mcp-attributes_test.ts}` (**10 files**) | Layer 1 + Layer 2: F-5 (`≤ 20` on both new subpaths, `+0` on existing), `isolatedDeclarations` consumer test, `deno info` browser graph check, `deno doc --lint` (full export map), `publish:dry-run`. Negatives: repeated `mcpMeta` replace clears prior limits, server-import detection fails test. |
| **S2** | `chore/orpc-v2-shadow` | S1, RFC 0013 Phase 1, `#1699`, `#1701` | `.github/workflows/orpc-v2-shadow.yml` (or shadow job config), `tests/shadow/orpc-v2-mcp-compat_test.ts` (**2–4 files**) | Weekly shadow CI executing against the **shadow branch's live `@orpc/*` beta/RC + `@modelcontextprotocol/server@2.x` + `@opentelemetry/api@^1.10.0`** (NOT hardcoded `beta.53`!). Verifies M1–M5 invariants against every upstream beta/RC bump. |
| **S3** | `0.1.0` | S2, `#2672` (oRPC v2 GA), `#313` (Prisma 8), `#2714` | `packages/contracts/src/mcp/mcp-meta.ts`, `packages/contracts/tests/mcp-meta_test.ts`, `packages/service/{deno.json,src/mcp/mod.ts,src/mcp/filter.ts,src/mcp/registrar.ts,src/mcp/output-guard.ts,src/mcp/annotations.ts,src/mcp/errors.ts,tests/mcp-registrar_test.ts,tests/mcp-output-guard_test.ts}` (**11 files**) | Layer 1 + Layer 4: F-5 (`@netscript/service/mcp` ≤ 20), `deno doc --lint`, `publish:dry-run`. Negatives: unmarked/disabled/bare `mcp.tool`/`internal`/`optional`/deprecated denied (`0` registered, `0` executed); collision `TypeError`; invalid icon URI; oversized JSON/error/early-progress/final-progress/cyclic/disabled-binary (`0` pulls)/oversized-stream; empty iterator; infinite iterator without `progressToken`. |
| **S4a** | `0.1.0` | S3, RFC 0012 Stage 2 (`#2671`) | `packages/service/src/runtime/http-auth-edge-state.ts`, `packages/service/src/auth/auth-middleware.ts`, `packages/service/src/auth/contract/{contract-policy.ts,contract-authorizer.ts,contract-overlay-authorizer.ts}`, `packages/service/src/mcp/policy-admission.ts`, `packages/service/tests/mcp-policy-admission_test.ts` (**7 files**) | Layer 4: full 6-row authorizer admission matrix + `runWithHttpMcpDeferred` (proving `httpAuthzVerified` is ALWAYS `false` for MCP!), strict/overlay/path-only/authn-only/public, lazy router validation on `start()` & first admission, strictly 1× authz + 1× quota per call. |
| **S4b** | `0.1.0` | S4a, `#1699` | `packages/service/src/mcp/{http-handler.ts,http-guards.ts,exchange-auth.ts}`, `packages/service/src/builder/{service-mcp.ts,service-builder.ts,service-builder-impl.ts}`, `packages/service/{mod.ts,src/types.ts}`, `packages/service/tests/mcp-http-guards_test.ts` (**9 files**) | Layer 4: real Hono + CORS preflight (`204`, `0` authn/dispatch), `GET`/`DELETE` `405`, batch `400`, `subscriptions/listen` `-32601`, exact `Origin` (`403` on wrong port/`null`), prod fail-closed `Host` (`MCP_ALLOWED_HOSTS_REQUIRED`), pre-authn cookie-sink `503` (`0` `authenticate()` calls), `AuthInfo` `2026-07-28`+`2025-11-25` parity, route-overlap rejection, disabled-MCP `deno info` graph check (`0` `@orpc/mcp` modules). |
| **S4c** | `0.1.0` | S4b, `#1701` | `packages/service/src/mcp/{lifecycle.ts,stdio-server.ts,in-memory-bridge.ts}`, `packages/service/src/runtime/started-service.ts`, `packages/service/src/presets/define-service.ts`, `packages/plugin/src/service/presentation/create-plugin-service.ts`, `packages/service/tests/mcp-lifecycle_test.ts`, `packages/plugin/tests/plugin-service-mcp_test.ts` (**8 files**) | Layer 4: delayed SSE + mid-stream disconnect over real `Deno.serve` + Hono in BOTH default & `--unstable-no-legacy-abort` modes (`#1701` bar), strictly 1× `scopeEndCount`, unified `stop()` closing modern + legacy `2025-11-25` + async-factory stragglers + stdio + in-process under both `start()` and `serve()`, non-coop unary `TIMEOUT` race, dual-router plugin binding canonical nested `router` only, `arch:check`. |
| **S5** | `0.1.0` | S4c, `#248` | `deno.json` (`@opentelemetry/api@^1.10.0`), `packages/telemetry/{mcp.ts,src/mcp/mcp-telemetry-plugin.ts,tests/mcp-telemetry-plugin_test.ts}`, `packages/service/src/mcp/registrar.ts`, `packages/service/tests/mcp-telemetry_test.ts` (**6 files**) | Layer 2 + Layer 4: `@opentelemetry/api@^1.10.0` peer alignment, pre-span `routingInterceptors` `_meta.traceparent` precedence vs HTTP fallback vs malformed scrub, untrusted `baggage` stripped, per-pull ALS isolation on `AsyncIteratorObject`, keys-only redaction, `#248` client/server span correlation, `deno doc --lint`, `publish:dry-run`. |
| **S6** | `0.1.0` | S4c, S5, `#2581` (landed PR `#2590`) *(optional non-blocking enrichment: `#1137`)* | `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`, `packages/cli/src/kernel/templates/...` (docs/guidance), `docs/site/.../mcp.md` (**4–8 files**) | End-to-end live interop test: `plugins/ai` (`plugin ai mcp add --service --path /api/mcp --auth`) + `@netscript/ai/mcp` calling a real `ServiceBuilder.withMcp(createMcpMount(...))` service with authn/authz + `deno task e2e:cli` + `docs:links`. |

---

## Drawbacks

1. **Pre-GA upstream churn:** `@orpc/mcp` is currently `2.0.0-beta.53`. Isolating all `@orpc/mcp` imports inside `packages/service/src/mcp/` behind structural `ServiceMcpMount` and tracking live betas in Slice S2 absorbs churn, at the cost of maintaining the shadow check.
2. **Additional dependency in `@netscript/service` at `0.1.0`:** Adds `@orpc/mcp` and `@modelcontextprotocol/server@2.x` to `packages/service/src/mcp/` (strictly isolated behind `@netscript/service/mcp` so services not importing `./mcp` never load them at runtime).
3. **Auth & lifecycle coordination seams:** Transferring `RequestPrincipalScope` ownership, adding `runWithHttpMcpDeferred`, and extending `StartedService` `enterCall`/`activeExchanges` add subtle concurrency seams that require dedicated adversarial tests (Slices S4a–S4c).
4. **Coordinated `@opentelemetry/api@^1.10.0` bump:** Required by `@orpc/opentelemetry@2.0.0` at `0.1.0`.

---

## Rationale and alternatives

1. **Rely solely on OpenAPI→MCP (`#1126` / `#1139`) for runtime agents:** *Rejected.* Adds an extra HTTP hop, cannot share in-process contract authz/quotas cleanly, lacks native `AsyncIteratorObject` progress & `AbortSignal` cancellation, and requires exposing OpenAPI on internal services.
2. **Place `createMcpMount` inside Layer 2 `@netscript/mcp`:** *Rejected.* `@netscript/mcp` depends on `@netscript/fresh-ui/registry`, `@netscript/aspire`, `@netscript/plugin/health`, and `@netscript/telemetry/query` for dev/CLI tooling; importing it into production services violates layering.
3. **Pass raw `ServiceMcpOptions` directly to `ServiceBuilder.withMcp(options)` instead of `createMcpMount(options)` from `@netscript/service/mcp`:** *Rejected.* Directly wiring `@orpc/mcp` inside `service-builder-impl.ts` would force every `@netscript/service` consumer to parse `@orpc/mcp` + `@modelcontextprotocol/server` even when MCP is unused and would add options types to already-large `packages/service/mod.ts`. Mirroring RFC 0009's `withStreamProxy(mount)` keeps `mod.ts` clean (`+2` structural types, `+0` runtime exports), keeps `@netscript/service/mcp` ≤ 20 symbols, and guarantees zero module-load overhead when disabled.
4. **Use upstream `mcp.tool(...)` directly in `@netscript/contracts` or default-allow filtering:** *Rejected.* Breaks browser-safe contracts and causes silent accidental exposure of internal/admin procedures.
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
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`, PR `#2674`):** Browser-safe `defineMeta` helpers, `chore/orpc-v2-shadow`, and `0.0.11` → `0.1.0` staged rollout.
- **Epic `#1698` (`#1699`, `#1701`, `#1702`) & `@modelcontextprotocol/server@2.3.1`:** Dual-era `createMcpHandler`, `hostHeaderValidationResponse`, and Deno HTTP abort conformance.
- **`@netscript/mcp` (`packages/mcp/src/application/runner/mcp-server.ts`):** Token/byte-bounded MCP tool results (`DEFAULT_TRUNCATION_POLICY`).

---

## Unresolved questions

Tracked as safe-to-defer follow-ups (non-blocking for RFC acceptance or Slices S1–S6):

1. **OAuth 2.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource`, RFC 9728) & `WWW-Authenticate` `insufficient_scope` challenges:** `@modelcontextprotocol/server@2.3.1` already ships `buildOAuthProtectedResourceMetadata` and `createScopeChallengeResponse`, and our `authMode: 'per-procedure'` + `AuthInfo` seam preserves full compatibility; full OAuth 2.1 Resource Server wiring belongs in a dedicated follow-up integrated with `plugins/auth`.
2. **Exact upstream `@orpc/mcp@2.0.0` GA API surface:** Verified on `2.0.0-beta.53`; beta-to-GA shifts are tracked continuously by Slice S2 on `chore/orpc-v2-shadow` before `0.1.0`.
3. **Final RFC number:** Assigned by a maintainer upon acceptance (kept as `0000` in Draft per [rfcs/README.md](./README.md)).

---

## Future possibilities

- **MCP `resources` and `prompts` exposure** via `@netscript/contracts/mcp`.
- **OAuth 2.1 MCP Resource Server integration (`plugins/auth`)** exposing RFC 9728 metadata and step-up scope challenges from contract `access.authorization.scopes`.
- **Dynamic tool catalogs & `notifications/tools/list_changed` / `subscriptions/listen`** backed by `createMcpHandler`'s `ServerEventBus` once authenticated subscription lifecycles are designed.
- **Per-tool MCP execution budgets & cost telemetry (`#950`)** feeding NetScript's agent-runtime control plane.
