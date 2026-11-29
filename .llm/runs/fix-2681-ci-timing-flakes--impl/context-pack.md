# Context Pack: Issue #2681 — CI Timing Flakes

## Run Metadata

| Field          | Value                                                            |
| -------------- | ---------------------------------------------------------------- |
| Run ID         | `fix-2681-ci-timing-flakes--impl`                                |
| Branch         | `fix/2681-ci-timing-flakes`                                      |
| Current phase  | `implement`                                                      |
| Archetype      | Archetype 5 (`plugins/workers`) + Archetype 2 (`packages/queue`) |
| Scope overlays | `none`                                                           |

## Current State

S0 bootstrap committed (`c367bd74e`) and draft PR #2718 opened (`Closes #2681`, milestone `0.0.10`).
S1 (`plugins/workers/worker/worker-abort-lifecycle_test.ts`) implemented and verified (50/50
consecutive isolated `--sanitize-ops --sanitize-resources` runs + 165/165 `plugins/workers`
`check`/`lint`/`fmt` pass). Proceeding to S2 (`packages/queue/tests/shutdown-requeue_test.ts`).

## Completed

- S0 bootstrap commit (`c367bd74e`) and draft PR #2718 creation with labels + milestone `0.0.10`.
- S1 deterministic `ManualDrainClock` + `MemoryDeadLetterStore` fix in
  `plugins/workers/worker/worker-abort-lifecycle_test.ts` (50/50 isolated sanitizer runs green).

## In Progress

- S1 commit/push/PR comment, then S2 (`packages/queue/tests/shutdown-requeue_test.ts`).

## Next Steps

1. Commit and push S1, comment on PR #2718.
2. Execute S2 (`packages/queue/tests/shutdown-requeue_test.ts`) + 50x sanitizer verification + full
   gates (`quality:scan`, `arch:check`, `audit-jsr-package`) + commit/push/comment.
3. Run mandatory independent separate-session IMPL-EVAL, flip ready for review, verify 5 full green
   CI runs + close-gate, and squash-merge.

## Key Decisions

| Decision | Source | Notes |
| -------- | ------ | ----- |
| Inject `MemoryDeadLetterStore` + `ManualDrainClock` in `worker-abort-lifecycle_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates both `"database"` leak and drain race. |
| Use temp file-backed `DenoKvAdapter` in `shutdown-requeue_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates 5s `parkDelayMs` collision and tests true restarts. |

## Files Changed

| Path | Status | Notes |
| ---- | ------ | ----- |
| `.llm/runs/fix-2681-ci-timing-flakes--impl/*` | `changed` | Harness run artifacts |
| `plugins/workers/worker/worker-abort-lifecycle_test.ts` | `changed` | S1: `MemoryDeadLetterStore` + `ManualDrainClock` |

## Gates

| Gate family | Current status | Evidence |
| ----------- | -------------- | -------- |
| Static | `PASS` (S1) / `NOT_RUN` (S2) | `plugins/workers` 165/165 `check`/`lint`/`fmt` exit 0 |
| Fitness | `NOT_RUN` | Pending S2 |
| Runtime | `PASS` (S1) / `NOT_RUN` (S2) | 50/50 isolated `--sanitize-ops --sanitize-resources` on `worker-abort-lifecycle_test.ts` |
| Consumer | `N/A` | Test-only changes |

## Open Questions

- None.

## Drift and Debt

- Drift: Owner-authorized Neon (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) override
  recorded in `supervisor.md`, `worklog.md`, and `drift.md`.
- Debt: None.

## Commits

- See the draft PR's commit list + per-slice PR comments (V3 retired `commits.md`).
