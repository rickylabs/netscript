# Context Pack — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Focused packet for Hydrogen R1 remediation confirmation review (`antigravity` / `gemini-4-hydrogen` `xhigh`, Round 2 of max 3 after R1 `FAIL_PLAN` at `8cab9fcb2`) and downstream slice implementers.

## Primary Artifacts
- RFC draft: `rfcs/0016-orpc-v2-auto-mcp.md`
- Empirical probes (standalone, zero lock/workspace edits):
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts` (`M1`–`M6`, `6 passed | 0 failed` in both Deno abort modes, zero peer warnings)
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts` (`M7`, `installResultCaps` `registerTool` wrapper, `5 passed | 0 failed`)
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json`
- Run provenance:
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/supervisor.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/research.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/plan.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/drift.md`

## Baseline & Probed Package Versions
- Repo HEAD base: `origin/main` `0b400469f` (Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`, `@opentelemetry/core@^2.12.1` locked in `deno.lock`, `zod@^4.6.7`, Accepted `RFC 0017` Fresh 3, Accepted `RFC 0019` Drizzle v1)
- Probed upstream versions (isolated via `--no-lock --no-config`, zero peer warnings):
  - `@orpc/contract@1.17.3` (v1 parity check)
  - `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/contract@2.0.0-beta.54`, `@orpc/openapi@2.0.0-beta.54`, `@orpc/client@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`
  - `@modelcontextprotocol/server@2.4.0` (`io.modelcontextprotocol/*` meta keys, `buildOAuthProtectedResourceMetadata`, `getOAuthProtectedResourceMetadataUrl`, `oauthMetadataResponse`, `bearerAuthChallengeResponse`, `requireScopes`, `McpServer.registerTool({ ..., scopeChallenge })`)
  - `jsr:@hono/hono@4.13.22` (real Hono CORS + middleware ordering)
  - `@opentelemetry/instrumentation@0.223.2` + `@opentelemetry/api@1.9.1` + `@opentelemetry/core@2.12.1` (`W3CTraceContextPropagator`, `W3CBaggagePropagator`, `CompositePropagator`) — loads with zero peer warnings and handles malformed `%` baggage without `URIError`

## Ratified Decisions, Fable 5.2 Closures, & Upstream Issues
- **`D1=A`**: Row 5 authn-only `authentication: 'none'` binds MCP-ALS-scoped `isMcpAnonymousPath` (`isMcpExchangeForService`) in `buildServiceProcedureAuthConfig` (`service-pipeline-wiring.ts`) and `enforceProcedureAuth` (`procedure-auth.ts`) with `0` authenticator calls over MCP while non-MCP RPC/in-process callers on the exact same procedure path continue running normal authn.
- **`D2=A`**: Scoped MCP CORS preflight intersection in `service-cors.ts` (`isMcpPreflightTarget`) without affecting non-MCP routes.
- **`D3=B`**: Single combined end-to-end exchange deadline (`timeoutMs` admission/unary, rescheduling same timer to `exchangeStartedAt + streamingTimeoutMs` for streaming tools, remaining budget fed into `teardownGraceMs` hard shutdown; `504` ratified noting `408` HTTP convention); single-pass `output-guard.ts` (zero double-encoding); **amended 2026-12-05:** final `B5` caps via NetScript's `server.registerTool` wrapper (`installResultCaps`, Probe M7; one `JSON.stringify` per call), because upstream closed `https://github.com/middleapi/orpc/issues/2592` as not planned; `measureActualMcpRepresentation` in M2 is the reference byte formula. `https://github.com/modelcontextprotocol/typescript-sdk/issues/3276` is open and runtime-confirmed (S4c fence).
- **`D4=A`** (amended 2026-12-05): `@opentelemetry/core` on the OTel pins from [#2832](https://github.com/rickylabs/netscript/issues/2832) (upstream fixed `https://github.com/middleapi/orpc/issues/2593`; peers now `api >=1.10.0`, `instrumentation >=0.302.0`), outer `routingInterceptors` async-iterator `onFinish` ending `SpanKind.SERVER` strictly post-drain, sync/async `ServiceMcpMount` (`validateSync` + `bindRuntime` + Hono-injected `handleHttp`, non-HTTP `db` + explicit `context` or fail-closed `MCP_NON_HTTP_CONTEXT_REQUIRED`, adapting `StreamProxyMount`), `S2` live catalog resolution strictly on `chore/orpc-v2-shadow`, `packages/service/src/mcp/` capped at `11 ≤ 12` via `http/{handler,guards,exchange-auth}.ts`, S5 updates `docs/site/reference/telemetry/index.md` + `deno task docs:exports-drift` (`telemetry` `mode: 'complete'`), and `ordersContract: ContractPolicyContract` (`A1`).
- **`D5=B`**: OAuth 2.1 RFC 9728 metadata + `401`/`403` `insufficient_scope` + pure static `filterToolsForPrincipal` (`0` fallback authz calls) nested in `ServiceMcpOptions`; `@netscript/service/mcp` = `11 → 16 → 18 ≤ 20` (`7` runtime + `11` types, zero `private-type-ref` at S4b; structural `createServiceMcpStdioServer` keeps `./src/mcp/mod.ts` clean at S4c), `+0` on `service/mod.ts`, S1/S4b `arch-debt.md` single-EP `mod.ts` dispositions + `run-deno-doc-lint.ts` combined/standalone-`./src/mcp/mod.ts` gate.

## Key Codebase Files Referenced

- `.llm/harness/debt/arch-debt.md`
- `.llm/tools/run-deno-doc-lint.ts`
- `.llm/tools/docs/check-exports-drift.ts` (repo baseline)
- `packages/contracts/{deno.json,src/domain/procedure-meta.ts,tests/procedure-meta-independence_test.ts}`
- `packages/service/{mod.ts,deno.json,package.json}`
- `packages/service/src/types.ts` (`StartedService`, `RunningService`, `ContextFactory`, `DbContext`)
- `packages/service/src/builder/{service-builder,service-builder-impl,service-pipeline-wiring,service-rpc,service-stream-proxy,stream-proxy-mount,service-listener,service-shutdown}.ts`
- `packages/service/src/presets/define-service.ts`
- `packages/service/src/auth/{options,auth-middleware,scope-authorizer,contract/contract-policy,contract/contract-authorizer,contract/contract-procedure-index}.ts`
- `packages/service/src/middleware/{procedure-pipeline,procedure-auth,service-cors}.ts`
- `packages/service/src/runtime/{verified-principal,started-service,http-auth-edge-state,async-context-isolation}.ts`
- `packages/plugin/src/service/presentation/create-plugin-service.ts`
- `packages/telemetry/{deno.json,package.json,src/attributes/genai.ts,src/orpc/tracing-plugin.ts}`
- `packages/ai/src/mcp/{application/register-tools,adapters/streamable-http-transport}.ts`
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`
- `docs/site/{ai/mcp.md,services-sdk/services.md,reference/contracts/index.md,reference/telemetry/index.md,reference/service/index.md}`

## Reproducible Verification Commands
```bash
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
deno check --no-lock --config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
timeout 30 deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
timeout 30 deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-register-tool-cap-probe.ts
deno task docs:links
git -c gc.auto=0 diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock
```
