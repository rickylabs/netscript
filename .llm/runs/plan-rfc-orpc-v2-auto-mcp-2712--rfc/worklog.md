# Worklog — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

---

## Design (Updated Post-R2 DESIGN-EVAL, Baseline `05c97a7ae`)

### Public Surface (Zero F-5 Debt Growth Across All Existing Entrypoints)
1. **`@netscript/contracts/mcp` (Arch 1, new subpath, 7 symbols ≤ 20; `+0` on `contracts/mod.ts`)**:
   - Runtime (2): `mcpMeta`, `getMcpMeta`
   - Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`
   - Identical replace semantics across `0.0.11` and `0.1.0`; authoritative `projectAuthoritativeMcpRouter` seam guarantees `meta.mcp` wins over `mcp.tool(...)` in BOTH orders. Browser-safe (`isolatedDeclarations: true` + `deno info` clean).
2. **`@netscript/service` (`mod.ts`: `+0` exports — stays at 134!)**:
   - `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, `StartedService.mcp?: StartedMcpSurface` import pure types from `packages/service/src/mcp/types.ts` (exported publicly on `@netscript/service/mcp`).
   - Verified empirically to pass full-export-map `deno doc --lint` (`run-deno-doc-lint.ts`) AND `deno publish --dry-run` with exit `0`; disabled MCP loads `0` `@orpc/mcp` / `@modelcontextprotocol/server` modules.
3. **`@netscript/service/mcp` (Arch 4, new subpath, progressive `S3`: 11 → `S4b`: 13 → `S4c`: 17 ≤ 20)**:
   - Final Runtime (7): `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, `createMcpMount`, `createServiceMcpStdioServer(service: StartedService, options?)`.
   - Final Types (10): `ServiceMcpAuthMode`, `ServiceMcpOptions`, `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpMount`, `StartedMcpSurface`, `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpCredentialsFactory` (in-memory bridge exposed via `StartedMcpSurface.createInMemoryBridge(...)`).
4. **`@netscript/plugin` (`createPluginService`)**: optional `mcp?: ServiceMcpMount` binding canonical nested `router` only (`+0` exports).
5. **`@netscript/telemetry/mcp` (Arch 2, new subpath, 6 symbols ≤ 20; `+0` on `attributes.ts` & `orpc.ts`)**:
   - Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5) using oRPC v2 `after: ['~tracing']` to open explicit `SpanKind.SERVER` `mcp.tools/call` parenting `SpanKind.INTERNAL` oRPC child spans, with real W3C `Baggage` allowlisting on BOTH `_meta` & HTTP fallback and pull + `finally` cleanup ALS detachment.
   - Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5).

### Commit Slices & Deferred Scope
- **Slices S0–S6 (`S0, S1, S2, S3, S4a, S4b, S4c, S5, S6`)**: all `≤ 11` files, concrete file lists, archetype gate commands (see `plan.md` §3 & RFC §10).
- **Deferred (safe-to-defer)**: OAuth 2.1 RFC 9728 Protected Resource Metadata / `insufficient_scope` challenges; dynamic `filterToolsForPrincipal`; `prompts`/`resources`; dynamic `tools/list_changed` & `subscriptions/listen` (`-32601` disabled); replacing dev-time `@netscript/mcp` (`#1126`/`#1139`).
- **Release gate**: `0.1.0` does **NOT** land until **BOTH** `@orpc/*@2.0.0` GA **AND** Prisma ORM 8 stable + DB overhaul (`#313`) land.

---

## Chronological Log

### 2026-11-29 — Round 1 (`5764b6d6e`) & DESIGN-EVAL R1 (`CHANGES_REQUESTED`)
- Opened Draft PR `#2719` (`Refs #2712`, HEAD `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`, base `80c45587c`). 19/19 CI checks passed.
- **Evaluator R1 identity**: Tier `complex` (owner-authorized Neon authoring override); Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), session `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r1-2712-5764b6d6e`, HEAD `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417` → `FAIL_PLAN` (`CHANGES_REQUESTED`: `B1`–`B8`, `A1`–`A3`).

