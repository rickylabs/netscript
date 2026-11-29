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

S0 (`c367bd74e`), S1 (`7da71bb3a`), and S2 are complete. Both test files passed 50/50 consecutive
isolated `--sanitize-ops --sanitize-resources` runs with zero leaks, and all scoped static/fitness
gates (`check`, `lint`, `fmt`, `quality:scan`, `arch:check`, `audit-jsr-package`) are green. Ready
for independent separate-session IMPL-EVAL and 5 hosted CI runs on PR #2718.

## Completed

- S0 bootstrap commit (`c367bd74e`) and draft PR #2718 (`Closes #2681`, milestone `0.0.10`).
- S1 (`7da71bb3a`): `plugins/workers/worker/worker-abort-lifecycle_test.ts` (50/50 isolated
  sanitizer runs green).
- S2: `packages/queue/tests/shutdown-requeue_test.ts` (50/50 isolated sanitizer runs green, full
  static/fitness/JSR gates green).

## In Progress

- Independent separate-session IMPL-EVAL (`codex/gpt-6.2-sol`, `reasoningEffort: "xhigh"`) and
  hosted CI verification (5 full runs) on PR #2718.

## Next Steps

1. Commit and push S2, comment on PR #2718, flip ready for review (`status:impl-eval`).
2. Run independent separate-session IMPL-EVAL and address any findings.
3. Verify 5 green full CI runs on exact PR head, apply `status:ready-merge` + `acceptance-evidence`
   mirror, re-run close-gate, and squash-merge PR #2718 (`Closes #2681`).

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
| `packages/queue/tests/shutdown-requeue_test.ts` | `changed` | S2: temp file-backed `DenoKvAdapter` restarts |

## Gates

| Gate family | Current status | Evidence |
| ----------- | -------------- | -------- |
| Static | `PASS` | `plugins/workers` (165/165) + `packages/queue` (88/88) `check`/`lint`/`fmt` exit 0 |
| Fitness | `PASS` | `quality:scan` (`ok: true`), `arch:check` (`FAIL=0`), `audit-jsr-package` (`dry-run: OK` x2) |
| Runtime | `PASS` (local) / `PENDING` (CI) | 50/50 isolated `--sanitize-ops --sanitize-resources` on both files; 5 CI runs pending |
| Consumer | `N/A` | Test-only changes |

## Open Questions

- None.

## Drift and Debt

- Drift: Owner-authorized Neon (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) override
  recorded in `supervisor.md`, `worklog.md`, and `drift.md`.
- Debt: None.

## Commits

- See the draft PR's commit list + per-slice PR comments (V3 retired `commits.md`).
