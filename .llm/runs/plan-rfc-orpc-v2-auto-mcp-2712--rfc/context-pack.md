# Context Pack — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

Focused packet for independent DESIGN-EVAL and downstream slice implementers.

## Primary Artifacts
- RFC draft: `rfcs/0000-orpc-v2-auto-mcp.md`
- Empirical probes (standalone, zero lock/workspace edits): `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts`
- Run provenance:
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/supervisor.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/research.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/plan.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`
  - `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/drift.md`

## Baseline & Pin Versions
- Repo HEAD base: `origin/main` `80c45587c` (Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`, `zod@^4.6.7`)
- Probed upstream versions (isolated via `--no-lock --no-config`):
  - `@orpc/mcp@2.0.0-beta.53`, `@orpc/server@2.0.0-beta.53`, `@orpc/contract@2.0.0-beta.53`, `@orpc/openapi@2.0.0-beta.53`, `@orpc/client@2.0.0-beta.53`, `@orpc/opentelemetry@2.0.0-beta.53`
  - `@modelcontextprotocol/server@2.3.1`
  - `@opentelemetry/api@1.10.0` (required by `@orpc/opentelemetry@2.0.0-beta.53` → `@opentelemetry/instrumentation@0.301.2`)

## Key Codebase Files Referenced (at `80c45587c`)
- `packages/contracts/src/domain/procedure-meta.ts`
- `packages/contracts/tests/procedure-meta-independence_test.ts`
- `packages/service/mod.ts`, `packages/service/deno.json`
- `packages/service/src/builder/{service-builder,service-builder-impl,service-rpc,service-stream-proxy}.ts`
- `packages/service/src/presets/define-service.ts`
- `packages/service/src/auth/{auth-middleware,contract/contract-authorizer,contract/contract-procedure-index}.ts`
- `packages/service/src/middleware/procedure-pipeline.ts`
- `packages/service/src/runtime/{verified-principal,started-service,async-context-isolation}.ts`
- `packages/plugin/src/service/presentation/create-plugin-service.ts`
- `packages/mcp/src/application/runner/mcp-server.ts`
- `packages/mcp/src/application/flows/{list-api-services,list-service-operations,get-operation-schema}-flow.ts`
- `packages/telemetry/src/{attributes/genai,orpc/tracing-plugin}.ts`
- `packages/ai/src/mcp/{application/register-tools,adapters/streamable-http-transport}.ts`
- `plugins/ai/src/adapter/resources/mcp-server/mcp-server.ts`
- `plugins/ai/src/cli/mcp-discovery-runtime.test.ts`

## Companion RFCs & Issues
- Companion RFCs: `rfcs/0011-in-process-service-link.md` (`#451`), `rfcs/0012-orpc-router-client-pipeline.md` (`#2671`), `rfcs/0013-orpc-v2-readiness.md` (`#2672`)
- Tracking issue: `#2712`
- Related issues: `#1126` (`#1137`, `#1139`), `#1698` (`#1699`, `#1701`, `#1702`), `#248`, `#950`, `#2581` (PR `#2590`), `#2713`, `#2714`, `#313`

## Reproducible Probe Commands
```bash
deno check --no-lock --no-config .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno test --no-lock --no-config --unstable-no-legacy-abort -A .llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/probes/mcp-v2-probes.ts
deno run --no-lock --allow-read .llm/tools/validation/check-internal-doc-links.ts --root rfcs/0000-orpc-v2-auto-mcp.md --pretty
```
