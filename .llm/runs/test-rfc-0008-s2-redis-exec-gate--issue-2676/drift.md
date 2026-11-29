# Drift — Issue #2676 (RFC 0008 S2)

## Entry 1 — Owner Matrix Override & Vendor-Family Rule

- **Divergence:** Builder runs on Google `antigravity/gemini-4-neon` (`xhigh`) per verbatim owner authorization (`worklog.md`, `supervisor.md`) rather than the default `straightforward` builder matrix cell.
- **Guardrail:** Per `.llm/harness/workflow/lane-policy.md` ("Owner matrix override" and "Independence and session rules" #1), an owner override never waives separate-session or different-vendor-family evaluation. Google-family evaluators (`gemini-4-hydrogen`) are ineligible against a Google-family builder, so evaluation uses non-Google `codex/gpt-6.2-sol` (`xhigh`).

## Entry 2 — T3 Delegate Re-Evaluation Platform Constraint

- **Divergence:** `.llm/harness/workflow/lane-policy.md:138-139` instructs re-steering the same evaluator session across rounds; T3 Code orchestration rules require every delegate re-check to use a new `delegate_task` (carrying the brief and verbatim prior-round findings) rather than `t3_thread_send`.
- **Mitigation:** Round 2 stays on the same non-Google evaluator model/family (`codex/gpt-6.2-sol`, `reasoningEffort: "xhigh"`) and includes verbatim Round 1 findings (`evaluate-r1.md`) plus the exact S3 diff in its brief.

## Entry 3 — Upstream Implementation Thread Brief Missing `## SKILL`

- **Divergence:** The parent launcher prompt dispatched into this implementation thread omitted a `## SKILL` chapter.
- **Mitigation:** The builder loaded `.agents/skills/netscript-{harness,pr,tools,doctrine}/SKILL.md` and `.llm/harness/{workflow,evaluator,gates}/*` directly before implementation, and every dispatched evaluator brief carries the required `## SKILL` section.

## Entry 4 — Round 1 IMPL-EVAL Dispatched While `check-test-shard (test-2)` Was Still Running

- **Divergence:** On `ce6446934`, Round 1 IMPL-EVAL was dispatched after `quality`, `build`, `Utility docs browser and style policy`, `code-quality`, and `check-test-shard (check/browser/test-1)` passed, while `test-2` was still running (so the `check-test` aggregate on run `46242736799` had not yet reported).
- **Mitigation:** For Round 2 on S3, the builder will explicitly verify via `pull_request_read` that ALL 6 `check-test` shards AND the `check-test` aggregate on the S3 `ci` run have completed green BEFORE dispatching Round 2 `codex/gpt-6.2-sol` IMPL-EVAL.

## Entry 5 — Gate 5b(a) Test File Line Count (`316` lines vs `<= 300` Initial Design Note)

- **Divergence:** `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` is `316` lines (`304` in S2, `316` in S3 after adding `assertSafeUnconfirmedError` payload/cause assertions across all 6 negative cases), exceeding the initial `<= 300` target noted in `worklog.md` § Design while remaining well below the `500`-line F-1/AP-1 file cap and avoiding any growth on 557-line `rate-limit-gcra-stores_test.ts`.
- **Mitigation:** Recorded explicitly here and in `worklog.md`; `.llm/tools/fitness/check-doctrine.ts --root packages/service` reports `FAIL=0` and zero new warnings.
