# Supervisor Identity — plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc

Written at run start per `workflow/lane-policy.md` § Supervisor identity.

| Field | Value |
| --- | --- |
| Model | Gemini 4 Neon (`antigravity` / `gemini-4-neon`, `thought_level: xhigh`) |
| Session | T3 Code Antigravity ACP conversation `1036bf86-3ba4-4f1f-9ea9-f3df0f2ab3cc` (launched from parent thread `mcp:launch:bb453b86d031f199aa00ac506dae7b132b45ecff594d5ac9e06c701aac3a01fb`) |
| Host | `ai-agents` / Linux 6.18.34+ / `node` |
| Checkout | `/home/agent/projects/netscript/repo` |
| Worktree | `/home/agent/projects/netscript/worktrees/rfc-0015-tanstack-query-ssr` |
| Branch | `docs/rfc-orpc-v2-tanstack-query-ssr` |
| Baseline | `0b400469f` (`origin/main`, includes RFC 0013 S1–S3, RFC 0012 Stage 1a–1b, RFC 0011 S1–S2 `#2721`, SDK transport `#2723` & `#2724`, Accepted RFC 0017 Fresh 3, Accepted RFC 0019 Drizzle v1) |
| Run ID | `plan-rfc-orpc-v2-tanstack-query-ssr-2713--rfc` |
| Issue | `https://github.com/rickylabs/netscript/issues/2713` |
| Primary Deliverable | `rfcs/0015-orpc-v2-tanstack-query-ssr.md` |

## Routes in force

| Task lane | Provider / model / effort | Role in this run |
| --- | --- | --- |
| RFC author / research / probes | `antigravity` / `gemini-4-neon` / `thought_level: xhigh` | Author empirical probes, harness provenance artifacts, and `rfcs/0015-orpc-v2-tanstack-query-ssr.md` (owner-authorized override recorded in `worklog.md`). |
| Architectural RFC review (opposite family, first pass) | `codex` / `gpt-6.2-astra` / `reasoningEffort: xhigh` (follow-up iterations up to max 3: `antigravity` / `gemini-4-hydrogen` / `thought_level: xhigh`) | Independent different-vendor-family architectural review against `plan-gate.md`, `rfcs/README.md`, NetScript doctrine, ratified `Q1=A`/`Q2=A`/`Q3=A`, and empirical probes. |

Reference `.llm/harness/workflow/lane-policy.md`; do not copy its complete route table here.

## Recorded lane/eval overrides

- **Owner model authorization (2026-11-29):** Owner explicitly authorized running this RFC & follow-up lane on **Neon** (`providerInstanceId: "antigravity"`, `model: "gemini-4-neon"`, `options: { "thought_level": "xhigh" }`) via T3 `t3_thread_launch`. Mirrored verbatim in `worklog.md` and `drift.md`. Separate-session and different-vendor-family evaluator independence remains mandatory (`gpt-6.2-sol` `xhigh` or `claude-fable-5-2` `xhigh`).
