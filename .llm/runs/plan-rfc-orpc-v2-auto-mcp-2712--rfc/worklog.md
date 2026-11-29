# Worklog — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

---

## Design (Updated Post-R1 DESIGN-EVAL)

### Public Surface (F-5 Compliant Subpaths, Zero Vendor Leakage)
1. **`@netscript/contracts/mcp` (Layer 1, new subpath, 7 total symbols ≤ 20; `+0` on `contracts/mod.ts`)**:
   - Runtime (2): `mcpMeta`, `getMcpMeta`
   - Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`
   - `packages/contracts/src/domain/procedure-meta.ts` adds optional `readonly mcp?: NetScriptMcpMeta` on existing `NetScriptProcedureMeta` (`+0` exports).
   - Identical **replace semantics** on both `0.0.11` (plain object `{ mcp }`) and `0.1.0` (`MetaPlugin` dual-writing `meta.mcp` + all 6 fields of `meta['~mcp/tool']`, deleting `~mcp/tool` on `enabled: false`). Browser-safe, zero `@orpc/mcp`/`@orpc/server`/`@modelcontextprotocol/server` deps.
2. **`@netscript/service` (Layer 4, root `mod.ts`: `+2` structural types, `+0` runtime exports)**:
   - `ServiceBuilder.withMcp(mount: ServiceMcpMount)`
   - `DefineServiceOptions.mcp?: ServiceMcpMount`
   - `StartedService.mcp?: StartedMcpSurface`
   - Root type additions (mirroring RFC 0009 `StreamProxyMount`): `ServiceMcpMount`, `StartedMcpSurface` (existing `mod.ts` baseline `134` symbols under doctrine `Refactor` verdict).
   - Disabled MCP loads **0** `@orpc/mcp` or `@modelcontextprotocol/server` modules.
3. **`@netscript/service/mcp` (Layer 4, new subpath, 17 total symbols ≤ 20)**:
   - Runtime (7): `createMcpMount`, `createServiceMcpStdioServer(service: StartedService, options?)`, `createServiceMcpInMemoryBridge(service: StartedService, options?)`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`
   - Types (10): `ServiceMcpMount`, `ServiceMcpOptions`, `ServiceMcpAuthMode`, `ServiceMcpToolInfo`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpCredentialsFactory`
4. **`@netscript/plugin` (`createPluginService`)**:
   - Accepts optional `mcp?: ServiceMcpMount` (default omitted/disabled), binding exclusively to canonical nested `router` (never flat `rpcRouter`).
5. **`@netscript/telemetry/mcp` (Layer 2, new subpath, 6 total symbols ≤ 20; `+0` on `attributes.ts` & `orpc.ts`)**:
   - Runtime (2): `MCP_ATTRS`, `createMcpTelemetryPlugin`
   - Types (4): `McpAttrKey`, `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext`

### Domain Vocabulary & Ports
- **Fail-closed MCP opt-in**: exposed iff `mcpMeta({ enabled: true })` AND passes the 6-row authorizer admission matrix (`audience !== 'internal'`, `authentication !== 'optional'`, not deprecated unless opted in, policy coverage under bound compiler).
- **Mount-level deferral (`runWithHttpMcpDeferred`)**: distinct from `HTTP_AUTHZ_VERIFIED_SERVICES` so RFC 0012's `procedure-auth.ts:144-155` HTTP fast paths never bypass per-tool authorization.
- **Exchange-Scoped Principal Handoff**: `RequestPrincipalScope` ownership transferred from Hono `createAuthnMiddleware` to SSE wrapper, keyed via module-private `WeakMap<AuthInfo, VerifiedExchangeState>` across `handler.fetch(req, { authInfo })`, settled strictly once (`settleExchange()`).
- **Unified Exchange Registry (`activeExchanges`)**: NetScript-owned tracking + admission fence + post-`register()` async-factory fence + SSE `tracker.enterCall()` across all 4 transports (`2026-07-28`, `2025-11-25`, stdio, in-process) under both `start()` and `serve()`.
- **Bounded Representations**: `maxResultBytes` (64 KiB JSON text + 12 B `2025` reserve; error `data` truncation), `maxProgressEventBytes` (16 KiB), `maxExchangeProgressBytes` (256 KiB), `maxProgressEvents` (256, counted even without `progressToken`), separate binary budget (`allowBinaryResults: false` default / `maxBinaryBytes: 256 KiB` raw aggregate when enabled), `TOOL_EMPTY_STREAM_RESULT`.

### Commit Slices & Deferred Scope
- **Slices S0, S1, S2, S3, S4a, S4b, S4c, S5, S6**: max ≤ 11 files per slice (see `plan.md` §4 & RFC §10).
- **Deferred (safe-to-defer)**: OAuth 2.1 RFC 9728 Protected Resource Metadata / `insufficient_scope` challenges; MCP `prompts`/`resources`; dynamic `tools/list_changed` & `subscriptions/listen` (`-32601` disabled); replacing dev-time `@netscript/mcp` (`#1126`/`#1139`).
- **Owner `0.1.0` constraint**: `0.1.0` does **NOT** land until **BOTH** `@orpc/*@2.0.0` GA **AND** Prisma ORM 8 stable + DB overhaul (`#313`) land.

---

## Chronological Log

### 2026-11-29 — Research, R1 Empirical Probes, & Draft PR #2719 (`5764b6d6e`)
- Linked `#2712`; re-baselined `docs/rfc-orpc-v2-auto-mcp` onto `origin/main` `80c45587c`.
- Authored initial RFC draft + probes (5/5 passing) and opened Draft PR `#2719` (`Refs #2712`, commit `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`). All 19 CI checks passed.