### 2026-11-29 — Round 2 (`6f4011aef`) & DESIGN-EVAL R2 (`CHANGES_REQUESTED`)
- Pushed `6f4011aef68b6e520f0d7bfa495a5d16dee378bc` to PR `#2719`. 18/18 CI checks passed.
- **Evaluator R2 identity**: Tier `complex`; Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), session `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r2-2712-6f4011aef`, HEAD `6f4011aef68b6e520f0d7bfa495a5d16dee378bc` → `FAIL_PLAN` (`CHANGES_REQUESTED`, PR comment `#issuecomment-7251415076`).
- **Protocol deviation recorded (A3)**: T3 orchestration instructions strictly require launching a new `delegate_task` for every re-check (never `t3_thread_send` to a finished delegate), overriding `plan-protocol.md`'s same-session re-steer rule. Recorded explicitly in `drift.md` (D-13) and here.
- **Adversarial counter-probes surfaced in R2**:
  - `B1`: reverse order `mcpMeta` then `mcp.tool` overrode registered tool name (`upstream_name`).
  - `B2`: `procedure-auth.ts:339-417` rejects non-contract authz when `httpAuthzVerified` is off, has no overlay procedure-fallback branch, and requires `policyKnownInContract` for strict fallback.
  - `B3`: M3 read `req.clone().json()` ahead of `maxRequestBodySize`, lacked `per-procedure` / denied-CORS / custom-mount / direct-`build().fetch()` Host tests, and needed `#2709`'s `05c97a7ae` `service-cors.ts` refresh.
  - `B4`: stalled binary `ReadableStream` ignored 30 ms deadline (`locked === true`, `0` cancels); `serve()` uses `service-listener.ts` separately from `start()`; M4 lacked pending-factory and stdio/session shutdown.
  - `B5`: `inspectAndMeasureBinary` shallow-copied `state.binaryBytes` across sibling Blobs (`24+24=48` passed 32 B cap); error-without-`data` bypassed truncation (1,073 B); escaped 512 B JSON expanded to 1,731 B on wire.
  - `B6`: `@orpc/opentelemetry` `startSpan` passes `options = undefined` (`SpanKind.INTERNAL`); `sortPlugins` uses `before`/`after` (not numeric `order`); M5 needed real W3C `Baggage` filtering + `parentSpanId` + `finally` cleanup ALS isolation.
  - `B7`: `service/mod.ts` grew 134 → 136 without F-5 allowance; needed `+0` delta & locked structural types.
  - `B8` + `A1`: S0 file count 10 (not 9), concrete paths in S2/S6, progressive S3/S4b/S4c export map, `deno.lock` in S5, `service-listener.ts`/`service-shutdown.ts` in S4c, archetype gate commands, and Guide prerequisite labels.

### 2026-11-29 — Round 3 Remediation & Full Counter-Probe Verification (Baseline `05c97a7ae`)
- Merged `origin/main` `05c97a7ae` (PR `#2709`) cleanly into `docs/rfc-orpc-v2-auto-mcp` (merge commit `84652a507`).
- Resolved **100% of R2 B1–B8, A1, and A3**:
  - Verified `+0` delta on `packages/service/mod.ts` (`types.ts` via `import type` + `./mcp` re-export): `deno doc --lint mod.ts mcp.ts` → exit `0`, `deno publish --dry-run` → exit `0`.
  - Verified `probes/mcp-v2-probes.ts` & `probes/mcp-meta-isolated-check.ts`:
    - `deno lint --no-config` → PASS (`0` issues)
    - `deno check --no-lock --config .../isolated-declarations.deno.json .../mcp-meta-isolated-check.ts` → PASS (`BROWSER_GRAPH_CLEAN_OK`)
    - `deno check --no-lock --no-config .../mcp-v2-probes.ts` → PASS
    - `deno test --no-lock --no-config --unstable-no-legacy-abort -A .../mcp-v2-probes.ts` → PASS (`5 passed | 0 failed`, `331ms`, zero warnings)
    - `deno test --no-lock --no-config -A .../mcp-v2-probes.ts` → PASS (`5 passed | 0 failed`, `274ms`, both delayed SSE & disconnect `scopeEndCount === 1`)
- Next: verify `deno task docs:links` and zero workspace edits, commit & push Round 3, and launch independent DESIGN-EVAL Round 3 (`complex` tier allows 3 cycles; owner prompt explicitly directs *"iterate until PASS"*).
