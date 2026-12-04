# Worklog — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

## Owner Model Authorization (Verbatim)

> Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`).

---

## Design (Post-R3 Owner-Ratified `D1=A, D2=A, D3=B, D4=A, D5=B`, Baseline `0b400469f`)

### Public Surface (Zero F-5 Debt Growth Across All Existing Entrypoints)
1. **`@netscript/contracts/mcp` (Arch 1, new subpath, 7 symbols ≤ 20; `+0` on `contracts/mod.ts`)**:
   - Runtime (2): `mcpMeta`, `getMcpMeta`
   - Types (5): `NetScriptMcpMeta`, `NetScriptMcpToolAnnotations`, `NetScriptMcpIcon`, `NetScriptMcpProcedureCarrier`, `NetScriptMcpMetaPlugin`
   - Identical replace semantics across `0.0.11` and `0.1.0`; authoritative `projectAuthoritativeMcpRouter` seam guarantees `meta.mcp` wins over `mcp.tool(...)` in BOTH orders. Browser-safe (`isolatedDeclarations: true` + `deno info` `BROWSER_GRAPH_CLEAN_OK`).
2. **`@netscript/service` (`mod.ts`: `+0` exports — stays at 134!)**:
   - `ServiceBuilder.withMcp(mount: ServiceMcpMount)`, `DefineServiceOptions.mcp?: ServiceMcpMount`, `StartedService.mcp?: StartedMcpSurface` import pure types from `packages/service/src/mcp/types.ts` (exported publicly on `@netscript/service/mcp`), with `B7` structural validation/binding methods (`prepareAndBind`) mirroring `StreamProxyMount`. Disabled MCP loads `0` `@orpc/mcp` / `@modelcontextprotocol/server` modules.
3. **`@netscript/service/mcp` (Arch 4, new subpath, progressive `S3`: 11 → `S4b`: 13 → `S4c`: 18 ≤ 20)**:
   - Final Runtime (7): `createServiceMcpRegistrar`, `createNetScriptMcpFilter`, `ServiceMcpConfigError`, `MCP_DEFAULTS`, `MCP_ERROR_CODES`, `createMcpMount`, `createServiceMcpStdioServer(service: StartedService, options?)`.
   - Final Types (11): `ServiceMcpRegistrar`, `ServiceMcpAuthMode`, `ServiceMcpOptions` (nests `teardownGraceMs`, `filterToolsForPrincipal`, and `oauth` with `+0` extra exports), `ServiceMcpToolInfo`, `ServiceMcpFilterOptions`, `ServiceMcpErrorCode`, `ServiceMcpMount`, `StartedMcpSurface` (with `createInMemoryBridge(...)`), `ServiceMcpStdioOptions`, `ServiceMcpStdioHandle`, `ServiceMcpCredentialsFactory`.
4. **`@netscript/plugin` (`createPluginService`)**: optional `mcp?: ServiceMcpMount` binding canonical nested `router` only (`+0` exports).
5. **`@netscript/telemetry/mcp` (Arch 2, new subpath, 6 symbols ≤ 20; `+0` on `attributes.ts` & `orpc.ts`)**:
   - Runtime (2): `MCP_ATTRS` (S1), `createMcpTelemetryPlugin` (S5) using oRPC v2 `after: ['~tracing']` with outer `routingInterceptors` async-iterator `onFinish` ending explicit `SpanKind.SERVER` `mcp.tools/call` strictly post-drain, `@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator` (malformed `%` safe), and pull + cleanup ALS detachment.
   - Types (4): `McpAttrKey` (S1), `McpTelemetryPluginOptions`, `McpTraceParentResolution`, `McpTelemetrySpanContext` (S5).

### Commit Slices, Ratified Scope & Release Gate
- **Slices S0–S6**: all `≤ 11` files, concrete file lists, archetype gate commands (see `plan.md` §3 & RFC §10; `S4a` = 9 files with `service-pipeline-wiring.ts` + `procedure-auth.ts` `mcpAnonymousPaths`).
- **Ratified in `0.1.0` (`D1`–`D5`)**: Row 5 `mcpAnonymousPaths` (`D1=A`), MCP CORS preflight intersection (`D2=A`), single exchange deadline + `teardownGraceMs` + `middleapi/orpc#2592` close gate (`D3=B`), `@opentelemetry/core` propagators + streaming `onFinish` + `B7` `ServiceMcpMount` + `B8` `S2` shadow catalog check + `A1` `ContractPolicyContract` (`D4=A`), OAuth 2.1 RFC 9728 + `401`/`403` `insufficient_scope` + pure static `filterToolsForPrincipal` (`D5=B`).
- **Remaining deferrals**: `prompts`/`resources`, dynamic `tools/list_changed` & `subscriptions/listen` (`-32601`), replacing dev-time `@netscript/mcp`.
- **Release gate**: `0.1.0` does **NOT** land on `main` until **oRPC v2 GA + Drizzle v1 (`RFC 0019`) + Fresh 3 (`RFC 0017`)** land (and `B5` wire-cap enforcement closes on [middleapi/orpc#2592](https://github.com/middleapi/orpc/issues/2592)).

---

## Chronological Log

### 2026-11-29 — Round 1 (`5764b6d6e`) & DESIGN-EVAL R1 (`CHANGES_REQUESTED`)
- Opened Draft PR `#2719` (`Refs #2712`, HEAD `5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`, base `80c45587c`). 19/19 CI checks passed.
- Evaluator R1: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `FAIL_PLAN` (`CHANGES_REQUESTED`: `B1`–`B8`, `A1`–`A3`).

### 2026-11-29 — Round 2 (`6f4011aef`) & DESIGN-EVAL R2 (`CHANGES_REQUESTED`)
- Pushed `6f4011aef68b6e520f0d7bfa495a5d16dee378bc` to PR `#2719`. 18/18 CI checks passed.
- Evaluator R2: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`, `#issuecomment-7251415076`) → `FAIL_PLAN` (`CHANGES_REQUESTED`).

### 2026-11-29 / 2026-11-30 — Round 3 (`7243f3510`) & DESIGN-EVAL R3 (`FAIL_PLAN` `#issuecomment-7251667623`)
- Merged `05c97a7ae` (`84652a507`), fixed `B1`, `+0` on `service/mod.ts`, and `M1`–`M5`; pushed `7243f3510`.
- Round 3 evaluator returned `FAIL_PLAN` (`#issuecomment-7251667623`), surfacing follow-up gaps `B2` (Row 5 authn-only `authentication: 'none'`), `B3` (MCP CORS preflight intersection + body deadline), `B4` (`cancel()`/`teardownGraceMs` hard teardown + async factory shutdown window), `B5` (final wire cap post-`toCallToolResult`), `B6` (`@opentelemetry/core` real W3C propagators + outer async-iterator `onFinish`), `B7` (structural `ServiceMcpMount` seam), `B8` (`S2` live catalog resolution on `chore/orpc-v2-shadow`), `A1` (`ContractPolicyContract`), plus OAuth/companion-RFC alignment.

### 2026-12-04 — Post-R3 Rebase (`0b400469f`), Owner Ratification (`D1=A, D2=A, D3=B, D4=A, D5=B`), Upstream Issues, & `beta.54`/`2.4.0` Verification
- **Rebased cleanly** onto `origin/main` `0b400469f` (with Accepted `RFC 0017` Fresh 3 & `RFC 0019` Drizzle v1 replacing prior DB/web roadmap references).
- **Filed 3 non-duplicate upstream issues (`D3=B` / `D4=A`)**:
  - `https://github.com/middleapi/orpc/issues/2592` (`@orpc/mcp`: bounded result encoding & final post-`toCallToolResult` wire cap)
  - `https://github.com/modelcontextprotocol/typescript-sdk/issues/3276` (`@modelcontextprotocol/server`: `createMcpHandler.close()` vs in-flight `factory()`/`extensionsSettled()`)
  - `https://github.com/middleapi/orpc/issues/2593` (`@orpc/opentelemetry`: `@opentelemetry/api >=1.9.0` peer floor vs `@opentelemetry/instrumentation >=0.300.0`)
- **Applied all ratified decisions (`D1`–`D5`) across probes, `rfcs/0016-orpc-v2-auto-mcp.md`, and run artifacts (`@netscript/service/mcp`: `18 ≤ 20`, `7` runtime + `11` types; `+0` on all existing entrypoints)**:
  - Upgraded standalone probes to `@orpc/*@2.0.0-beta.54`, `@modelcontextprotocol/server@2.4.0`, `@opentelemetry/api@1.10.0`, `@opentelemetry/core@3.1.2` (zero peer warnings).
  - Verified empirical probes & browser isolation:
    - `deno lint --no-config` (`mcp-v2-probes.ts`, `mcp-meta-isolated-check.ts`): exit `0` (`Checked 2 files`).
    - `deno check --no-lock --config .../isolated-declarations.deno.json .../mcp-meta-isolated-check.ts` + `deno info`: PASS (`BROWSER_GRAPH_CLEAN_OK`).
    - `deno check --no-lock --no-config .../mcp-v2-probes.ts`: exit `0`.
    - `timeout 30 deno test --no-lock --no-config --unstable-no-legacy-abort -A .../mcp-v2-probes.ts`: exit `0` (`ok | 6 passed | 0 failed (411ms)`).
    - `timeout 30 deno test --no-lock --no-config -A .../mcp-v2-probes.ts`: exit `0` (`ok | 6 passed | 0 failed (415ms)`).
- Next: verify `docs:links` & clean workspace diff, commit & push (`--force-with-lease`), post `[PHASE: PLAN]` summary on `#2719`, and run independent opposite-family architectural review on `claudeAgent` / `claude-fable-5-2` (`xhigh`).
