# Drift — Issue #2722

## Entry 1 — Owner Matrix Override & Vendor-Family Rule

- **Divergence:** Builder runs on `antigravity/gemini-4-neon` (`xhigh`) via explicit owner matrix override (`worklog.md`, `supervisor.md`) rather than the default `straightforward` builder matrix cell.
- **Guardrail:** Per `.llm/harness/workflow/lane-policy.md` ("Owner matrix override" and "Independence and session rules" #1), an owner override never waives separate-session or different-vendor-family evaluation. Although the owner's verbatim authorization mentions Hydrogen (`gemini-4-hydrogen`) as a pass-2 option, Google-family evaluators are ineligible against a Google-family builder, so all evaluation rounds stay on non-Google `codex/gpt-6.2-sol` (`xhigh`).

## Entry 2 — T3 Delegate Re-Evaluation Platform Constraint (Round 2)

- **Divergence:** `.llm/harness/workflow/lane-policy.md:138-139` instructs re-steering the same evaluator session across rounds; however, T3 Code orchestration rules require every delegate re-check to use a new `delegate_task` (carrying the brief and verbatim prior-round findings) rather than `t3_thread_send`.
- **Mitigation:** Round 2 keeps the same non-Google evaluator provider/model/effort (`codex/gpt-6.2-sol`, `reasoningEffort: "xhigh"`) and passes the full verbatim Round 1 findings (`evaluate-r1.md`) plus the exact S3 diff in the dispatch brief so no prior-round context is lost.

## Entry 3 — Scope Boundary

- **Status:** Clean leaf PR branched from `origin/main` (`05c97a7ae`) to unblock `0.0.10` `e2e-cli` runtime verification (`behavior.service-client-refetch`) without expanding PR #2649's scope beyond `#2648`.
