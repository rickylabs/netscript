# Supervisor — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

- **Run directory**: `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/`
- **Tracking issue**: https://github.com/rickylabs/netscript/issues/2712 (`rfc: oRPC v2 native MCP tool exposure for NetScript services (@orpc/mcp)`)
- **Draft PR**: https://github.com/rickylabs/netscript/pull/2719 (`Refs #2712`)
- **Branch**: `docs/rfc-orpc-v2-auto-mcp`
- **Base commit (`origin/main`)**: `80c45587c` (Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`)
- **Primary deliverables**: `rfcs/0000-orpc-v2-auto-mcp.md`, `probes/mcp-v2-probes.ts`, `probes/mcp-meta-isolated-check.ts`, `probes/isolated-declarations.deno.json`, harness provenance
- **Scope overlay**: `SCOPE-docs.md` (zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`)

## Model Routing & Lane Authority

- **Authoring / supervisor lane (owner-authorized override)**:
  - `antigravity` / `gemini-4-neon` (`thought_level: xhigh`) — verbatim owner authorization recorded in `worklog.md`.
- **Independent separate-session DESIGN-EVAL lane (mandatory family separation)**:
  - **Round 1 (`5764b6d6e`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), thread `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r1-2712-5764b6d6e` → `CHANGES_REQUESTED` (`FAIL_PLAN`: `B1`–`B8`, `A1`–`A3`).
  - **Round 2**: New `delegate_task` on Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) against updated R2 commit SHA.
  - **Self-certification**: strictly forbidden.

## Milestone & Phase Ledger

| Phase | Target | Status | Notes |
|---|---|---|---|
| Research & seam inventory | `docs/rfc-orpc-v2-auto-mcp` | Done | Re-baselined to `origin/main` `80c45587c` |
| R1 Draft PR `#2719` + probes (`5764b6d6e`) | PR `#2719` | Done | 19/19 CI green; R1 DESIGN-EVAL returned `CHANGES_REQUESTED` (`B1`–`B8`, `A1`–`A3`) |
| R2 Remediation + expanded probes (real Hono, both Deno abort modes, `isolatedDeclarations`) | PR `#2719` | In progress | All `B1`–`B8` and `A1`–`A3` addressed & verified |
| Independent DESIGN-EVAL R2 | PR `#2719` | Pending | Fresh `delegate_task` on `gpt-6.2-sol` (`xhigh`) |
| Child implementation issue filing | GitHub issues (`Part of #2712`) | Pending | After DESIGN-EVAL PASS |
