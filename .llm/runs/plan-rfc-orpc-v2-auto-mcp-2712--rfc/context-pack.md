# Context Pack — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Focused packet for independent opposite-family architectural review (`claudeAgent` / `claude-fable-5-2` `xhigh`) and downstream slice implementers.

## Primary Artifacts
- RFC draft: `rfcs/0016-orpc-v2-auto-mcp.md`
- Empirical probes (standalone, zero lock/workspace edits):
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts` (`M1`–`M6`, `6 passed | 0 failed`)
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json`
- Run provenance:
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/supervisor.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/research.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/plan.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/drift.md`

## Baseline & Probed Package Versions
- Repo HEAD base: `origin/main` `0b400469f` (Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `zod@^4.6.7`, Accepted `RFC 0017` Fresh 3, Accepted `RFC 0019` Drizzle v1)
- Probed upstream versions (isolated via `--no-lock --no-config`, zero peer warnings):
  - `@orpc/contract@1.17.3` (v1 parity check)
  - `@orpc/mcp@2.0.0-beta.54`, `@orpc/server@2.0.0-beta.54`, `@orpc/contract@2.0.0-beta.54`, `@orpc/openapi@2.0.0-beta.54`, `@orpc/client@2.0.0-beta.54`, `@orpc/shared@2.0.0-beta.54`, `@orpc/opentelemetry@2.0.0-beta.54`
  - `@modelcontextprotocol/server@2.4.0` (`io.modelcontextprotocol/*` meta keys, `buildOAuthProtectedResourceMetadata`, `getOAuthProtectedResourceMetadataUrl`, `oauthMetadataResponse`, `bearerAuthChallengeResponse`, `requireScopes`, `McpServer.registerTool({ ..., scopeChallenge })`)
  - `jsr:@hono/hono@4.13.22` (real Hono CORS + middleware ordering)
  - `@opentelemetry/api@1.10.0` + `@opentelemetry/core@3.1.2` (`W3CTraceContextPropagator`, `W3CBaggagePropagator`, `CompositePropagator`) vs `@opentelemetry/api@1.9.1` (negative ESM load control)

## Ratified Decisions & Filed Upstream Issues
- **`D1=A`**: Row 5 authn-only `authentication: 'none'` binds `mcpAnonymousPaths` in `buildServiceProcedureAuthConfig` (`service-pipeline-wiring.ts`) and `enforceProcedureAuth` (`procedure-auth.ts`) with `0` authenticator calls.
- **`D2=A`**: Scoped MCP CORS preflight intersection in `service-cors.ts` (`isMcpPreflightTarget`) without affecting non-MCP routes.
- **`D3=B`**: Single end-to-end exchange deadline from HTTP body read (`504`) into `teardownGraceMs` hard shutdown; final `0.1.0` `B5` wire-cap enforcement gated on `https://github.com/middleapi/orpc/issues/2592` (companions: `https://github.com/modelcontextprotocol/typescript-sdk/issues/3276`, `https://github.com/middleapi/orpc/issues/2593`).
- **`D4=A`**: `@opentelemetry/core` `W3CTraceContextPropagator` + `W3CBaggagePropagator`, outer `routingInterceptors` async-iterator `onFinish` ending `SpanKind.SERVER` strictly post-drain, structural `ServiceMcpMount` (`prepareAndBind`), `S2` live catalog resolution strictly on `chore/orpc-v2-shadow`, and `ordersContract: ContractPolicyContract`.
- **`D5=B`**: OAuth 2.1 RFC 9728 metadata + `401`/`403` `insufficient_scope` + pure static `filterToolsForPrincipal` (`0` fallback authz calls) nested in `ServiceMcpOptions`; `@netscript/service/mcp` = `18 ≤ 20` (`7` runtime + `11` types), `+0` on `service/mod.ts`.

## Key Codebase Files Referenced (at `0b400469f`)
- `packages/contracts/src/domain/procedure-meta.ts`
- `packages/contracts/tests/procedure-meta-independence_test.ts`
- `packages/service/mod.ts`, `packages/service/deno.json`
- `packages/service/src/builder/{service-builder,service-builder-impl,service-pipeline-wiring,service-rpc,service-stream-proxy,stream-proxy-mount,service-listener}.ts`
- `packages/service/src/presets/define-service.ts`
- `packages/service/src/auth/{options,auth-middleware,scope-authorizer,contract/contract-policy,contract/contract-authorizer,contract/contract-procedure-index}.ts`
- `packages/service/src/middleware/{procedure-pipeline,procedure-auth,service-cors}.ts`
- `packages/service/src/runtime/{verified-principal,started-service,http-auth-edge-state,async-context-isolation}.ts`
- `packages/plugin/src/service/presentation/create-plugin-service.ts`
- `packages/telemetry/src/{attributes/genai,orpc/tracing-plugin}.ts`
- `packages/ai/src/mcp/{application/register-tools,adapters/streamable-http-transport}.ts`
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`

## Reproducible Verification Commands
```bash
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
deno check --no-lock --config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
timeout 30 deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
timeout 30 deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno task docs:links
git -c gc.auto=0 diff --exit-code origin/main...HEAD -- packages/ plugins/ deno.json deno.lock
```
