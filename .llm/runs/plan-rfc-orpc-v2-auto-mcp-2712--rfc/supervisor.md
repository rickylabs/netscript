# Supervisor — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

- **Run directory**: `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/`
- **Tracking issue**: https://github.com/rickylabs/netscript/issues/2712
- **Draft PR**: https://github.com/rickylabs/netscript/pull/2719 (`Refs #2712`)
- **Branch**: `docs/rfc-orpc-v2-auto-mcp`
- **Primary Deliverable**: `rfcs/0016-orpc-v2-auto-mcp.md`
- **Base commit (`origin/main`)**: `0b400469f` (Deno `2.9.8`, `@orpc/*@^1.17.3`, `@opentelemetry/api@^1.9.1`, `@opentelemetry/instrumentation@0.223.2`, `@opentelemetry/core@^2.12.1` locked in `deno.lock`, Accepted `RFC 0017` Fresh 3, Accepted `RFC 0019` Drizzle v1)
- **Workload tier**: `complex` (owner-ratified `D1=A, D2=A, D3=B, D4=A, D5=B`; Fable 5.2 R1 & Hydrogen R1 remediated; confirmation R2 of max 3 on `antigravity` / `gemini-4-hydrogen` `xhigh`)
- **Scope overlay**: `SCOPE-docs.md` (11 files total in PR `#2719`; zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`)

## Model Routing & Lane Authority

- **Authoring / supervisor lane**: Antigravity Orchestrator (`D1`–`D5` ratification updates & Fable 5.2 R1 remediations on `0b400469f` + `@orpc/*@2.0.0-beta.54` + `@modelcontextprotocol/server@2.4.0` + locked OTel 2.x `@opentelemetry/core@2.12.1` / `@opentelemetry/api@1.9.1` / `@opentelemetry/instrumentation@0.223.2`). Prior Round 1–3 Antigravity Neon (`gemini-4-neon`) override preserved verbatim in `worklog.md`.
- **Independent DESIGN-EVAL / Architectural Review lane (mandatory opposite-family separation)**:
  - **Round 1 (`5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `CHANGES_REQUESTED` (`FAIL_PLAN`).
  - **Round 2 (`6f4011aef68b6e520f0d7bfa495a5d16dee378bc`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) → `CHANGES_REQUESTED` (`FAIL_PLAN`, `#issuecomment-7251415076`).
  - **Round 3 (`7243f3510`)**: Independent evaluator → `FAIL_PLAN` (`B2`–`B8`, `A1`, `#issuecomment-7251667623`).
  - **Post-R3 Owner Ratification (`ff51b1b39042502584aeaf6edee22e0f1017b24f`) First-Pass Architectural Review**: Claude `claudeAgent` / `claude-fable-5-2` (`effort: xhigh`, because Codex `gpt-6.2-astra` hit usage quota until Dec 10) → `FAIL_PLAN` (6 blockings + 6 advisories).
  - **Fable 5.2 R1 Remediation Confirmation Review (Round 1 of max 3, `8cab9fcb22a4c978543cf05645e0e7dd6ea1dd4f`)**: `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`) → `FAIL_PLAN` (3 mechanical slice-gate / F-16 items).
  - **Hydrogen R1 Remediation Confirmation Review (Round 2 of max 3)**: `antigravity` / `gemini-4-hydrogen` (`thought_level: xhigh`).

## Upstream Issues Filed (`D3=B` & `D4=A`) — status 2026-12-05

- `https://github.com/middleapi/orpc/issues/2592` — `@orpc/mcp`: bounded result encoding & final wire cap. **Closed not planned** by the maintainer (one-message `CallToolResult`; spec-mandated text copy; point 3 was wrong: the SDK already returns `isError` server-side). Owner amended `D3`: NetScript wraps `server.registerTool` (Probe M7). No longer a blocker.
- `https://github.com/modelcontextprotocol/typescript-sdk/issues/3276` — `@modelcontextprotocol/server`: `createMcpHandler.close()` vs in-flight `factory()`/`extensionsSettled()`. **Open**, runtime-confirmed on `2.4.0` (2026-12-05); no maintainer reply yet; tracked by a T3 scheduled task. Not a blocker (S4c fence).
- `https://github.com/middleapi/orpc/issues/2593` — `@orpc/opentelemetry`: `@opentelemetry/api >=1.9.0` peer floor vs unpinned `@opentelemetry/instrumentation >=0.203.0` resolving `0.302.0`. **Fixed** in middleapi/orpc#2594 (peers `api >=1.10.0`, `instrumentation >=0.302.0`). Owner amended `D4`: workspace pin move filed as [#2832](https://github.com/rickylabs/netscript/issues/2832) before S5.

## Milestone & Phase Ledger

| Phase | Target | Status | Notes |
|---|---|---|---|
| R1–R3 Draft PR `#2719` (`5764b6d6e`, `6f4011aef`, `7243f3510`) | PR `#2719` | Done | Iterated through R3 (`B2`–`B8`, `A1`) |
| Post-R3 Ratification Rewrite + Rebase (`0b400469f`, `ff51b1b39`) | PR `#2719` | Done | `D1=A..D5=B` ratified; 3 upstream issues filed; Fable 5.2 `xhigh` returned `FAIL_PLAN` |
| Fable 5.2 R1 Remediation & Confirmation (`gemini-4-hydrogen` `xhigh`, `8cab9fcb2`) | PR `#2719` | Done | Closed 6 blockings + 6 advisories; Hydrogen R1 surfaced 3 slice-gate / F-16 items (`FAIL_PLAN`) |
| Hydrogen R1 Remediation & Confirmation R2 (`gemini-4-hydrogen` `xhigh`) | PR `#2719` | `PASS_PLAN` at `984505ecd`; D3/D4 amended 2026-12-05 | `10 / 13 / 2 / 15 / 9 / 11 / 12 / 9 / 5`; `src/mcp/http/` (`11 ≤ 12`); structural `createServiceMcpStdioServer`; S1 & S4b `arch-debt.md` + `run-deno-doc-lint.ts` JSON gate; S5 `reference/telemetry/index.md` + `docs:exports-drift` |
| D3/D4 Amendment Confirmation R3 (`github-copilot` / Hydrogen) | PR `#2719` | `PASS_PLAN` at `e34891569` (0 blocking, 3 advisories applied) | `installResultCaps` soundness verified against `@orpc/mcp@2.0.0-beta.54` + SDK `2.4.0` source; Probe M7 `5 passed`, combined `11 passed` in both abort modes; S0 = 11 files |
| Child implementation issue filing | GitHub issues (`Part of #2712`) | Pending | After RFC acceptance |
