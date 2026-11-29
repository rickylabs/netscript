# Context Pack — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Focused packet for independent DESIGN-EVAL (Round 3) and downstream slice implementers.

## Primary Artifacts
- RFC draft: `rfcs/0000-orpc-v2-auto-mcp.md`
- Empirical probes (standalone, zero lock/workspace edits):
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json`
- Run provenance:
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/supervisor.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/research.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/plan.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/drift.md`

## Baseline & Pin Versions
- Repo HEAD base: `origin/main` `05c97a7ae` (merged into branch via `84652a507`; Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, `zod@^4.6.7`)
- Probed upstream versions (isolated via `--no-lock --no-config`):
  - `@orpc/contract@1.16.6` (v1 parity check)
  - `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/contract@2.0.0-beta.53`, `@orpc/openapi@2.0.0-beta.53`, `@orpc/client@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`
  - `@modelcontextprotocol/server@2.3.1`
  - `jsr:@hono/hono@4.13.22` (real Hono CORS + middleware ordering)
  - `@opentelemetry/api@1.10.0` (compatible peer) vs `@opentelemetry/api@1.9.1` (reproduced negative control)

## Key Codebase Files Referenced (at `80c45587c`)
- `packages/contracts/src/domain/procedure-meta.ts`
- `packages/contracts/tests/procedure-meta-independence_test.ts`
- `packages/service/mod.ts`, `packages/service/deno.json`
- `packages/service/src/builder/{service-builder,service-builder-impl,service-rpc,service-stream-proxy}.ts`
- `packages/service/src/presets/define-service.ts`
- `packages/service/src/auth/{options,auth-middleware,contract/contract-authorizer,contract/contract-procedure-index}.ts`
- `packages/service/src/middleware/{procedure-pipeline,procedure-auth,service-cors}.ts`
- `packages/service/src/runtime/{verified-principal,started-service,http-auth-edge-state,async-context-isolation}.ts`
- `packages/plugin/src/service/presentation/create-plugin-service.ts`
- `packages/mcp/deno.json`, `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts`
- `packages/telemetry/src/{attributes/genai,orpc/tracing-plugin}.ts`
- `packages/ai/src/mcp/{application/register-tools,adapters/streamable-http-transport}.ts`
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`

## Reproducible Verification Commands
```bash
deno lint --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
deno check --no-lock --config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/isolated-declarations.deno.json .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts
! deno info --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-meta-isolated-check.ts | grep -E "@orpc/server|@orpc/mcp|@orpc/openapi|@modelcontextprotocol"
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno task docs:links
git -c gc.auto=0 diff --stat origin/main -- packages/ plugins/ deno.json deno.lock
```
