# Worklog — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

---

## Design

### Public Surface (Zero Vendor Leakage, F-5 Compliant)
1. **`@netscript/contracts` (Layer 1, browser-safe, zero `@orpc/mcp` / `@orpc/server` / `@modelcontextprotocol/server` deps)**:
   - Types: `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, plus additive `readonly mcp?: NetScriptMcpMeta` on `NetScriptProcedureMeta`.
   - Runtime helpers: `mcpMeta(incoming: NetScriptMcpMeta)`, `getMcpMeta(procedure)`.
   - `0.0.11`: plain metadata shape (`meta.mcp`); `0.1.0`: `@orpc/contract` `MetaPlugin` dual-writing `meta.mcp` + `meta['~mcp/tool']`.
2. **`@netscript/service` (Layer 4, root `.` adds 0 new runtime exports)**:
   - `ServiceBuilder.withMcp(options?: ServiceMcpOptions)`
   - `DefineServiceOptions.mcp?: ServiceMcpOptions | false`
   - `StartedService.mcp?: StartedMcpSurface` & `ServiceApp.mcp?: ServiceMcpRuntimeInfo`
   - Root type exports (`+4` types only): `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `StartedMcpSurface`.
3. **`@netscript/service/mcp` (new dedicated subpath `./mcp`)**:
   - `createServiceMcpRegistrar(router, options)`
   - `createServiceMcpHttpHandler(registrar, options)`
   - `createServiceMcpStdioServer(registrar, options)`
   - `createNetScriptMcpFilter(options)`
   - Constants: `DEFAULT_MCP_PATH = '/api/mcp'`, `DEFAULT_MCP_MAX_RESULT_BYTES = 65_536`, `DEFAULT_MCP_MAX_PROGRESS_EVENTS = 256`, `DEFAULT_MCP_TIMEOUT_MS = 30_000`, `DEFAULT_MCP_STREAMING_TIMEOUT_MS = 120_000`, `DEFAULT_MCP_MAX_REQUEST_BODY_BYTES = 1_048_576`, `MCP_ERROR_CODES`.
4. **`@netscript/plugin` (`createPluginService`)**:
   - Accepts optional `mcp?: ServiceMcpOptions | false` (default disabled, fail-closed) forwarding to `ServiceBuilder.withMcp(...)`.
5. **`@netscript/telemetry` (`./attributes`, `./orpc`)**:
   - `MCP_ATTRS` (`mcp.method.name`, `mcp.protocol.version`, `mcp.session.id`, `netscript.rpc.transport`)
   - `createMcpTelemetryPlugin(options)` (paired with `@opentelemetry/api@^1.10.0` at `0.1.0`).

### Domain Vocabulary & Ports
- **Fail-closed MCP opt-in**: a procedure is exposed as an MCP tool **if and only if** `mcpMeta({ enabled: true })` is declared AND it passes all NetScript security invariants (`audience !== 'internal'`, `authentication !== 'optional'`, not deprecated unless opted in, explicit access policy under strict `createContractAuthorizer` without fallback).
- **MCP Auth Mode (`ServiceMcpAuthMode`)**: `'service-default'` (HTTP-edge authn required for all `/api/mcp` exchanges, per-procedure authz in RFC 0012 pipeline) vs `'per-procedure'` (optional HTTP-edge authn for mixed public+private tools and OAuth discovery, per-procedure authn+authz in RFC 0012 pipeline).
- **Exchange-Scoped Principal Handoff**: `RequestPrincipalScope` ownership transferred from Hono `createAuthnMiddleware` to the MCP HTTP route wrapper, keyed via module-private `WeakMap<AuthInfo, VerifiedExchangeState>` across `createMcpHandler.fetch(req, { authInfo })` for `2026-07-28` + `2025-11-25` parity.
- **Finite-Progress Tool Contract**: MCP-exposed `eventIterator` procedures MUST be finite (bounded by `maxProgressEvents` and `streamingTimeout`), yield ≥1 terminal result when `outputSchema` is declared, and honor `signal` cooperatively; infinite pub-sub streams remain excluded from MCP exposure.

