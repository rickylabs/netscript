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

> **Status: Draft (`rfc: 0000`).** RFC number will be assigned by a maintainer upon acceptance. Tracking issue [#2712](https://github.com/rickylabs/netscript/issues/2712) stays open to track child implementation slices. Every statement about current NetScript or upstream behavior below is tagged as **source-inspected** (against `origin/main` `80c45587c` with Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, and cached `@orpc/mcp@2.0.0-beta.53` + `@modelcontextprotocol/server@2.3.1`) or **measured** (from the standalone empirical probe suite in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts), executed with `--no-lock --no-config` and zero workspace edits); target architecture and phased delivery steps are tagged as **derived**. Companion RFCs: [RFC 0011](./0011-in-process-service-link.md) (`#451`), [RFC 0012](./0012-orpc-router-client-pipeline.md) (`#2671`), and [RFC 0013](./0013-orpc-v2-readiness.md) (`#2672`). **Release gate constraint:** `0.1.0` runtime activation does **not** land until **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + NetScript DB overhaul (`#313`) land.

---

## Summary

oRPC v2 ships `@orpc/mcp`, a first-party adapter (`McpRegistrar`) that projects oRPC routers directly onto `@modelcontextprotocol/server@2.x` (`McpServer`) with JSON Schema derivation, OpenAPI metadata fallback, `AsyncIteratorObject` progress notifications, cancellation propagation, and `traceparent` forwarding. However, adopting raw `@orpc/mcp` directly inside NetScript introduces **six empirically verified hazards** (**source-inspected** & **measured** against `@orpc/mcp@2.0.0-beta.53` and `@modelcontextprotocol/server@2.3.1` on Deno `2.9.8`): (1) `McpRegistrar` is **default-allow**, exposing every procedure—including `access: { audience: 'internal' }` and unmarked routes—unless guarded by a strict filter; (2) `@orpc/mcp` imports `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, violating `@netscript/contracts`'s browser-safe, server-free invariant; (3) Hono's `createAuthnMiddleware` `finally { principalScope?.end(); }` revokes `VerifiedPrincipalRecord` **before or during** SSE MCP tool execution, while `createMcpHandler` clones `Request` before its `2025-11-25` legacy fallback, breaking `WeakMap<Request>` principal lookup; (4) `McpRegistrar` has no output byte cap, base64-encodes arbitrary `Blob`/`ReadableStream` values, crashes MCP output validation on empty `AsyncIteratorObject`s, and does not bound infinite pub-sub iterators; (5) upstream `METHOD_ANNOTATIONS` omits `destructiveHint` on `DELETE` and `GET`; and (6) `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2`, which fails at module load on NetScript's pinned `@opentelemetry/api@^1.9.1` (`export 'logs'` missing) until bumped to `^1.10.0`.

This RFC specifies a **fail-closed, contract-driven, router-native MCP surface** for NetScript services (**derived**): browser-safe `mcpMeta(...)` / `getMcpMeta(...)` in `@netscript/contracts`; a fail-closed default-deny filter + bounded registrar in `@netscript/service/mcp`; ergonomic `ServiceBuilder.withMcp(...)` (plus `defineService` and `createPluginService` support) mounting `/api/mcp` over `@modelcontextprotocol/server@2.x` `createMcpHandler` (serving both MCP `2026-07-28` and stateless `2025-11-25` plus stdio/in-process transports); exchange-scoped `RequestPrincipalScope` + `AuthInfo` handoff into RFC 0012's procedure pipeline; OTel GenAI/MCP semantic conventions (`#248`); and clean coexistence with dev-time OpenAPI→MCP introspection (`#1126` / `#1139`). Additive contract metadata and telemetry constants land in `0.0.11`, shadow-branch validation runs in `chore/orpc-v2-shadow`, and runtime execution ships in `0.1.0` alongside oRPC v2 GA and Prisma 8 (`#313`).

---

## Motivation

### Why router-native MCP exposure matters (**source-inspected**)

NetScript services already define strongly typed, schema-validated, contract-authorized oRPC procedures (`@netscript/contracts` + `@netscript/service`), and NetScript already ships two complementary MCP capabilities:

1. **Dev-time introspection (`@netscript/mcp`, `#1126`):** `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts` fetches live `/api/openapi.json` documents out-of-band so coding agents can inspect running services without modifying service code. Execution (`invoke_service_operation`, `#1139`) is intentionally F2-gated for dev-time exploration.
2. **Runtime AI MCP client & Aspire service discovery (`@netscript/ai/mcp`, `plugins/ai`, PR `#2590`):** `@netscript/ai/mcp` consumes remote Streamable HTTP MCP servers via `StreamableHttpMcpTransport`, and `plugins/ai` (`plugin ai mcp add --service <name> --path <path>`) discovers first-party NetScript services through Aspire environment variables.

What is missing is the **service-side runtime producer**: today, exposing a NetScript service's domain operations to runtime AI agents or external MCP clients requires hand-writing a separate `McpServer`, duplicating Zod schemas, manually wiring authn/authz/quotas, and re-implementing error masking, progress notifications, cancellation, and tracing—drifting away from the oRPC contract.

### Why raw `@orpc/mcp` cannot be dropped in unguarded (**source-inspected** & **measured**)

Source inspection of `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1`, backed by five standalone probes (`Probes M1–M5` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts)), reveals concrete pitfalls that must be designed out up front:

