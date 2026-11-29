# Supervisor Identity & Routing — Issue #2722

## Run Metadata

- **Issue:** #2722 (`fix(sdk): invoke transportFetch unbound in createTracedRpcFetch to prevent browser Illegal invocation`)
- **PR:** #2723 (`https://github.com/rickylabs/netscript/pull/2723`)
- **Branch:** `fix/sdk-fetch-rpc-unbound-2722`
- **Base:** `origin/main` (`05c97a7ae639c435c2ec998cd4e223127aa32b34`)
- **Run Directory:** `.llm/runs/fix-sdk-fetch-rpc-unbound--issue-2722/`
- **Worktree:** `/home/agent/.t3/worktrees/repo/fix-redis-exec-and-rfc--c17ef2f340f2d4d0`
- **Workload Tier:** `straightforward` (Small Fix profile; `PLAN-EVAL: N/A`; `IMPL-EVAL` loop max 5, notify owner after 3)
- **Archetype:** Archetype 2 — Integration (`packages/sdk` — package-private Fetch RPC transport adapter)

## Owner Matrix Override Authorization

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

- **Authorizer:** Repository owner (2026-11-29, dispatched from parent T3 thread `mcp:launch:bb453b86d031f199aa00ac506dae7b132b45ecff594d5ac9e06c701aac3a01fb`)
- **Rationale:** Owner-directed `0.0.10` release-blocker execution on `antigravity/gemini-4-neon` (`xhigh`) with mandatory separate-session, different-vendor-family `IMPL-EVAL`.
- **Vendor-family enforcement:** Because the builder runs on Google-family `antigravity/gemini-4-neon`, Google-family evaluators (`gemini-4-hydrogen`) are ineligible under `.llm/harness/workflow/lane-policy.md` (Independence rule 1); all evaluation rounds use non-Google evaluators (`codex/gpt-6.2-sol` at `xhigh`).

## Requested & Observed Routes

| Role | Requested Route | Observed Route | Session / Thread ID | Worktree / Head |
| --- | --- | --- | --- | --- |
| Builder (`impl`) | transport `antigravity` (T3 ACP), provider `google`, model `gemini-4-neon`, effort `xhigh` (owner matrix override) | transport `antigravity` (T3 ACP), provider `google`, model `gemini-4-neon`, effort `xhigh` | `5ca0ebbe-8375-4460-b78f-590c5bb8da22` | `/home/agent/.t3/worktrees/repo/fix-redis-exec-and-rfc--c17ef2f340f2d4d0` (`0853a9151` S1, `1272c8666` S2, S3 pending commit) |
| Evaluator R1 (`impl-eval`) | transport `t3-delegate` (`delegate_task`, `isolation: worktree`), provider `codex`, model `gpt-6.2-sol`, effort `xhigh` | transport `t3-delegate` (`codex`), provider `openai`, model `gpt-6.2-sol`, effort `xhigh` | `thread:delegated-task:command%3Amcp%3Ad3dcf25b-bd0d-4a06-a2c0-def2f67f0904%3Adelegate-task%3Aimpl-eval-pr2723-codex-1272c8666` | isolated worktree at `1272c8666f9c335f36771d4bfe823cb55c1a8210` (`FAIL_FIX`) |
| Evaluator R2 (`impl-eval`) | transport `t3-delegate` (`delegate_task`, `isolation: worktree`), provider `codex`, model `gpt-6.2-sol`, effort `xhigh` (carrying verbatim R1 findings; see `drift.md`) | pending dispatch after S3 push | pending | isolated worktree at S3 head |
