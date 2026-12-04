# Supervisor — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

- **Run directory**: `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/`
- **Tracking issue**: https://github.com/rickylabs/netscript/issues/2712
- **Draft PR**: https://github.com/rickylabs/netscript/pull/2719 (`Refs #2712`)
- **Branch**: `docs/rfc-orpc-v2-auto-mcp`
- **Primary Deliverable**: `rfcs/0016-orpc-v2-auto-mcp.md`
- **Base commit (`origin/main`)**: `0b400469f` (Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`, `@opentelemetry/core@^2.12.1` locked in `deno.lock`, Accepted `RFC 0017` Fresh 3, Accepted `RFC 0019` Drizzle v1)
- **Workload tier**: `complex` (owner-ratified `D1=A, D2=A, D3=B, D4=A, D5=B`; Fable 5.2 Round 1 remediated; confirmation review on `antigravity` / `gemini-4-hydrogen` `xhigh`)
- **Scope overlay**: `SCOPE-docs.md` (10 files total in PR `#2719`; zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`)

## Model Routing & Lane Authority

- **Authoring / supervisor lane**: Antigravity Orchestrator (`D1`–`D5` ratification updates & Fable 5.2 R1 remediations on `0b400469f` + `@orpc/*@2.0.0-beta.54` + `@modelcontextprotocol/server@2.4.0` + locked OTel 2.x `@opentelemetry/core@2.12.1` / `@opentelemetry/api@1.9.1` / `@opentelemetry/instrumentation@0.223.2`). Prior Round 1–3 Antigravity Neon (`gemini-4-neon`) override preserved verbatim in `worklog.md`.
- **Independent DESIGN-EVAL / Architectural Review lane (mandatory opposite-family separation)**:
  - **Round 1 (`5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `CHANGES_REQUESTED` (`FAIL_PLAN`).
  - **Round 2 (`6f4011aef68b6e520f0d7bfa495a5d16dee378bc`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `CHANGES_REQUESTED` (`FAIL_PLAN`, `#issuecomment-7251415076`).
  - **Round 3 (`7243f3510`)**: Independent evaluator → `FAIL_PLAN` (`B2`–`B8`, `A1`, `#issuecomment-7251667623`).
  - **Post-R3 Owner Ratification (`ff51b1b39042502584aeaf6edee22e0f1017b24f`) First-Pass Architectural Review**: Claude `claudeAgent` / `claude-fable-5-2` (`effort: xhigh`, because Codex `gpt-6.2-astra` hit usage quota until Dec 10) → `FAIL_PLAN` (6 blockings + 6 advisories).
  - **Fable 5.2 R1 Remediation Confirmation Review (Round 1 of max 3)**: `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`).

## Upstream Issues Filed (`D3=B` & `D4=A`)

- `https://github.com/middleapi/orpc/issues/2592` — `@orpc/mcp`: bounded result encoding & final wire cap (`B5` hard `0.1.0` `main` merge blocker for S3)
- `https://github.com/modelcontextprotocol/typescript-sdk/issues/3276` — `@modelcontextprotocol/server`: `createMcpHandler.close()` vs in-flight `factory()`/`extensionsSettled()`
- `https://github.com/middleapi/orpc/issues/2593` — `@orpc/opentelemetry`: `@opentelemetry/api >=1.9.0` peer floor vs unpinned `@opentelemetry/instrumentation >=0.203.0` resolving `0.302.0`

## Milestone & Phase Ledger

| Phase | Target | Status | Notes |
|---|---|---|---|
| R1–R3 Draft PR `#2719` (`5764b6d6e`, `6f4011aef`, `7243f3510`) | PR `#2719` | Done | Iterated through R3 (`B2`–`B8`, `A1`) |
| Post-R3 Ratification Rewrite + Rebase (`0b400469f`, `ff51b1b39`) | PR `#2719` | Done | `D1=A..D5=B` ratified; 3 upstream issues filed; Fable 5.2 `xhigh` returned `FAIL_PLAN` |
| Fable 5.2 R1 Remediation & Confirmation (`gemini-4-hydrogen` `xhigh`) | PR `#2719` | In progress | All 6 blockings + 6 advisories closed (`11→16→18`, OTel 2.x, combined deadline, `#2592` hard merge blocker, sync/async `ServiceMcpMount` + `db`/`withContext`, MCP-ALS `mcpAnonymousPaths`, zero F-16 growth, exact S0–S6 inventories); `6/6` probes passing |
| Child implementation issue filing | GitHub issues (`Part of #2712`) | Pending | After RFC acceptance |
