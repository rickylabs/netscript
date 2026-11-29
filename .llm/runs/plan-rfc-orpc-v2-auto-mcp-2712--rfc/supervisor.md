# Supervisor — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

- **Run directory**: `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/`
- **Tracking issue**: https://github.com/rickylabs/netscript/issues/2712 (`rfc: oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)`)
- **Branch**: `docs/rfc-orpc-v2-auto-mcp`
- **Base commit (`origin/main`)**: `80c45587c` (includes merged PR #2711 / RFC 0012 Stage 1b, PR #2705 / RFC 0012 Stage 1a, PR #2703 / RFC 0011 S1, PR #2704 / RFC 0013 S1, PR #2707 / RFC 0013 S2; Deno `2.9.8`, `@orpc/*@^1.16.6`)
- **Primary deliverable**: `rfcs/0000-orpc-v2-auto-mcp.md` + standalone empirical probes (`probes/mcp-v2-probes.ts`) + harness provenance
- **Scope overlay**: `SCOPE-docs.md` (RFC / design-only; zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`)

## Model Routing & Lane Authority

- **Authoring / supervisor lane (owner-authorized override)**:
  - **Owner authorization (verbatim)**: *"Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Record this verbatim in `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/worklog.md`. Keep evaluator independence mandatory (separate-session evaluation on Codex `gpt-6.2-sol` `xhigh` or Claude `claude-fable-5-2` `xhigh`)."*
  - **Runtime identity**: `antigravity` / `gemini-4-neon` (`thought_level: xhigh`)
- **Independent separate-session DESIGN-EVAL lane (mandatory family separation)**:
  - **Selected evaluator**: `codex` / `gpt-6.2-sol` (`reasoningEffort: "xhigh"`) — or `claudeAgent` / `claude-fable-5-2` (`effort: "xhigh"`) via `delegate_task` in an isolated session (different vendor family from Google/Antigravity).
  - **Self-certification**: strictly forbidden.

## Companion RFCs & Dependencies

- **RFC 0011** (`rfcs/0011-in-process-service-link.md`, `#451`, PR `#2659`, S1 merged PR `#2703`): in-process Fetch link.
- **RFC 0012** (`rfcs/0012-orpc-router-client-pipeline.md`, `#2671`, PR `#2673`, Stage 1a merged PR `#2705`, Stage 1b merged PR `#2711`): oRPC-native procedure pipeline (`VerifiedPrincipalRecord`, `RequestPrincipalScope`, `ProcedureAuthorizerPort`, `withProcedureRateLimit`, `StartedService`, ALS root detachment).
- **RFC 0013** (`rfcs/0013-orpc-v2-readiness.md`, `#2672`, PR `#2674`, S1 merged PR `#2704`, S2 merged PR `#2707`, S3 open PR `#2709`): oRPC v2 readiness, browser-safe `defineMeta` helpers (`accessMeta`, `policyMeta`, `routeMeta`), `0.0.11` prep vs `chore/orpc-v2-shadow` vs `0.1.0` v2 GA cut-over.
- **MCP 2026 SDK v2 core migration**: Epic `#1698` (`#1699` `@modelcontextprotocol/server@2.3.x`, `#1701` Deno HTTP abort/cancellation, `#1702` client migration).
- **Dev-time OpenAPI→MCP introspection**: `#1126` (`#1123`, `#1137` summary/tag enrichment, `#1138`, F2-gated `#1139` `invoke_service_operation`).
- **Telemetry & AI**: `#248` (OTel GenAI/MCP semconv), `#950` (agent runtime & MCP tool governance), `#2581` / PR `#2590` (`plugins/ai` Aspire MCP service discovery).
- **Companion `0.0.11` oRPC v2 issues**: `#2713` (TanStack Query v2 SSR), `#2714` (SignalSync/Timeout/stream hygiene), `#2715`, `#2716`, `#2717`.
- **Owner `0.1.0` release gate**: `0.1.0` does **NOT** land until **BOTH** `@orpc/*@2.0.0` GA **AND** Prisma ORM 8 stable + NetScript DB overhaul (`#313`) land.

## Milestone & Phase Ledger

| Phase | Target | Status | Notes |
|---|---|---|---|
| Research & seam inventory | `docs/rfc-orpc-v2-auto-mcp` | Done | Re-baselined to `origin/main` `80c45587c` |
| Empirical probes (`probes/mcp-v2-probes.ts`) | `docs/rfc-orpc-v2-auto-mcp` | Done | 5/5 passed against `@orpc/mcp@2.0.0-beta.53` + `@modelcontextprotocol/server@2.3.1` on Deno `2.9.8` |
| RFC authoring (`rfcs/0000-orpc-v2-auto-mcp.md`) + provenance | `docs/rfc-orpc-v2-auto-mcp` | In progress | Consumer-agnostic, `Refs #2712` only |
| Draft PR + independent DESIGN-EVAL | GitHub PR -> `main` | Pending | Labels: `rfc`, `type:docs`, `area:*`, `status:plan-eval`, `ci:skip-e2e`, `ci:skip-scaffold` |
| Child implementation issue filing | GitHub issues (`Part of #2712`) | Pending | After DESIGN-EVAL PASS |