### Commit Slices & Deferred Scope
- **Slices S0–S6**: detailed in `plan.md` §4 and `rfcs/0000-orpc-v2-auto-mcp.md` §10.
- **Deferred (explicitly out of scope)**: OAuth 2.1 Protected Resource Metadata / RFC 9728 `WWW-Authenticate` scope-challenge endpoint wiring; MCP `prompts`/`resources` auto-generation; dynamic runtime `tools/list_changed` / `subscriptions/listen` server push; replacing dev-time `@netscript/mcp` OpenAPI introspection (`#1126`/`#1139`).
- **Owner `0.1.0` constraint**: `0.1.0` does **NOT** land until **BOTH** `@orpc/*@2.0.0` GA **AND** Prisma ORM 8 stable + DB overhaul (`#313`) land.

### Contributor Path
1. Author contract with `.meta(routeMeta(...))`, `.meta(accessMeta(...))`, `.meta(mcpMeta({ enabled: true }))`.
2. Enable `.withMcp()` on `createService(...)` (or `mcp: {}` on `defineService(...)` / `createPluginService(...)`).
3. Verify exposed tools, annotations, authz, byte/progress caps, and cancellation via `@netscript/service/mcp` test helpers (`InMemoryTransport` / `ServiceApp.fetch`).
4. Wire AI agents via `netscript plugin ai mcp add --service <service> --path /api/mcp`.

---

## Chronological Log

### 2026-11-29 — Research & Re-baseline (`80c45587c`)
- Linked issue `#2712` via `link_issue`.
- Fast-forwarded `docs/rfc-orpc-v2-auto-mcp` to `origin/main` (`80c45587c`, including merged PR `#2711` RFC 0012 Stage 1b and PR `#2707` RFC 0013 S2).
- Checked `orchestrator_capabilities`: confirmed Codex (`gpt-6.2-sol`, `xhigh`) and Claude (`claude-fable-5-2`, `xhigh`) available for independent separate-session DESIGN-EVAL.
- Source-inspected `@orpc/mcp@2.0.0-beta.53`, `@orpc/contract@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`, `@modelcontextprotocol/server@2.3.1`, plus all NetScript contract/service/plugin/mcp/ai/telemetry seams.