### 2026-11-29 — Independent Separate-Session DESIGN-EVAL Round 1 (`FAIL_PLAN` / `CHANGES_REQUESTED`)
- **Evaluator identity**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), separate child session `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r1-2712-5764b6d6e`.
- **Evaluated HEAD**: `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417` (PR `#2719`).
- **Independent checks verified by evaluator**: 6/6 passed (`git rev-parse`, empty workspace diff, probe lint/check/test in both Deno abort modes, `docs:links`).
- **Findings received**: 8 blocking findings (`B1`–`B8`) + 3 advisories (`A1`–`A3`):
  - `B1`: Lock v1/v2 `mcpMeta` replace semantics, full `icons`/`_meta` dual-write, `mcp.tool` precedence, `isolatedDeclarations`, browser graph.
  - `B2`: Bind to single policy-wrapped canonical nested router; prevent `httpAuthzVerified` fast-path bypass (`procedure-auth.ts:144-155`); 6-row authorizer admission matrix; synchronous `build()` vs lazy `start()`/first admission.
  - `B3`: Complete HTTP method/era/auth matrix (`OPTIONS` CORS, `GET`/`DELETE` `405`, legacy batch `400`, `subscriptions/listen` `-32601`); pre-authenticator cookie-sink check BEFORE `authenticate()`; fail-closed prod `Host`; exact port-aware `Origin` + Hono CORS.
  - `B4`: NetScript-owned unified shutdown & `tracker.enterCall()` across modern `2026`, legacy `2025`, async-factory stragglers, stdio, in-process under `start()` & `serve()`; non-cooperative unary timeout race; real Hono + `Deno.serve` delayed SSE in both Deno abort modes (`#1701`).
  - `B5`: Bound actual `OpenAPIJsonSerializer` representations (`Date`, `BigInt`, cyclic, nested `Blob`, chunked `ReadableStream`, oversized error `data` truncation, `maxProgressEvents` without `progressToken`, reconciled 64 KiB JSON vs 256 KiB binary, audience specification).
  - `B6`: Pre-span `routingInterceptors` trace-parent resolution (`_meta.traceparent` vs HTTP fallback vs malformed + baggage scrub), per-pull ALS detachment, `#248` client/server span ownership, reproduced `1.9.1` peer-crash negative control.
  - `B7`: F-5 symbol audit (`≤ 20` on new subpaths `@netscript/contracts/mcp`, `@netscript/service/mcp`, `@netscript/telemetry/mcp`; `+0` on `contracts/mod.ts`, `telemetry/attributes.ts`, `telemetry/orpc.ts`; `+2` structural types / `+0` runtime on `service/mod.ts` via `ServiceMcpMount`); unified `createServiceMcpStdioServer(service: StartedService, options?)`.
  - `B8`: Executable file-bounded slices (`S0`, `S1`, `S2`, `S3`, `S4a`, `S4b`, `S4c`, `S5`, `S6`, all `≤ 11` files) with exact files, archetype gates, negative controls, live shadow beta/RC lane, and `#1137` clarified as non-blocking optional enrichment.
  - `A1`–`A3`: Fix Guide signatures (`withAuthz({ authorizer })`, flat `withProcedureRateLimit`, `auth: { authn, authz }`, Aspire `--auth`), doctrine placeholder `orders.acme.example`, client-dependent `destructiveHint` consent, `icons`/`_meta` URI/privacy rules, evaluator provenance.

### 2026-11-29 — Round 2 Remediation & Expanded Empirical Probes
- Fixed all 8 blocking findings (`B1`–`B8`) and all 3 advisories (`A1`–`A3`) across `rfcs/0000-orpc-v2-auto-mcp.md`, `probes/mcp-v2-probes.ts`, `probes/mcp-meta-isolated-check.ts`, `probes/isolated-declarations.deno.json`, and all harness provenance docs.
- Reproduced `@opentelemetry/api@1.9.1` peer-crash negative control directly (`deno eval --no-lock --no-config`):
  - Output: `peer @opentelemetry/api@>=1.10.0 <1.11.0: resolved to 1.9.1` + `EXPECTED_PEER_CRASH: The requested module '@opentelemetry/api' does not provide an export named 'logs' at .../@opentelemetry/instrumentation/0.301.2/dist/autoLoader.mjs:2:10`.
- Verified expanded empirical probe suite:
  - `deno lint --no-config` (`mcp-v2-probes.ts` + `mcp-meta-isolated-check.ts`) → PASS (`0` issues)
  - `deno check --no-lock --config .../isolated-declarations.deno.json .../mcp-meta-isolated-check.ts` → PASS (`strict: true`, `isolatedDeclarations: true`, `lib: ["esnext", "dom"]`)
  - `deno info --no-lock --no-config .../mcp-meta-isolated-check.ts` → `BROWSER_GRAPH_CLEAN_OK` (`0` `@orpc/server`, `@orpc/mcp`, `@orpc/openapi`, or `@modelcontextprotocol/*` modules)
  - `deno check --no-lock --no-config .../mcp-v2-probes.ts` → PASS
  - `deno test --no-lock --no-config --unstable-no-legacy-abort -A .../mcp-v2-probes.ts` → PASS (`5 passed | 0 failed`, `275ms`, live SSE cancel `0.6ms`, zero warnings)
  - `deno test --no-lock --no-config -A .../mcp-v2-probes.ts` → PASS (`5 passed | 0 failed`, `282ms`, live SSE cancel `0.4ms`, delayed SSE `scopeEndCount === 1`)
  - Next: run `deno task docs:links`, commit & push R2, and launch a **new** independent DESIGN-EVAL R2 `delegate_task` on Codex `gpt-6.2-sol` (`xhigh`).
