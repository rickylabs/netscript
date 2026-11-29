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

Run bootstrapped from `origin/main` (`80c45587c8431a54af0e792d9d9c8857f1883754`). Both root causes
were directly reproduced; `PLAN-EVAL: N/A` and Design checkpoint are locked in `worklog.md`. Ready
to commit bootstrap, open draft PR (`Closes #2681`), and execute S1 and S2.

## Completed

- Root-cause reproduction for `worker-abort-lifecycle_test.ts` (uninjected disk SQLite DLQ leak +
  wall-clock 200 ms / 5 ms / 8 ms `Worker.drain` race) and `shutdown-requeue_test.ts` (`:memory:`
  `DenoKvAdapter.withKv` hitting `parkDelayMs = 5_000 ms` against `bounded() = 5_000 ms`).
- Run artifacts (`supervisor.md`, `research.md`, `plan.md`, `worklog.md`, `context-pack.md`,
  `drift.md`) created.

## In Progress

- S0 bootstrap commit and draft PR creation.

## Next Steps

1. Commit S0 bootstrap, push `fix/2681-ci-timing-flakes`, and open draft PR (`Closes #2681`).
2. Execute S1 (`worker-abort-lifecycle_test.ts`) + 50x sanitizer verification + commit/push/comment.
3. Execute S2 (`shutdown-requeue_test.ts`) + 50x sanitizer verification + full gates + commit/push/comment.
4. Run mandatory independent separate-session IMPL-EVAL, flip ready for review, verify 5 full green
   CI runs + close-gate, and squash-merge.

## Key Decisions

| Decision | Source | Notes |
| -------- | ------ | ----- |
| Inject `MemoryDeadLetterStore` + `ManualDrainClock` in `worker-abort-lifecycle_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates both `"database"` leak and drain race. |
| Use temp file-backed `DenoKvAdapter` in `shutdown-requeue_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates 5s `parkDelayMs` collision and tests true restarts. |

## Files Changed

| Path | Status | Notes |
| ---- | ------ | ----- |
| `.llm/runs/fix-2681-ci-timing-flakes--impl/*` | `new` | Harness run artifacts |

## Gates

| Gate family | Current status | Evidence |
| ----------- | -------------- | -------- |
| Static | `NOT_RUN` | Pending S1/S2 |
| Fitness | `NOT_RUN` | Pending S2 |
| Runtime | `NOT_RUN` | Pending S1/S2 |
| Consumer | `N/A` | Test-only changes |

## Open Questions

- None.

## Drift and Debt

- Drift: Owner-authorized Neon (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) override
  recorded in `supervisor.md`, `worklog.md`, and `drift.md`.
- Debt: None.

## Commits

- See the draft PR's commit list + per-slice PR comments (V3 retired `commits.md`).