### 2026-11-29 — Empirical Probe Execution (`probes/mcp-v2-probes.ts`)
Executed standalone (`--no-lock --no-config`, zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`) on Deno `2.9.8`:

| Probe | Verification Target | Result | Measured Key Findings |
|---|---|---|---|
| **M1** | Browser-safe `mcpMeta`, default-deny filter vs upstream default-allow, OpenAPI annotation delta, primitive/void/array IO shapes across `2025-11-25` & `2026-07-28`, collision detection | **PASS** (113 ms) | Upstream default-allow exposes 10/10 incl. `orders_internalReconcile` & `bypass_attempt`; NetScript filter exposes 5/10 and flags `orders.internalReconcile`; `GET`→`{readOnlyHint:true}`, `DELETE`→`{idempotentHint:true}` (no `destructiveHint`); non-object input wraps `{input}`; array output wraps `{result:[...]}` on `2025-11-25` and returns raw `[...]` on `2026-07-28`; collision throws `TypeError`. |
| **M2** | RFC 0012 procedure pipeline parity: auth-before-validation, unbranded/cross-service principal rejection, scope authz, `ORDER_LOCKED` defined error, quota enforcement, error masking, `maxResultBytes` cap | **PASS** (30 ms) | Unauth + invalid input → `UNAUTHORIZED` (not `BAD_REQUEST`); spoofed & cross-service brands rejected; missing scope → `FORBIDDEN`; raw uncaught error masked to `Internal Server Error` (no secret leak); raw output validation error masked to `Output validation failed` (no Zod issues/value leak); `maxResultBytes: 128` rejects 2 KiB payload with `TOOL_RESULT_TOO_LARGE`; also empirically re-confirmed v2 middleware deduplication removal (double-execution when attached to both leaf implementer and `impl.router`). |
| **M3** | HTTP dual-era (`2026-07-28` + `2025-11-25`), SSE `RequestPrincipalScope` premature-end failing-then-passing control, `request.clone()` legacy identity hazard, `server/discover`, Host/Origin DNS-rebinding `403` | **PASS** (64 ms) | Failing control proved naive Hono `finally { scope.end() }` kills `VerifiedPrincipalRecord` before SSE tool runs (`scope-ended-before-tool`); proved `createMcpHandler` clones `Request` on legacy `2025-11-25` (`legacySawOriginalRequestIdentity === false`); passing fix (stream-bound scope + `WeakMap<AuthInfo>`) achieved 1× authn per exchange (`pipelineFallbackAuthCalls === 0`, immediate brand deletion after stream end) on both `2026-07-28` SSE and `2025-11-25` stateless; `server/discover` returned `supportedVersions: ['2026-07-28']`; invalid Host & Origin returned `403`. |
| **M4** | `AsyncIteratorObject` progress notifications, empty-iterator trap, non-cooperative vs cooperative `SignalSyncHandlerPlugin` + `TimeoutHandlerPlugin`, `maxProgressEvents` cap, live `Deno.serve` HTTP SSE abort latency, `handler.close()` shutdown drain | **PASS** (199 ms) | Empty iterator with `outputSchema` fails `McpServer.validateToolOutput` (`no structured content was provided`); non-cooperative generator transport terminates in `85 ms` (`finally` deferred until inner await settles); cooperative generator aborts & runs `finally` in `84 ms`; infinite pub-sub iterator terminates at `maxProgressEvents: 3` with immediate `finally`; live `Deno.serve` HTTP SSE client disconnect propagates in **`1.3 ms`** (`--unstable-no-legacy-abort`, zero warning) / **`1.5 ms`** (default flags, with Deno legacy-abort warning) with `cleanupRan=true`; `handler.close()` aborts in-flight calls and rejects new calls. |
| **M5** | `_meta.traceparent` propagation into `@orpc/opentelemetry`, `mcp.*`/`gen_ai.*` semconv attributes, RFC 0012 ALS detachment, `@opentelemetry/api` peer check | **PASS** (5 ms) | `@orpc/opentelemetry@2.0.0-beta.53` hard-crashes on `@opentelemetry/api@1.9.1` (`export 'logs'` missing) and passes on `@opentelemetry/api@1.10.0`; `_meta.traceparent` (`4bf92f3577b34da6a3ce929d0e0e4736`) extracted cleanly; active span enriched with `mcp.method.name`, `gen_ai.operation.name: 'execute_tool'`, `gen_ai.tool.name: 'lookup_order'`, `netscript.rpc.transport: 'mcp'`, `rpc.method: 'orders.lookup'`; poisoned caller ALS detached (`observed.als === undefined`). |

Commands verified:
- `deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts` → exit `0`
- `deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts` → exit `0` (`5 passed | 0 failed`, `530ms`)
- `deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts` → exit `0` (`5 passed | 0 failed`, `430ms`)
- `git -c gc.auto=0 diff --stat origin/main -- packages/ plugins/ deno.json deno.lock` → empty (0 files modified)

### 2026-11-29 — RFC Drafting & Validation
- Authoring `rfcs/0000-orpc-v2-auto-mcp.md` and provenance artifacts (`supervisor.md`, `research.md`, `plan.md`, `worklog.md`, `context-pack.md`, `drift.md`).
- Next: run link check + consumer-agnostic audit, commit, open Draft PR (`Refs #2712`), and invoke separate-session DESIGN-EVAL (`gpt-6.2-sol` `xhigh`).
