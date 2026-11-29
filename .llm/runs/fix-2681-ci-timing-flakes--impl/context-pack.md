# Context Pack: Issue #2681 — CI Timing Flakes

## Run Metadata

| Field          | Value                                                            |
| -------------- | ---------------------------------------------------------------- |
| Run ID         | `fix-2681-ci-timing-flakes--impl`                                |
| Branch         | `fix/2681-ci-timing-flakes`                                      |
| Current phase  | `evaluate`                                                       |
| Archetype      | Archetype 5 (`plugins/workers`) + Archetype 2 (`packages/queue`) |
| Scope overlays | `none`                                                           |

## Current State

All code/test slices S0 (`c367bd74e`), S1 (`7da71bb3a`), S2 (`14e284b96`), and S3 (`299803428`) are
committed, pushed, and commented on PR #2718. Independent separate-session Tier-A reviewer Claude
Fable 5.2 (`claude-fable-5-2`, Anthropic family) reviewed `299803428` read-only and issued
**`APPROVED_FOR_SIGNOFF`**. S4 (`e3140d621`) recorded the sign-off, and Codex IMPL-EVAL Round 3
(`e3140d621`) passed every local check while flagging two sign-off record errors (condensed Tier-A
quote under a Verbatim heading in `worklog.md`; past-tense hosted CI phrasing in `drift.md`). S5
(this commit) restores the exact unmodified verbatim Tier-A review report in `worklog.md`, corrects
`drift.md` to pending, and commits Round 3 `evaluate.md` (still zero code/test diff from reviewed
head `299803428`).

## Completed

- S0 (`c367bd74e`): Harness bootstrap and draft PR #2718 (`Closes #2681`, milestone `0.0.10`).
- S1 (`7da71bb3a`): `plugins/workers/worker/worker-abort-lifecycle_test.ts` (`MemoryDeadLetterStore`
  + `ManualDrainClock`).
- S2 (`14e284b96`): `packages/queue/tests/shutdown-requeue_test.ts` (temp file-backed
  `DenoKvAdapter`, 50/50 isolated sanitizer runs green, zero 5 s park hits).
- IMPL-EVAL Round 1 (`codex/gpt-6.2-sol` `xhigh`): `FAIL_FIX` on `14e284b96` (C1, C2, A1–A3).
- S3 (`299803428`): Remediated C1 with `@std/testing/time` `FakeTime` in
  `worker-abort-lifecycle_test.ts` (hosted CI run `46229189552` attempt 1 passed all 6 test shards,
  `check-test`, `quality`, and `code-quality`).
- IMPL-EVAL Round 2 (`codex/gpt-6.2-sol` `xhigh`): verified C1 resolved and all code/test/gate
  checks PASS on `299803428`; `FAIL_FIX` solely on C2 and A1.
- Independent Tier-A pre-sign-off review (`claudeAgent/claude-fable-5-2` `xhigh`, session
  `7d773986-7c6d-4e36-9f52-fb258300f580`): **`APPROVED_FOR_SIGNOFF`** on `299803428`.
- S4 (`e3140d621`): Independently reviewed sign-off commit (zero code/test diff from `299803428`);
  issue #2681 moved to `status:impl-eval`.
- IMPL-EVAL Round 3 (`codex/gpt-6.2-sol` `xhigh`): passed all local gates on `e3140d621`; `FAIL_FIX`
  solely on Tier-A verbatim-quote fidelity in `worklog.md` and pending CI phrasing in `drift.md`.
- S5 (this commit): Restores Claude Fable 5.2's complete verbatim review report in `worklog.md`,
  corrects `drift.md` hosted-CI phrasing to pending, commits Round 3 `evaluate.md`, and refreshes
  this handoff (zero code/test diff from `299803428`).

## In Progress

- Independent IMPL-EVAL Round 4 (`codex/gpt-6.2-sol` `xhigh`, within `straightforward` max-5 policy
  with Round-3 owner notification recorded) on S5 head and 5 full hosted CI runs on PR #2718.

## Next Steps

1. Complete independent separate-session IMPL-EVAL Round 4 (`codex/gpt-6.2-sol` `xhigh`) on the S5
   sign-off head (`PASS`).
2. Complete 5 consecutive green full hosted CI runs on the certified S5 head.
3. Add the fenced `acceptance-evidence` block to PR #2718, check remaining DoD boxes, apply
   `status:ready-merge`, re-run `close-gate`, and squash-merge PR #2718 (`Closes #2681`).

## Key Decisions

| Decision | Source | Notes |
| -------- | ------ | ----- |
| Inject `MemoryDeadLetterStore` + `ManualDrainClock` + `FakeTime` in `worker-abort-lifecycle_test.ts` | `research.md` / `plan.md` / IMPL-EVAL R1 | Zero product changes; eliminates `"database"` leak, drain race, and pre-readiness job-deadline race (C1). |
| Use temp file-backed `DenoKvAdapter` in `shutdown-requeue_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates 5s `parkDelayMs` collision and tests true restarts. |

## Files Changed

| Path | Status | Notes |
| ---- | ------ | ----- |
| `.llm/runs/fix-2681-ci-timing-flakes--impl/*` | `changed` | Harness run artifacts (including R1–R3 `evaluate.md` and full verbatim Tier-A review record) |
| `plugins/workers/worker/worker-abort-lifecycle_test.ts` | `changed` | S1 + S3: `MemoryDeadLetterStore`, `ManualDrainClock`, `FakeTime` |
| `packages/queue/tests/shutdown-requeue_test.ts` | `changed` | S2: temp file-backed `DenoKvAdapter` restarts |

## Gates

| Gate family | Current status | Evidence |
| ----------- | -------------- | -------- |
| Static | `PASS` | `plugins/workers` (165/165) + `packages/queue` (88/88) `check`/`lint`/`fmt` exit 0 |
| Fitness | `PASS` | `quality:scan` (`ok: true`), `arch:check` (`FAIL=0`), `audit-jsr-package` (`dry-run: OK` x2) |
| Runtime | `PASS` (local) / `PENDING` (CI) | S3–S5: 50/50 isolated `--sanitize-ops --sanitize-resources` on both files + 150 ms / 550 ms C1 dispatch-stall probes PASS + Tier-A 40/40 concurrent sanitizer & 956 handback probes PASS; 5 full CI runs pending on certified S5 head (prior run `46229189552` on identical code `2998034` passed all 6 test shards + `quality`) |
| Consumer | `N/A` | Test-only changes |

## Open Questions

- None.

## Drift and Debt

- Drift: Owner-authorized Neon (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) override
  recorded in `supervisor.md`, `worklog.md`, and `drift.md`.
- Debt: None.

## Commits

- See the draft PR's commit list + per-slice PR comments (V3 retired `commits.md`).
