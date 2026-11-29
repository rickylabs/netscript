# Supervisor — RFC: oRPC v2 Native MCP Tool Exposure (`#2712`)

- **Run directory**: `.llm/runs/plan-rfc-orpc-v2-auto-mcp-2712--rfc/`
- **Tracking issue**: https://github.com/rickylabs/netscript/issues/2712
- **Draft PR**: https://github.com/rickylabs/netscript/pull/2719 (`Refs #2712`)
- **Branch**: `docs/rfc-orpc-v2-auto-mcp`
- **Base commit (`origin/main`)**: `05c97a7ae` (merged into branch via `84652a507`; includes PR `#2709` RFC 0013 S3, PR `#2711` RFC 0012 Stage 1b, Deno `2.9.8`, `@orpc/*@^1.16.6`, `@opentelemetry/api@^1.9.1`)
- **Workload tier**: `complex` (maximum 3 PLAN-EVAL cycles per `plan-protocol.md:52`; owner prompt explicitly directs *"iterate until PASS"*)
- **Scope overlay**: `SCOPE-docs.md` (10 files total in PR `#2719`; zero edits to `packages/`, `plugins/`, `deno.json`, `deno.lock`)

## Model Routing & Lane Authority

- **Authoring / supervisor lane (owner-authorized override)**: `antigravity` / `gemini-4-neon` (`thought_level: xhigh`) — verbatim authorization in `worklog.md`.
- **Independent separate-session DESIGN-EVAL lane (mandatory family separation)**:
  - **Round 1 (`5764b6d6e759eeb8fe3dcdd25e1c0942ccc77417`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), session `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r1-2712-5764b6d6e` → `CHANGES_REQUESTED` (`FAIL_PLAN`).
  - **Round 2 (`6f4011aef68b6e520f0d7bfa495a5d16dee378bc`)**: Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`), session `thread:delegated-task:command%3Amcp%3Ad743ee69-57c5-4c3a-9240-405063280719%3Adelegate-task%3Adesign-eval-r2-2712-6f4011aef` → `CHANGES_REQUESTED` (`FAIL_PLAN`, PR comment `#issuecomment-7251415076`). *(T3 orchestration requires a fresh `delegate_task` per re-check rather than `t3_thread_send`; deviation logged in `drift.md` D-13.)*
  - **Round 3**: Fresh `delegate_task` on Codex `gpt-6.2-sol` (`reasoningEffort: xhigh`) against updated R3 HEAD SHA.

## Milestone & Phase Ledger

| Phase | Target | Status | Notes |
|---|---|---|---|
| R1 Draft PR `#2719` (`5764b6d6e`) | PR `#2719` | Done | 19/19 CI green; R1 `CHANGES_REQUESTED` |
| R2 Remediation (`6f4011aef`) | PR `#2719` | Done | 18/18 CI green; R2 `CHANGES_REQUESTED` (adversarial counter-probes on B1–B8) |
| R3 Remediation + `05c97a7ae` baseline refresh + full counter-probe proofs | PR `#2719` | In progress | All B1–B8, A1, A3 closed & verified (`5/5` probes in both Deno abort modes + `+0` F-5 delta proved) |
| Independent DESIGN-EVAL R3 | PR `#2719` | Pending | Fresh `delegate_task` on `gpt-6.2-sol` (`xhigh`) |
| Child implementation issue filing | GitHub issues (`Part of #2712`) | Pending | After DESIGN-EVAL PASS |
