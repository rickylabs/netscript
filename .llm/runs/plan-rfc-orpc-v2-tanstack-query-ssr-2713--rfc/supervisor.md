# Supervisor Identity — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

Written at run start per `workflow/lane-policy.md` § Supervisor identity.

| Field | Value |
| --- | --- |
| Model | Gemini 4 Neon (`antigravity` / `gemini-4-neon`, `thought_level: xhigh`) |
| Session | T3 Code Antigravity ACP conversation `1036bf86-3ba4-4f1f-9ea9-f3df0f2ab3cc` (launched from parent thread `mcp:launch:bb453b86d031f199aa00ac506dae7b132b45ecff594d5ac9e06c701aac3a01fb`) |
| Host | `ai-agents` / Linux 6.18.34+ / `node` |
| Checkout | `/home/agent/projects/netscript/repo` |
| Worktree | `/home/agent/.t3/worktrees/repo/docs-rfc-orpc-v2-tansta-1d763e276d3d25a8` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Baseline | `05c97a7ae639c435c2ec998cd4e223127aa32b34` (`origin/main`, 2026-11-29; includes RFC 0013 S1 #2704, S2 #2707, S3 #2709, RFC 0012 Stage 1a #2705 & Stage 1b #2711, RFC 0011 S1 #2703) |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| Primary Deliverable | `rfcs/0000-orpc-v2-tanstack-query-ssr.md` |

## Routes in force

| Task lane | Provider / model / effort | Role in this run |
| --- | --- | --- |
| RFC author / research / probes | `antigravity` / `gemini-4-neon` / `thought_level: xhigh` | Author empirical probes, harness provenance artifacts, and `rfcs/0000-orpc-v2-tanstack-query-ssr.md` (owner-authorized override recorded in `worklog.md`). |
| DESIGN-EVAL (independent separate session) | `codex` / `gpt-6.2-sol` / `reasoningEffort: xhigh` (or `claudeAgent` / `claude-fable-5-2` / `effort: xhigh`) | Independent different-vendor-family separate-session DESIGN-EVAL against `plan-gate.md`, `rfcs/README.md`, NetScript doctrine, and empirical probes. |

Reference `.llm/harness/workflow/lane-policy.md`; do not copy its complete route table here.

## Recorded lane/eval overrides

- **Owner model authorization (2026-11-29):** Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Mirrored verbatim in `worklog.md` and `drift.md`. Separate-session and different-vendor-family evaluator independence remains mandatory (`gpt-6.2-sol` `xhigh` or `claude-fable-5-2` `xhigh`).