1. **Default-allow exposure (`registrar.js:145-153`, measured in Probe M1):** Omitting `filter` registers **100% of router procedures**—including `access: { audience: 'internal' }`, unmarked procedures, and deprecated operations (`10/10` exposed in Probe M1). Upstream `mcp.tool(...)` (`meta.js:8-25`) has no `enabled` switch.
2. **Contract layer contamination (`@orpc/mcp/package.json`, source-inspected):** `@orpc/mcp` depends on `@orpc/server`, `@orpc/openapi`, `@orpc/json-schema`, and `@modelcontextprotocol/server`. Importing it in `@netscript/contracts` breaks browser/edge consumers and fails `packages/contracts/tests/procedure-meta-independence_test.ts`.
3. **SSE `RequestPrincipalScope` premature revocation (`index.mjs:95,136,171-196` & `auth-middleware.ts:178-180`, measured in Probe M3):** `createMcpHandler` resolves `fetch()` with an SSE `Response` *before* or *during* tool execution (`responseMode: 'sse'`, `'auto'` on first progress event, and `2025-11-25` SSE). Hono's `finally { principalScope?.end(); }` therefore invalidates `VerifiedPrincipalRecord` while the tool is still executing, causing spurious `UNAUTHORIZED` errors or redundant authenticator calls.
4. **Legacy `2025-11-25` `request.clone()` breaks `WeakMap<Request>` (`index.mjs:1173,1480`, measured in Probe M3):** `classifyEntryRequest` clones the inbound `Request` before calling `serveLegacyRoute`, so `reqCtx.requestInfo !== originalRequest` on every `2025-11-25` call (`legacySawOriginalRequestIdentity === false`).
5. **Unbounded outputs, empty iterators, infinite streams, and non-cooperative generators (`registrar.js:210-301`, `signal-sync.js:31-44`, measured in Probes M2 & M4):**
   - `McpRegistrar` enforces no byte limit on JSON or base64-embedded `Blob`/`ReadableStream` outputs (unlike `@netscript/mcp`'s `DEFAULT_TRUNCATION_POLICY`).
   - An empty `AsyncIteratorObject` with a declared `outputSchema` yields `{ content: [] }` with no `structuredContent`, which `McpServer.validateToolOutput` rejects (`no structured content was provided`).
   - `for await (const event of iterator)` never terminates on infinite pub-sub iterators (e.g., worker/saga/trigger subscriptions) unless bounded.
   - Even with `SignalSyncHandlerPlugin` + `TimeoutHandlerPlugin`, JS async generators queue `.return()` behind an uncancellable inner `await`: transport teardown completes in `~85 ms`, whereas immediate handler `finally` cleanup requires cooperative `signal` wiring.
6. **OpenAPI annotation mismatch & OTel peer break (measured in Probes M1 & M5):**
   - `METHOD_ANNOTATIONS` (`registrar.js:17-23`) maps `GET`/`HEAD`/`QUERY` → `{ readOnlyHint: true }` and `PUT`/`DELETE` → `{ idempotentHint: true }`—it does **not** set `destructiveHint: true` for `DELETE` or `destructiveHint: false` for `GET`/`HEAD`.
   - `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2`, which throws `SyntaxError` (`export 'logs'` not found) against NetScript's pinned `@opentelemetry/api@^1.9.1`; it requires `@opentelemetry/api@^1.10.0`.
7. **Contract-authorizer route registration & DNS rebinding (`contract-authorizer.ts:128-134`, `index.mjs:1289-1305`, source-inspected & measured in Probe M3):** `createContractAuthorizer` returns `404 procedure_not_found` for routes absent from its bound index, and `createMcpHandler` deliberately leaves `Host`/`Origin` DNS-rebinding validation to the host framework.

---

## Guide-level explanation

> **Derived design.** All TypeScript idioms below match RFC 0012 (`ServiceBuilder` / `StartedService`) and RFC 0013 (`0.0.11` additive contract helpers vs `0.1.0` oRPC v2 `MetaPlugin` helpers) and are verified against `@orpc/mcp@2.0.0-beta.53` and `@modelcontextprotocol/server@2.3.1` in [mcp-v2-probes.ts](../.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts).

### 1. Opting procedures into MCP inside `@netscript/contracts` (fail-closed)

Nothing in a service router is exposed over MCP unless the contract explicitly declares `mcpMeta({ enabled: true })`. `@netscript/contracts` stays 100% browser-safe—no `@orpc/mcp`, `@orpc/server`, or `@modelcontextprotocol/server` imports.

**Phase 0 (`0.0.11`, additive on `@orpc/*@^1.16.6` — retain `.route(...)` per RFC 0013):**

```ts
import { accessMeta, baseContract, mcpMeta } from '@netscript/contracts';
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

**Phase 2 (`0.1.0`, oRPC v2 GA — `routeMeta` + `accessMeta` + `mcpMeta` via `@orpc/contract` `MetaPlugin`):**

```ts
import { accessMeta, baseContract, mcpMeta, routeMeta } from '@netscript/contracts';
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

Enable HTTP MCP on `ServiceBuilder` with `.withMcp()`, or declaratively on `defineService()` / `createPluginService()`:

```ts
import { createService } from '@netscript/service';
import { createContractAuthorizer } from '@netscript/service/auth';
import { createMemoryRateLimitStore } from '@netscript/service/rate-limit';
import { ordersContract } from '@acme/contracts/orders';
import { ordersRouter } from './routers/orders.ts';

const service = await createService(ordersRouter, { name: 'orders', version: '1.0.0' })
  .withLogger()
  .withAuthn({ authenticator })
  .withAuthz(createContractAuthorizer(ordersContract))
  .withProcedureRateLimit({
    store: createMemoryRateLimitStore(),
    policy: { limit: 60, windowMs: 60_000 },
  })
  .withRPC()
  .withOpenAPI({ title: 'Orders API' })
  .withMcp({
    // Default path is '/api/mcp' (inside DEFAULT_PROTECTED_PREFIXES = ['/api']).
    // Default authMode is 'service-default' (HTTP-edge authn + RFC 0012 per-tool authz/quotas).
    allowedHosts: ['localhost', '127.0.0.1', 'orders.internal'],
    allowedOrigins: ['localhost', '127.0.0.1'],
    maxResultBytes: 65_536,
    streamingTimeoutMs: 120_000,
  })
  .withHealth()
  .serve({ port: 3001 });
```

Declarative preset (`defineService` and `createPluginService`):

```ts
const service = await defineService(ordersRouter, {
  name: 'orders',
  auth: { authenticator, authorizer: createContractAuthorizer(ordersContract) },
  mcp: { path: '/api/mcp' },
});
```

### 3. Non-HTTP stdio / in-process MCP server (`@netscript/service/mcp`)

For CLI workers, desktop companions, or isolated tests that do not open an HTTP port, start the service non-listening (`service.start()` from RFC 0012) and bind a stdio or in-memory MCP transport:

```ts
import { createServiceMcpStdioServer } from '@netscript/service/mcp';

const started = await createService(ordersRouter, { name: 'orders' })
  .withAuthn({ authenticator })
  .withAuthz(createContractAuthorizer(ordersContract))
  .withMcp({ transport: 'none' }) // builds registrar without HTTP route
  .start();

const stdio = await createServiceMcpStdioServer(started, {
  credentials: () => ({ authorization: `Bearer ${Deno.env.get('SERVICE_TOKEN')}` }),
});
```

### 4. Consuming the service from NetScript AI agents (`plugins/ai` + `@netscript/ai/mcp`)

Because `withMcp` serves both MCP `2026-07-28` and stateless `2025-11-25` on `/api/mcp`, existing Aspire discovery (`PR #2590`) connects immediately:

```bash
netscript plugin ai mcp add --service orders --path /api/mcp
```

---

## Reference-level explanation

### §1. Browser-safe contract metadata (`@netscript/contracts`)

#### 1.1 Dependency invariant (**source-inspected** & **derived**)
- `@netscript/contracts` (**Layer 1**) MUST import **only** `@orpc/contract` and `zod` (verified by `packages/contracts/tests/procedure-meta-independence_test.ts`). It MUST NEVER import `@orpc/mcp`, `@orpc/server`, `@orpc/openapi`, or `@modelcontextprotocol/server`.
- All exported types MUST pass `deno doc --lint` and `--isolatedDeclarations` with zero vendor types in public signatures.

#### 1.2 Public contract types and helpers (**derived**)
Added to `packages/contracts/src/domain/procedure-meta.ts` and re-exported from `packages/contracts/src/public/mod.ts` (`+2` runtime exports, `+2` type exports):

```ts
/** MCP tool behavior annotations mirrored structurally from the MCP specification. */
export interface NetScriptMcpToolAnnotations {
  readonly title?: string;
  readonly readOnlyHint?: boolean;
  readonly destructiveHint?: boolean;
  readonly idempotentHint?: boolean;
  readonly openWorldHint?: boolean;
}

/** Optional MCP icon metadata (structural mirror; zero vendor type leakage). */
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
  /** Tool description shown to LLMs (falls back to OpenAPI `description ?? summary`). */
  readonly description?: string;
  /** Explicit MCP tool annotations (merged over NetScript-enriched HTTP method defaults). */
  readonly annotations?: NetScriptMcpToolAnnotations;
  /** Optional MCP icons metadata. */
  readonly icons?: readonly NetScriptMcpIcon[];
  /** Optional custom MCP `_meta` entries forwarded to tool definitions. */
  readonly _meta?: Readonly<Record<string, unknown>>;
  /** Per-tool override for maximum serialized result size in UTF-8 bytes (cannot exceed service ceiling). */
  readonly maxResultBytes?: number;
  /** Per-tool override for maximum `eventIterator` progress notifications (cannot exceed service ceiling). */
  readonly maxProgressEvents?: number;
  /** Explicit opt-in to expose a procedure marked `deprecated: true` in OpenAPI metadata. */
  readonly allowDeprecated?: boolean;
}
```

`NetScriptProcedureMeta` (`packages/contracts/src/domain/procedure-meta.ts`) gains an additive field:

```ts
export interface NetScriptProcedureMeta extends Record<string, unknown> {
  readonly access?: NetScriptProcedureAccessMeta;
  readonly policy?: NetScriptProcedurePolicyMeta;
  readonly mcp?: NetScriptMcpMeta;
}
```

#### 1.3 Dual-phase metadata mechanics (**derived**, verified in Probe M1)
- **Phase 0 (`0.0.11`, `@orpc/contract@^1.16.6`):** `mcpMeta(incoming: NetScriptMcpMeta)` returns `{ mcp: incoming }` (a plain `NetScriptProcedureMeta` fragment compatible with `.meta(mcpMeta(...))` on v1 contracts) and `getMcpMeta(procedure)` reads `procedure['~orpc'].meta?.mcp`. Zero breaking changes; contracts can start declaring MCP intent during `0.0.11`.
- **Phase 2 (`0.1.0`, `@orpc/contract@^2.0.0`):** `mcpMeta(incoming: NetScriptMcpMeta)` returns a browser-safe `@orpc/contract` `MetaPlugin` (`{ name: 'mcp', init(meta) }`) that deep-merges `annotations` and writes **both**:
  1. `meta['mcp']`: the NetScript `NetScriptMcpMeta` record (preserving `enabled`, `maxResultBytes`, `maxProgressEvents`, `allowDeprecated`, with last-write-wins so `.meta(mcpMeta({ enabled: true })).meta(mcpMeta({ enabled: false }))` disables cleanly—**measured** in Probe M1), and
  2. `meta['~mcp/tool']`: the exact key read natively by `@orpc/mcp`'s `getMcpToolMeta(contract)` (`name`, `title`, `description`, `annotations`, `icons`, `_meta`).
- **Safety guarantee:** Because `@orpc/mcp`'s upstream `mcp.tool(...)` only populates `meta['~mcp/tool']` and **never** sets `meta['mcp'].enabled = true`, calling upstream `mcp.tool(...)` directly without NetScript's `mcpMeta({ enabled: true })` is **denied fail-closed** (**measured** in Probe M1: `bypass_attempt` excluded).

---

### §2. Fail-closed default-deny `filter`, tool naming, and annotation enrichment

#### 2.1 Fail-closed filter contract (**derived**, verified in Probe M1)

`createNetScriptMcpFilter(options)` evaluates every procedure in the router in strict order:

1. **Explicit opt-in required:** If `getMcpMeta(contract)?.enabled !== true`, **exclude** (`return false`). Unmarked procedures, `enabled: false` overrides, and bare upstream `mcp.tool(...)` procedures are all excluded.
2. **Hard internal-audience prohibition:** If `access?.audience === 'internal'`, **hard-reject**:
   - At `ServiceBuilder.build()` / `createServiceMcpRegistrar()` validation time: **throw `ServiceMcpConfigError('MCP_INTERNAL_PROCEDURE_FORBIDDEN')`** by default so an accidental `mcpMeta({ enabled: true })` on an internal procedure breaks unit tests and startup immediately rather than silently slipping into production.
   - Inside the runtime `filter` callback (defense-in-depth, e.g., for lazy routers): **return `false`** and emit an audit warning (`mcp.filter.internal-blocked`).
3. **Reject unsupported `authentication: 'optional'`:** Consistent with RFC 0012 and `contract-authorizer.ts`, `access?.authentication === 'optional'` throws `ServiceMcpConfigError('MCP_OPTIONAL_AUTH_UNSUPPORTED')` at build time and returns `false` in the filter.
4. **Deprecated exclusion:** If OpenAPI metadata declares `deprecated: true`, **exclude** unless `netscriptMcp.allowDeprecated === true` OR service-level `allowDeprecated: true` is explicitly configured.
5. **Strict contract-authz completeness:** When strict `createContractAuthorizer` is active without a `ProcedureAuthorizerPort` fallback (matching RFC 0012), any opted-in procedure missing `access` metadata would unconditionally fail with `403 authz.no-matching-rule`. Build-time validation **throws `ServiceMcpConfigError('MCP_UNDECLARED_ACCESS_POLICY')`** (and filter returns `false`).
6. **Public-service / guarded-procedure consistency:** If the service has no `withAuthn(...)` (i.e., `auth: { public: true, reason }`), any opted-in procedure declaring `access.authentication === 'required'` (or requiring scopes/roles) **throws `ServiceMcpConfigError('MCP_REQUIRES_AUTHN')`** at `build()` time.

#### 2.2 Tool naming, schema derivation, and dual-router plugins (**source-inspected** & **derived**)
- **Name precedence (`registrar.js:81`):** `mcpMeta.name ?? openapiMeta.operationId ?? path.join('_')`. Optional service-level `toolPrefix` (e.g., `'orders_'`) is supported cleanly before collision checking.
- **Collision fail-fast:** Duplicate tool names across procedures fail fast with `TypeError` during `build()`/`start()` validation (and again inside `McpRegistrar.register()`, **measured** in Probe M1).
- **IO wire shapes (measured in Probe M1):**
  - Primitive / non-object inputs (e.g., `z.string()`) are wrapped by `@orpc/mcp` into `{ input: ... }` and unwrapped before calling the procedure.
  - Void inputs accept `{}`.
  - Non-object outputs (e.g., `z.array(...)`) return raw JSON in `structuredContent` on `2026-07-28`, and `{ result: [...] }` on `2025-11-25` via `@modelcontextprotocol/server@2.3.1`'s `projectCallToolResult`.
  - `Date` and OpenAPI-compatible types serialize through `OpenAPIJsonSerializer`.
- **Dual-router plugin services (`createPluginService`, source-inspected at `packages/plugin/src/service/presentation/create-plugin-service.ts:198-200`):** Plugin services mount a legacy flat `rpcRouter` alongside the canonical nested `router`. `withMcp` MUST bind **exclusively** to the canonical nested `router` (never `rpcRouter`), guaranteeing clean `<namespace>_<procedure>` tool names and zero duplicate registrations.

#### 2.3 OpenAPI method annotation enrichment (**source-inspected** & **derived**)
Upstream `@orpc/mcp@2.0.0-beta.53` (`registrar.js:17-23`) infers only:
- `GET`, `HEAD`, `QUERY` → `{ readOnlyHint: true }`
- `PUT`, `DELETE` → `{ idempotentHint: true }`

Because MCP defaults omitted `destructiveHint` to `true`, leaving `GET` without `destructiveHint: false` causes cautious MCP clients to prompt users before read-only calls, and leaving `DELETE` without explicit `destructiveHint: true` hides its destructive intent from static inspection (**measured** in Probe M1). NetScript's registrar wrapper enriches derived annotations (always overridable by explicit `mcpMeta({ annotations })`):

| OpenAPI Method | Upstream `@orpc/mcp` (**source-inspected**) | NetScript Enriched Defaults (**derived**) |
|---|---|---|
| `GET`, `HEAD`, `QUERY` | `{ readOnlyHint: true }` | `{ readOnlyHint: true, destructiveHint: false }` |
| `POST` | `{}` | `{}` (MCP defaults apply; caller overrides if read-only/idempotent) |
| `PUT` | `{ idempotentHint: true }` | `{ idempotentHint: true }` |
| `PATCH` | `{}` | `{}` |
| `DELETE` | `{ idempotentHint: true }` | `{ idempotentHint: true, destructiveHint: true }` |

---

### §3. `ServiceBuilder.withMcp(...)`, package placement, HTTP mounting, and route hygiene

#### 3.1 Doctrine archetype & package placement (**source-inspected** & **derived**)
- **`@netscript/service` (Layer 4)** owns `ServiceBuilder.withMcp(options?: ServiceMcpOptions)`, `DefineServiceOptions.mcp?: ServiceMcpOptions | false`, and `StartedService.mcp?: StartedMcpSurface`.
  - Root `@netscript/service` (`packages/service/mod.ts`) adds **0 new runtime exports** (only `+4` type exports: `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `StartedMcpSurface`), respecting Doctrine fitness function **F-5** (`≤ 20–25` runtime surface growth discipline) and keeping zero `@orpc/mcp` or `@modelcontextprotocol/server` vendor types on the public surface.
  - Dedicated subpath **`@netscript/service/mcp`** (`packages/service/src/mcp/mod.ts`) exports standalone runtime primitives (`createServiceMcpRegistrar`, `createServiceMcpHttpHandler`, `createServiceMcpStdioServer`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_ERROR_CODES`, and default constants).
  - `@orpc/mcp` and `@modelcontextprotocol/server` are scoped to `packages/service/src/mcp/` (not imported by services unless `.withMcp()` or `@netscript/service/mcp` is used; in root `deno.json` catalog at `0.1.0`).
- **`@netscript/mcp` (Layer 2)** stays strictly the **developer CLI / diagnostics / Aspire / Fresh-UI docs / OpenAPI-introspection** MCP package. `@netscript/service` MUST NEVER depend on `@netscript/mcp` (avoiding pulling dev-time Fresh-UI registries and Aspire CLI tooling into production services).
- **`@netscript/plugin` (Layer 4)** forwards optional `mcp?: ServiceMcpOptions | false` (default disabled) in `createPluginService(...)` to `ServiceBuilder.withMcp(...)`.

#### 3.2 `ServiceMcpOptions` surface (**derived**)

```ts
export type ServiceMcpAuthMode = 'service-default' | 'per-procedure';

export interface ServiceMcpOptions {
  /** HTTP mount path. Defaults to `'/api/mcp'` (inside `DEFAULT_PROTECTED_PREFIXES = ['/api']`). */
  readonly path?: `/${string}`;
  /**
   * Transport mode:
   * - `'http'` (default): mounts dual-era `createMcpHandler` on the service Hono app at `path`.
   * - `'none'`: builds registrar & `StartedService.mcp` surface for stdio / in-process use without an HTTP route.
   */
  readonly transport?: 'http' | 'none';
  /** MCP server identity override (defaults to `{ name: serviceName, version: serviceVersion ?? '0.0.0' }`). */
  readonly serverInfo?: { readonly name?: string; readonly version?: string; readonly instructions?: string };
  /**
   * HTTP authentication posture:
   * - `'service-default'` (default): requires valid service `withAuthn` at the HTTP edge for all `/api/mcp`
   *   requests (including `tools/list` & `server/discover`), then runs per-tool RFC 0012 authz/quotas.
   * - `'per-procedure'`: allows anonymous HTTP reach to `/api/mcp` for mixed public+private tools and discovery,
   *   authenticating credentials when present (failing `401` on invalid credentials) and enforcing
   *   `authentication: 'required'` + scopes/roles per `tools/call` inside RFC 0012's pipeline.
   */
  readonly authMode?: ServiceMcpAuthMode;
  /**
   * Legacy 2025-11-25 Streamable HTTP compatibility:
   * - `'stateless'` (default): serves both `2026-07-28` and stateless `2025-11-25` from one factory.
   * - `'reject'`: strict `2026-07-28` only.
   */
  readonly legacy?: 'stateless' | 'reject';
  /** `createMcpHandler` response mode. Defaults to `'auto'` (JSON for unary, SSE on progress notifications). */
  readonly responseMode?: 'auto' | 'sse' | 'json';
  /** Allowed `Host` hostnames (port-agnostic) for DNS-rebinding protection. Defaults to localhost allowlist in local dev; required explicitly in production unless `disableHostValidation: true` behind a trusted edge proxy. */
  readonly allowedHosts?: readonly string[];
  /** Allowed `Origin` hostnames (port-agnostic). Missing `Origin` passes (non-browser MCP clients); malformed or unlisted `Origin` fails `403`. */
  readonly allowedOrigins?: readonly string[];
  /** Explicit escape hatch when DNS-rebinding Host checks are enforced by an upstream gateway. Defaults to `false`. */
  readonly disableHostValidation?: boolean;
  /** Maximum JSON-RPC HTTP request body size in bytes. Defaults to `1_048_576` (1 MiB, HTTP `413`). */
  readonly maxRequestBodySize?: number;
  /** Default ceiling for serialized tool output in UTF-8 bytes. Defaults to `65_536` (64 KiB). */
  readonly maxResultBytes?: number;
  /** Whether `Blob` / `ReadableStream` tool outputs may be base64-embedded. Defaults to `false` (fail-closed). */
  readonly allowBinaryResults?: boolean;
  /** Maximum raw byte size of any embedded binary/blob output when `allowBinaryResults: true`. Defaults to `262_144` (256 KiB). */
  readonly maxBinaryBytes?: number;
  /** Unary tool invocation timeout in ms (`TimeoutHandlerPlugin.timeout`). Defaults to `30_000`. */
  readonly timeoutMs?: number;
  /** Streaming/progress tool timeout in ms (`TimeoutHandlerPlugin.streamingTimeout`). Defaults to `120_000`. */
  readonly streamingTimeoutMs?: number;
  /** Maximum `eventIterator` progress notifications before fail-closed termination. Defaults to `256`. */
  readonly maxProgressEvents?: number;
  /** SSE keep-alive comment interval in ms (`0` disables). Defaults to SDK default (`30_000`). */
  readonly keepAliveMs?: number;
  /** Optional tool-name prefix applied before collision checking. */
  readonly toolPrefix?: string;
  /** Allow procedures marked OpenAPI `deprecated: true` globally (default `false`). */
  readonly allowDeprecated?: boolean;
  /** Optional per-request filtering of `tools/list` by the authenticated principal's scopes/roles (default `false`). */
  readonly filterToolsForPrincipal?: boolean;
  /** Allow `withAuthn` `responseHeaders`/`setCookies` on MCP exchanges (default `false`, fail-closed). */
  readonly allowAuthnResponseHeaders?: boolean;
}
```

#### 3.3 Route mounting, overlap detection, and pre-authn guards (**source-inspected** & **derived**)
- **Default path `/api/mcp`:** Sits inside `DEFAULT_PROTECTED_PREFIXES = ['/api']` (`packages/service/src/auth/auth-middleware.ts:48`), matching `/api/v1/rpc`, `/api/openapi.json`, `/api/docs`, and `/api/streams/*`. If a caller overrides `path` to a path outside `/api` (e.g., `'/mcp'`), `ServiceBuilder.build()` automatically adds the normalized MCP path to the authn guard match list under `authMode: 'service-default'` so custom paths can never silently bypass `withAuthn`.
- **`ContractPolicyBindingOptions` integration (`packages/service/src/auth/contract/contract-authorizer.ts:128-134`):** `build()` passes `mcpMountPath` into `ContractPolicyBindingOptions` so `createContractAuthorizer` recognizes exact requests to `mcpMountPath` as **procedure-authorized MCP traffic** (preventing spurious `404 procedure_not_found` from Hono's `createAuthzMiddleware`, while keeping all non-MCP unmatched routes strictly `404`).
- **Build-time overlap checks (mirroring `packages/service/src/builder/service-stream-proxy.ts:48-125`):** `build()` validates that `mcpMountPath` does not collide with `/health*`, `/api/openapi.json`, `/api/docs`, service-info routes, RPC prefixes/aliases, `deferredRoutes` (`rawRoutes`), `streamMounts`, or `retiredPaths`, failing fast with `ServiceMcpConfigError('MCP_ROUTE_OVERLAP')`.
- **Pre-authn transport guards (run strictly BEFORE `createAuthnMiddleware` and `createMcpHandler`):**
  1. `hostHeaderValidationResponse(req, allowedHosts)` → HTTP `403` JSON-RPC error on invalid/missing `Host` (unless `disableHostValidation: true`).
  2. `originValidationResponse(req, allowedOrigins)` → HTTP `403` JSON-RPC error on unlisted/malformed `Origin` (non-browser clients without `Origin` pass; **measured** in Probe M3).
  3. `Content-Type: application/json` (`415`) and `maxRequestBodySize` (`413`) enforced by `createMcpHandler` (and bounded consistently with `withBodyLimit`).
- **Non-HTTP `StartedService.mcp` surface:** `StartedService` (from RFC 0012 Stage 1b, merged PR `#2711`) exposes `readonly mcp?: StartedMcpSurface` with:
  - `readonly path?: string`
  - `readonly tools: readonly ServiceMcpToolInfo[]` (resolved tool names, procedure paths, annotations, read-only snapshot)
  - `connect(transport, options?)`: connects a per-session `McpServer` (e.g., stdio or `InMemoryTransport`) backed by the service's RFC 0012 procedure pipeline and `StartedService` shutdown signal, requiring an explicit `credentials` / `context` factory on guarded services.

---

### §4. RFC 0012 procedure pipeline propagation, SSE single-authn fix, and guardrails

#### 4.1 Solving the two empirically discovered HTTP authn hazards (**measured** in Probe M3, **derived** architecture)

HTTP requests to `/api/mcp` pass through Hono middleware into `@modelcontextprotocol/server@2.3.1`'s `createMcpHandler`. Probe M3 uncovered two concrete traps that must be closed together:

1. **Hazard A — Premature `RequestPrincipalScope.end()` on SSE (`auth-middleware.ts:178-180` vs `index.mjs:95,136`):**
   - `createAuthnMiddleware` currently calls `principalScope?.end()` in its `finally` block as soon as `await next()` returns a `Response`.
   - When `createMcpHandler` upgrades to SSE (`responseMode: 'sse'`, `'auto'` on first progress event, or `2025-11-25` SSE), `handler.fetch()` resolves with the `Response` **before** the tool handler completes.
   - **Solution:** Parallel to RFC 0009's `streamState` (`getStreamProxyRequestState(c.req.raw)`), attach an internal `McpRequestState` before `createAuthnMiddleware`. When `createAuthnMiddleware` stamps `principalScope = createRequestPrincipalScope(AbortSignal.any([c.req.raw.signal, shutdownSignal]))`, it hands ownership to `mcpState.attachPrincipalScope(principalScope, result)`. `createAuthnMiddleware`'s `finally` ends `principalScope` **only** if `mcpState` did not assume stream ownership. The MCP HTTP route wrapper then:
     - For `Content-Type: text/event-stream` responses: wraps `rawResponse.body` in a monitored `ReadableStream` that calls `principalScope.end()` (deleting the `VERIFIED_PRINCIPALS` WeakMap entry) in `pull` on `done`/error, in `cancel`, and on `request.signal` / `shutdownSignal` abort.
     - For non-SSE responses (`application/json`, `202`, `4xx`, `5xx`) or thrown errors: calls `principalScope.end()` immediately before returning.
2. **Hazard B — `request.clone()` identity loss on `2025-11-25` (`index.mjs:1173,1480`):**
   - Because `classifyEntryRequest` clones the `Request` before calling `serveLegacyRoute`, a `WeakMap<Request, Principal>` misses on every `2025-11-25` request.
   - **Solution:** Create a fresh opaque `AuthInfo` handle per authenticated exchange (`{ token: 'netscript-verified-exchange', clientId: principal.subject, scopes: [...principal.scopes] }`), store the branded `Principal` + `VerifiedExchangeState` in a module-private `WeakMap<AuthInfo, VerifiedExchangeState>`, pass `{ authInfo }` into `handler.fetch(req, { authInfo })`, and read `ctx.http?.authInfo` (and factory `reqCtx.authInfo`) inside `McpRegistrar.register(server, { context })`. Because `authInfo` is created exclusively inside NetScript's trusted wrapper and preserved verbatim across **both** `serveModern` (`index.mjs:1379`) and `serveLegacyRoute` (`index.mjs:1452`), single-authn works identically across `2026-07-28` and `2025-11-25` (**measured** `pipelineFallbackAuthCalls === 0` in Probe M3) with zero risk of header spoofing.

#### 4.2 Exact execution order per MCP HTTP exchange (**derived**)

```text
Incoming HTTP request to /api/mcp
  │
  ├─ 1. Pre-authn MCP guards: Host validation (403), Origin validation (403)
  ├─ 2. Attach internal McpRequestState
  ├─ 3. Hono createAuthnMiddleware:
  │     • authMode === 'service-default': authenticate once (401 on failure); brand VerifiedPrincipalRecord;
  │       reject setCookies/responseHeaders unless allowAuthnResponseHeaders: true; transfer principalScope ownership.
  │     • authMode === 'per-procedure': if credential header present, authenticate once (401 on invalid credential)
  │       & brand VerifiedPrincipalRecord; if absent, proceed anonymous (principal = undefined).
  ├─ 4. Hono createAuthzMiddleware: recognizes registered mcpMountPath -> defers per-tool authz to step 6.
  ├─ 5. createMcpHandler.fetch(req, { authInfo }):
  │     • Validates Content-Type (415), maxRequestBodySize (413), JSON-RPC + 2026-07-28 Mcp-Method/Mcp-Name headers
  │     • Routes `server/discover` / `tools/list` / `tools/call` (modern 2026-07-28 or legacy 2025-11-25 stateless)
  ├─ 6. McpRegistrar -> StandardHandler -> RFC 0012 Procedure Pipeline (runs ONCE at router boundary):
  │     a. OTel traceparent extraction (`_meta.traceparent` -> HTTP span fallback) + ALS root detachment
  │     b. NetScript procedure authn verify (accepts branded VerifiedPrincipalRecord for this serviceId + active scope + TTL;
  │        rejects spoofed/unbranded/cross-service principals fail-closed; on stdio/in-process runs AuthenticatorPort)
  │     c. Contract authz (access.authentication, scopes, roles, audience !== 'internal', ProcedureAuthorizerPort)
  │     d. Declarative procedure quota (`withProcedureRateLimit`, RFC 0008) — BEFORE input validation or handler side effects
  │     e. Zod input validation (`validateInput`)
  │     f. Procedure handler execution (cooperative `signal` + `TimeoutHandlerPlugin` + `SignalSyncHandlerPlugin`)
  │     g. Zod output validation (`validateOutput`) + NetScript `maxResultBytes` / `allowBinaryResults` / `maxProgressEvents` guards
  └─ 7. Exchange settlement: monitored SSE ReadableStream closes/cancels (or JSON response finishes) -> principalScope.end()
```

#### 4.3 Security & guardrail invariants (**measured** in Probe M2, **derived**)
- **Auth before validation:** RFC 0012 procedure middleware attaches at `inputSchemasLengthAtUse: 0` (once at router boundary—never duplicated on both leaf implementer and `impl.router(...)`, avoiding oRPC v2's removed middleware deduplication verified in Probe M2). Unauthenticated requests with invalid inputs return `UNAUTHORIZED`, never `BAD_REQUEST` (**measured** in Probe M2).
- **Cookie-sink guard:** Matching RFC 0009's stream-proxy header policy, `withAuthn` authenticators that emit `setCookies` or `responseHeaders` fail closed (`503` / logged audit denial) on MCP HTTP exchanges unless `allowAuthnResponseHeaders: true` is explicitly configured.
- **Error sanitization:** Uncaught exceptions map to `{ defined: false, code: 'INTERNAL_SERVER_ERROR', message: 'Internal Server Error' }` without stack traces or database URLs (**measured** in Probe M2). Output validation failures (`Output validation failed`) never leak Zod `issues` or invalid payloads (**measured** in Probe M2). Defined contract errors (e.g., `ORDER_LOCKED`, `RATE_LIMITED`) preserve `{ defined: true, code, message, data }` inside MCP `isError: true` tool results (**measured** in Probe M2).
- **Result size & binary bounds:** A NetScript `StandardHandlerPlugin` enforces `maxResultBytes` (default `65_536` UTF-8 bytes; per-tool `mcpMeta.maxResultBytes` may only tighten or stay within the service ceiling) and fails closed with `ORPCError('TOOL_RESULT_TOO_LARGE', { data: { bytes, maxBytes } })` (**measured** in Probe M2). `Blob` and `ReadableStream` outputs are rejected fail-closed (`ORPCError('TOOL_BINARY_RESULT_DISABLED')`) unless `allowBinaryResults: true`, in which case raw bytes are capped at `maxBinaryBytes` (default `262_144` bytes) before base64 encoding.
- **Shutdown & drain (`StartedService.stop()`, measured in Probe M4):** `ServiceBuilder` registers an automatic shutdown hook calling `mcpHandler.close()`, which aborts `ctx.mcpReq.signal` on all in-flight MCP exchanges, triggers cooperative generator `finally` cleanup, and rejects any subsequent MCP requests.

---

### §5. Progress notifications (`AsyncIteratorObject`) and cancellation

#### 5.1 Finite-progress tool contract vs infinite pub-sub exclusion (**measured** in Probe M4, **derived**)
`@orpc/mcp`'s `consumeIteratorBody` (`registrar.js:210-227`) iterates an `AsyncIteratorObject` to completion, emitting each yielded item as a `notifications/progress` message (when the client supplies `_meta.progressToken`) and returning the **last yielded item** as the tool's `structuredContent` result.

This creates two hard contract rules for NetScript MCP tools:

1. **Infinite pub-sub streams are forbidden as MCP tools:** Procedures returning unbounded `eventIterator` subscriptions (such as `plugins/workers` `subscribe`, `plugins/sagas` `subscribe`, and `plugins/triggers` `subscribeEvents`) MUST NOT set `mcpMeta({ enabled: true })`. As defense-in-depth, NetScript installs a `maxProgressEvents` guard plugin (default `256`, configurable per service and tighten-only per tool) that terminates runaway iterators fail-closed with `ORPCError('TOOL_PROGRESS_LIMIT_EXCEEDED', { data: { maxProgressEvents } })` and immediately invokes `source.return?.()` (**measured** in Probe M4: `infinitePubSub` capped at `3` notifications with `infiniteFinallyRan === true`).
2. **Non-empty terminal yield required for schema-typed iterators:** Probe M4 verified that an empty `AsyncIteratorObject` with a declared `outputSchema` returns `{ content: [] }` without `structuredContent`, which `McpServer.validateToolOutput` rejects as `isError: true` (`no structured content was provided`). Every MCP-enabled `eventIterator` procedure with an output schema MUST yield at least one terminal result item (or throw a defined domain error if no result can be produced); NetScript's guard plugin maps an unexpected zero-yield completion on a schema-typed iterator to a clear `ORPCError('TOOL_EMPTY_STREAM_RESULT')` rather than an opaque SDK validation error.

#### 5.2 Cancellation, timeouts, and Deno `2.9.8` HTTP abort behavior (**measured** in Probe M4)
- NetScript attaches `new SignalSyncHandlerPlugin()` and `new TimeoutHandlerPlugin({ timeout: timeoutMs, streamingTimeout: streamingTimeoutMs })` (defaults `30_000 ms` / `120_000 ms`) to every `McpRegistrar` by default (coordinated with companion issue `#2714`).
- **Cooperative `signal` handler contract (measured in Probe M4):**
  - If a generator **ignores `signal`** while awaiting an uncancellable promise, `SignalSyncHandlerPlugin` + `TimeoutHandlerPlugin` still terminate the MCP transport/SSE stream within `streamingTimeoutMs` (`85 ms` measured with `streamingTimeout: 80`), preventing client/server stream hangs—however, JavaScript queues `generator.return()` behind the pending `await`, so `finally` runs only once the inner `await` settles.
  - When a generator **cooperatively wires `signal`** (passing `signal` to `fetch`, DB queries, timers, or `AbortSignal` listeners), both `TimeoutHandlerPlugin` (`84 ms` measured) and client disconnects abort immediately and run `finally` with zero leaked timers or resources.
  - NetScript documentation and lint/review checklists therefore designate cooperative `signal` handling as a **mandatory contract** for any `eventIterator` procedure marked `mcpMeta({ enabled: true })`.
- **Live Deno `2.9.8` HTTP SSE client disconnect (`#1701`, measured in Probe M4):**
  - Against a real `Deno.serve` listener running `@modelcontextprotocol/server@2.3.1` + `@orpc/mcp@2.0.0-beta.53`, aborting the client fetch and cancelling the SSE reader propagated to the oRPC procedure's `signal` in **`1.3 ms`** under `--unstable-no-legacy-abort` (zero runtime warnings) and **`1.5 ms`** under default Deno `2.9.8` flags (where Deno emits its legacy-abort deprecation warning because `request.signal` also fires on normal response completion), with `cleanupRan === true` in both modes.
  - Coordination with Epic `#1698` (`#1699` SDK v2 server migration and `#1701` Deno HTTP cancellation / `--unstable-no-legacy-abort` posture) remains a tracked prerequisite for `0.1.0`.

---

### §6. Distributed tracing & OTel GenAI/MCP semantic conventions (`#248`)

#### 6.1 Trace context propagation & ALS isolation (**source-inspected** & **measured** in Probe M5)
- `McpRegistrar` (`registrar.js:105,228-232`) copies `ctx.mcpReq._meta.{traceparent,tracestate,baggage}` onto `StandardRequest.headers`. `@orpc/opentelemetry@2.0.0-beta.53` (`ORPCInstrumentation`) extracts that W3C trace context natively (**measured** in Probe M5: `expectedTraceId = 4bf92f3577b34da6a3ce929d0e0e4736`).
- **HTTP header fallback precedence:** On HTTP `/api/mcp` requests where the MCP client sends an HTTP `traceparent` header (already extracted by `@hono/otel`) but omits `_meta.traceparent` in the JSON-RPC body, NetScript's MCP telemetry plugin falls back to the active HTTP span context; when `_meta.traceparent` IS present, `_meta.traceparent` takes precedence per MCP tracing guidance.
- **ALS root detachment (RFC 0012 parity):** Wrapping tool execution inside RFC 0012's `AsyncLocalStorage.snapshot()` root context while re-binding ONLY the extracted OTel `Context` guarantees zero ambient caller ALS bleed (e.g., in-process or tenant stores) while preserving distributed tracing (**measured** in Probe M5: `observed.als === undefined` AND `observed.traceId === expectedTraceId`).

#### 6.2 Semantic conventions (`packages/telemetry`, aligned with `#248`)
- `packages/telemetry/src/attributes/genai.ts` already defines `GEN_AI_ATTRS` (`gen_ai.operation.name`, `gen_ai.tool.name`, etc.).
- Slice S1 (`0.0.11`) adds `MCP_ATTRS` to `@netscript/telemetry/attributes`:
  - `mcp.method.name` (`'tools/call'`, `'tools/list'`, `'server/discover'`)
  - `mcp.protocol.version` (`'2026-07-28'` or `'2025-11-25'`)
  - `mcp.session.id` (when present on legacy sessions)
  - `netscript.rpc.transport` (`'mcp'`)
- Slice S5 (`0.1.0`) adds `createMcpTelemetryPlugin` in `@netscript/telemetry/orpc`, stamping active `tools/call` spans with `mcp.method.name: 'tools/call'`, `gen_ai.operation.name: 'execute_tool'`, `gen_ai.tool.name: <resolvedToolName>`, `netscript.rpc.transport: 'mcp'`, and `rpc.method: path.join('.')`.
- **Privacy / redaction default:** Consistent with `packages/telemetry/src/orpc/tracing-plugin.ts`, raw tool argument values and raw tool outputs are **never** recorded as span attributes by default (only top-level argument key names and result byte count are recorded unless explicit redaction-aware debug recording is enabled).

#### 6.3 Breaking peer dependency prerequisite (**measured** in Probe M5)
- `@orpc/opentelemetry@2.0.0-beta.53` pulls `@opentelemetry/instrumentation@0.301.2`, which imports `logs` from `@opentelemetry/api` and **throws a module-load `SyntaxError`** against NetScript's pinned `@opentelemetry/api@^1.9.1`.
- Phase 2 (`0.1.0`) MUST bump root `deno.json` catalog `"@opentelemetry/api"` from `^1.9.1` to `^1.10.0` alongside `@orpc/*@2.0.0` GA (verified passing in Probe M5).

---

### §7. Coexistence with `#1126` / `#1137` / `#1139` and `@netscript/ai` / `plugins/ai`

`@orpc/mcp` (`#2712`) and OpenAPI→MCP introspection (`#1126`) solve **different problems** and **coexist cleanly** rather than superseding one another:

| Dimension | Dev-Time OpenAPI→MCP (`@netscript/mcp`, `#1126` / `#1139`) | Runtime Native MCP (`@netscript/service/mcp`, `#2712`) |
|---|---|---|
| **Primary audience** | Coding agents & developer IDEs inspecting any running app during development | Runtime AI agents, workflows, and external MCP clients calling service capabilities |
| **Source of truth** | Out-of-band HTTP fetch of `/api/openapi.json` | In-process oRPC v2 contract & router (`McpRegistrar`) |
| **Works on v1 / unmodified / external HTTP APIs** | Yes | No (requires oRPC v2 + explicit `mcpMeta({ enabled: true })` + `withMcp()`) |
| **Authn / Authz / Quotas** | External HTTP headers + F2-gated `EndpointPolicy` (`#1139`) | Native RFC 0012 procedure pipeline (single-authn, contract scopes/roles, `withProcedureRateLimit`, internal-audience hard block) |
| **Progress & cancellation** | Request/response HTTP only | Native `AsyncIteratorObject` → `notifications/progress` + `AbortSignal` / `SignalSync` / `Timeout` |
| **Package layer** | Layer 2 (`@netscript/mcp`, dev/CLI/docs) | Layer 4 (`@netscript/service/mcp`, production runtime) |

- **`#1137` (OpenAPI `summary`/`tags` enrichment):** Directly improves `@orpc/mcp` too because `McpRegistrar` falls back to `openapiMeta.summary` / `openapiMeta.description` when `mcpMeta.title` / `mcpMeta.description` are omitted.
- **`#1139` (`invoke_service_operation`):** Remains F2-gated strictly for dev-time out-of-band HTTP API exploration inside `@netscript/mcp`; runtime AI agents MUST NOT rely on `#1139` once services expose typed, contract-authorized `/api/mcp` tools via `#2712`.
- **`plugins/ai` (`#2581` / PR `#2590`) & `@netscript/ai/mcp` (`#950`, `#1702`):** `plugins/ai`'s Aspire MCP discovery (`plugin ai mcp add --service <name> --path /api/mcp`) and `@netscript/ai/mcp`'s `StreamableHttpMcpTransport` (`@tanstack/ai-mcp`) interoperate out-of-the-box via `createMcpHandler(..., { legacy: 'stateless' })` on `2025-11-25`, and seamlessly upgrade to `2026-07-28` per-request stateless exchanges once `#1702` migrates `@netscript/ai/mcp`.

---

### §8. Empirical verification summary (**measured**)

All claims about `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, and `@modelcontextprotocol/server@2.3.1` were verified on Deno `2.9.8` with zero workspace or lockfile edits:

```bash
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
```

| Probe | What It Proved | Measured Outcome |
|---|---|---|
| **M1** | Browser-safe `mcpMeta`, upstream default-allow (`10/10`) vs NetScript fail-closed filter (`5/10`), OpenAPI annotation delta (`GET`/`DELETE`), primitive/void/array IO shapes across `2025-11-25` & `2026-07-28`, collision `TypeError` | **PASS** (`113 ms`) |
| **M2** | Auth-before-validation (`UNAUTHORIZED` on unauth + invalid input), spoofed/cross-service brand rejection, scope `FORBIDDEN`, defined `ORDER_LOCKED`, quota `RATE_LIMITED`, raw error/output-validation masking, `maxResultBytes: 128` `TOOL_RESULT_TOO_LARGE`, single router-boundary middleware attachment | **PASS** (`30 ms`) |
| **M3** | Failing control: naive Hono `finally` kills SSE `RequestPrincipalScope` + `createMcpHandler` clones `Request` on legacy `2025-11-25`; Passing fix: stream-bound scope + `WeakMap<AuthInfo>` achieves 1× authn (`pipelineFallbackAuthCalls === 0`, immediate cleanup) across both eras; `server/discover`; Host/Origin `403` | **PASS** (`64 ms`) |
| **M4** | Empty-iterator `validateToolOutput` failure; non-cooperative (`85 ms` bounded transport, deferred `finally`) vs cooperative (`84 ms` immediate `finally`) `SignalSync`+`Timeout`; infinite pub-sub capped at `maxProgressEvents: 3` with immediate `finally`; live `Deno.serve` HTTP SSE abort latency **`1.3 ms`** (`cleanupRan=true`); `handler.close()` shutdown drain | **PASS** (`199 ms`) |
| **M5** | `@opentelemetry/api@1.9.1` crash vs `1.10.0` pass; `_meta.traceparent` extracted into `ORPCInstrumentation`; `mcp.*` + `gen_ai.*` span attributes; RFC 0012 ALS detachment (`observed.als === undefined`) | **PASS** (`5 ms`) |

---

### §9. Downstream consumers & compatibility impact

- **Public API:**
  - `0.0.11`: strictly additive (`mcpMeta`, `getMcpMeta`, `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations` on `@netscript/contracts`; `MCP_ATTRS` on `@netscript/telemetry/attributes`). Zero existing imports or signatures change.
  - `0.1.0`: adds `ServiceBuilder.withMcp(...)`, `DefineServiceOptions.mcp`, `StartedService.mcp`, and `@netscript/service/mcp` subpath, riding the already-planned oRPC v2 GA (`#2672`) + Prisma 8 (`#313`) cut-over.
- **Generated code & scaffolding:** No existing scaffolded service enables MCP automatically—services remain fail-closed (`mcp` omitted/off) until a developer opts in via `mcpMeta({ enabled: true })` and `.withMcp()`. `netscript init` / `netscript plugin ai mcp add` documentation will reflect `/api/mcp` as the canonical path for NetScript services.
- **Configuration & security posture:** Existing services without `.withMcp()` incur zero new HTTP routes, zero MCP runtime overhead, and zero auth-surface changes. Services enabling `.withMcp()` are fail-closed by default across all four dimensions: tool exposure (`enabled: true` required, internal audience forbidden), HTTP auth (`authMode: 'service-default'`), DNS rebinding (`Host`/`Origin` validated), and resource bounds (`maxResultBytes`, `allowBinaryResults: false`, `maxProgressEvents`, `timeoutMs`/`streamingTimeoutMs`).
- **Release gate alignment:** Downstream applications migrate once at `0.1.0`—which does **not** ship until **both** `@orpc/*@2.0.0` GA **and** Prisma ORM 8 stable + DB overhaul (`#313`) are ready.

---

### §10. Phased slice decomposition & acceptance gates

| Slice | Scope | Target Milestone | Blocking Dependencies | Target Packages | Proving Gates |
|---|---|---|---|---|---|
| **S0 (this RFC)** | Draft & accept RFC + standalone empirical probes (`M1–M5`) | `0.0.11` | None (refs `#2671`, `#2672`, `#1698`) | `rfcs/`, `.llm/runs/` | `mcp-v2-probes.ts` (5/5), `check-internal-doc-links`, independent DESIGN-EVAL PASS |
| **S1** | Browser-safe `mcpMeta` / `getMcpMeta` / `NetScriptMcpMeta` in `@netscript/contracts` (v1 additive) + `MCP_ATTRS` in `@netscript/telemetry/attributes` | `0.0.11` | S0 accepted | `packages/contracts`, `packages/telemetry` | `procedure-meta-independence_test.ts`, `deno check`, `deno test`, `deno doc --lint`, `publish:dry-run` |
| **S2** | Shadow-branch `@orpc/mcp` + `@modelcontextprotocol/server@2.3.x` + `@opentelemetry/api@^1.10.0` verification lane | `chore/orpc-v2-shadow` | S1, RFC 0013 Phase 1, `#1699`, `#1701` | Shadow CI (`contracts`, `service`, `telemetry`) | Weekly shadow `deno check` + M1–M5 green on latest `@orpc/*@2.0.0-beta/rc` |
| **S3** | v2 `mcpMeta` `MetaPlugin` dual-write (`meta.mcp` + `meta['~mcp/tool']`) + `@netscript/service/mcp` core registrar (fail-closed filter, annotation enrichment, byte/binary/progress/empty-stream guards, error normalization) | `0.1.0` | S2, RFC 0013 Phase 2 (`#2672` oRPC v2 GA), `#313` (Prisma 8), `#2714` | `packages/contracts`, `packages/service` | Adversarial filter/collision/cap/error tests, `deno doc --lint`, F-5 audit |
| **S4** | `ServiceBuilder.withMcp(...)`, `defineService({ mcp })`, `createPluginService({ mcp })`, HTTP `createMcpHandler` (`2026-07-28` + `2025-11-25`), stream-bound `RequestPrincipalScope` + `AuthInfo` bridge, `ContractPolicyBindingOptions`, Host/Origin guards, `StartedService.stop()` drain, stdio/in-process adapter | `0.1.0` | S3, RFC 0012 Stage 2 (`#2671`), `#1699`, `#1701` | `packages/service`, `packages/plugin` | Dual-era HTTP/SSE/stdio integration tests, 1× authn proof, live `Deno.serve` abort test, `arch:check` |
| **S5** | OTel MCP/GenAI telemetry plugin (`@opentelemetry/api@^1.10.0`, `_meta.traceparent` + HTTP fallback, `mcp.*`/`gen_ai.*`, keys-only input recording, ALS detachment) | `0.1.0` | S4, `#248` | `packages/telemetry`, `packages/service` | Traceparent + semconv + ALS-isolation + redaction tests |
| **S6** | `plugins/ai` Aspire discovery + `@netscript/ai/mcp` live interop + CLI/docs/migration guidance + `#1137` alignment | `0.1.0` | S4, S5, `#2581` (PR `#2590`), `#1137` | `plugins/ai`, `packages/ai`, `packages/cli`, `docs/` | Live `plugins/ai` MCP discovery E2E test against `withMcp` service, `deno task e2e:cli` |

---

## Drawbacks

1. **Pre-GA upstream dependency churn:** `@orpc/mcp` is currently `2.0.0-beta.53`. Isolating all `@orpc/mcp` imports behind NetScript's structural `ServiceMcpOptions` / `@netscript/service/mcp` boundary and validating on `chore/orpc-v2-shadow` before `0.1.0` absorbs upstream churn, but requires shadow-branch maintenance.
2. **Additional dependency in `@netscript/service` at `0.1.0`:** Adding `@orpc/mcp` and `@modelcontextprotocol/server@2.x` to `@netscript/service` adds one new runtime npm dependency family (`@modelcontextprotocol/server`, since `@orpc/server` and `@orpc/openapi` are already dependencies of `@netscript/service`). Because imports are confined to `packages/service/src/mcp/`, services that do not call `.withMcp()` pay zero runtime instantiation cost.
3. **Auth middleware coordination complexity:** Transferring `RequestPrincipalScope` ownership to the SSE `ReadableStream` wrapper adds a carefully tested lifecycle seam inside `packages/service/src/auth/auth-middleware.ts` (mirroring RFC 0009's `streamState`).
4. **Coordinated `@opentelemetry/api@^1.10.0` bump:** Required by `@orpc/opentelemetry@2.0.0` at `0.1.0`, slightly widening the `0.1.0` dependency bump set.

---

## Rationale and alternatives

1. **Alternative A — Rely solely on OpenAPI→MCP (`#1126` / `#1139`) for runtime agents:**
   - *Rejected.* OpenAPI→MCP adds an extra HTTP round-trip, cannot enforce in-process contract authz or RFC 0012 procedure quotas cleanly without duplicating policy logic, has no native `AsyncIteratorObject` progress notification or `AbortSignal` cancellation path, and requires exposing OpenAPI specs even on private internal services. Keeping `#1126` for dev-time exploration and adding `#2712` for runtime services gives each tool its exact right home.
2. **Alternative B — Place `createServiceMcpRegistrar` inside `@netscript/mcp` (Layer 2) and import it from `@netscript/service`:**
   - *Rejected.* `@netscript/mcp` (`packages/mcp/deno.json`) depends on `@netscript/fresh-ui/registry`, `@netscript/aspire`, `@netscript/plugin/health`, and `@netscript/telemetry/query` for dev-time CLI/docs/diagnostics tooling. Importing it into `@netscript/service` violates doctrine layering and bloats production service graphs.
3. **Alternative C — Use upstream `@orpc/mcp`'s `mcp.tool(...)` directly in `@netscript/contracts`:**
   - *Rejected.* `@orpc/mcp` pulls `@orpc/server`, `@orpc/openapi`, and `@modelcontextprotocol/server`, breaking browser/edge clients and `procedure-meta-independence_test.ts`, and lacks NetScript's required fail-closed `enabled: boolean`.
4. **Alternative D — Default-allow exposure with a denylist (matching raw `McpRegistrar`):**
   - *Rejected.* Adding a single internal/admin procedure to a service router without remembering to tag `mcp: false` would immediately expose it to LLMs and external MCP clients. Fail-closed opt-in (`enabled: true`) with hard rejection of `audience: 'internal'` eliminates an entire class of accidental privilege-escalation bugs.
5. **Alternative E — Serve only MCP `2026-07-28` (`legacy: 'reject'`) by default:**
   - *Rejected.* Existing MCP clients—including NetScript's own `@netscript/ai/mcp` (`@tanstack/ai-mcp`) prior to `#1702` and wide IDE ecosystems—speak `2025-11-25` Streamable HTTP. Serving both eras from one factory (`legacy: 'stateless'`) costs nothing extra once the `AuthInfo` identity bridge is in place, while callers who want strict `2026-07-28` can set `legacy: 'reject'`.

---

## Breaking changes and migration

- **Milestone `0.0.11` (Slices S0–S1):** **Zero breaking changes.** `mcpMeta`, `getMcpMeta`, `NetScriptMcpMeta`, and `MCP_ATTRS` are strictly additive. Existing contracts, services, plugins, and `@netscript/mcp` flows are unaffected.
- **Milestone `0.1.0` (Slices S3–S6):** Rides the coordinated pre-1.0 cut-over already governed by RFC 0013 (`#2672`, `@orpc/*@2.0.0` GA), RFC 0012 Stage 2 (`#2671`), and Prisma ORM 8 (`#313`), plus the `@opentelemetry/api` `^1.9.1` → `^1.10.0` bump required by `@orpc/opentelemetry@2.0.0`.
- **Migration path for contracts authored in `0.0.11`:** Contracts using `.meta(mcpMeta({ enabled: true, ... }))` in `0.0.11` require **zero source changes** at `0.1.0`—the `mcpMeta` implementation seamlessly upgrades from a plain metadata fragment to an `@orpc/contract` `MetaPlugin` dual-writing `meta.mcp` + `meta['~mcp/tool']`, while `netscript migrate orpc-v2` handles `.route(...)` → `.meta(routeMeta(...))` per RFC 0013.

---

## Prior art

- **RFC 0009 (`withStreamProxy`, `packages/service/src/builder/service-stream-proxy.ts`):** Establishes NetScript's pattern for build-time route-overlap checks, pre-authn request-state handoff (`getStreamProxyRequestState`), and fail-closed `setCookies`/`responseHeaders` handling on streaming mounts.
- **RFC 0012 (`rfcs/0012-orpc-router-client-pipeline.md`, PR `#2711`):** Establishes `VerifiedPrincipalRecord`, `RequestPrincipalScope`, `ProcedureAuthorizerPort`, `withProcedureRateLimit`, `StartedService`, and `AsyncLocalStorage.snapshot()` root detachment.
- **RFC 0013 (`rfcs/0013-orpc-v2-readiness.md`, PR `#2674`):** Establishes browser-safe `@orpc/contract` `defineMeta` helpers (`routeMeta`, `accessMeta`, `policyMeta`), `chore/orpc-v2-shadow`, and the `0.0.11` → `0.1.0` staged rollout.
- **Epic `#1698` & `@modelcontextprotocol/server@2.3.1`:** Establishes dual-era `createMcpHandler` (`2026-07-28` + `2025-11-25` stateless), `hostHeaderValidationResponse` / `originValidationResponse`, and Deno HTTP cancellation hygiene (`#1701`).
- **`@netscript/mcp` (`packages/mcp/src/application/runner/mcp-server.ts`):** Establishes token/byte-bounded MCP tool results (`DEFAULT_TRUNCATION_POLICY` / `assertResultByteLimit`).

---

## Unresolved questions

The following items are intentionally tracked as safe-to-defer follow-ups and do **not** block RFC acceptance or Slices S1–S6:

1. **OAuth 2.1 Protected Resource Metadata (`/.well-known/oauth-protected-resource`, RFC 9728) and `WWW-Authenticate` `insufficient_scope` challenges:** `@modelcontextprotocol/server@2.3.1` already ships `buildOAuthProtectedResourceMetadata` and `createScopeChallengeResponse`, and our `authMode: 'per-procedure'` + `AuthInfo` architecture preserves full compatibility; full OAuth 2.1 MCP Resource Server wiring belongs in a dedicated follow-up RFC/issue integrated with `plugins/auth`.
2. **Exact upstream `@orpc/mcp@2.0.0` GA API surface:** Verified on `2.0.0-beta.53`; any beta-to-GA renames will be caught by Slice S2 on `chore/orpc-v2-shadow` before `0.1.0`.
3. **Final RFC number:** Assigned by a maintainer upon acceptance (kept as `0000` in Draft per [rfcs/README.md](./README.md)).

---

## Future possibilities

- **MCP `resources` and `prompts` exposure:** Extending `@netscript/contracts` metadata beyond tools once `@orpc/mcp` or NetScript AI workflows need typed resource templates or prompt registries.
- **OAuth 2.1 MCP Resource Server integration (`plugins/auth`):** Exposing RFC 9728 metadata and step-up scope challenges directly from contract `access.authorization.scopes`.
- **Dynamic tool catalogs & `notifications/tools/list_changed`:** Leveraging `createMcpHandler`'s `notify` and `ServerEventBus` if plugin hot-reload or tenant-dynamic tool sets are added later.
- **Per-tool MCP execution budgets & cost telemetry (`#950`):** Surfacing MCP tool invocation metrics and token/byte budgets into NetScript's agent-runtime control plane.
