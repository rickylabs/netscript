# Drift — Issue #2676 (RFC 0008 S2)

## Entry 1 — Owner Matrix Override & Vendor-Family Rule

- **Divergence:** Builder runs on Google `antigravity/gemini-4-neon` (`xhigh`) per verbatim owner authorization (`worklog.md`, `supervisor.md`) rather than the default `straightforward` builder matrix cell.
- **Guardrail:** Per `.llm/harness/workflow/lane-policy.md` ("Owner matrix override" and "Independence and session rules" #1), an owner override never waives separate-session or different-vendor-family evaluation. Google-family evaluators (`gemini-4-hydrogen`) are ineligible against a Google-family builder, so evaluation uses non-Google `codex/gpt-6.2-sol` (`xhigh`) or `claudeAgent/claude-fable-5-2` (`xhigh`).

## Entry 2 — T3 Delegate Re-Evaluation Platform Constraint

- **Note:** If a Round 2 evaluation is needed, T3 Code orchestration requires a fresh `delegate_task` carrying verbatim prior-round findings rather than `t3_thread_send`, while keeping the same non-Google evaluator model/family.
