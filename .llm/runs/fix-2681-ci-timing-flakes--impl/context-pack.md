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

S0 (`c367bd74e`), S1 (`7da71bb3a`), and S2 (`14e284b96`) landed and underwent independent Codex
`gpt-6.2-sol` (`xhigh`) IMPL-EVAL Round 1 (`FAIL_FIX`: C1 wall-clock 100/500 ms job timeout before
handler readiness, C2 missing explicit Tier-A review record, A1 stale context pack). S3 remediates
C1 (`FakeTime` wrapping job timeout & abort grace with Codex's 150 ms / 550 ms dispatch-stall
probes passing), C2 (explicit Tier-A Slice Review Log in `worklog.md` + posture note in `drift.md`),
and A1 (this refresh). Ready to commit/push S3 and dispatch IMPL-EVAL Round 2.

## Completed

- S0 (`c367bd74e`): Harness bootstrap and draft PR #2718 (`Closes #2681`, milestone `0.0.10`).
- S1 (`7da71bb3a`): `plugins/workers/worker/worker-abort-lifecycle_test.ts` (`MemoryDeadLetterStore`
  + `ManualDrainClock`).
- S2 (`14e284b96`): `packages/queue/tests/shutdown-requeue_test.ts` (temp file-backed
  `DenoKvAdapter`, 50/50 isolated sanitizer runs green, zero 5 s park hits).
- IMPL-EVAL Round 1 (`codex/gpt-6.2-sol` `xhigh`): `FAIL_FIX` recorded in `evaluate.md` and on PR
  #2718 (C1, C2, A1–A3).
- S3 remediation: `FakeTime` deterministic job timeout & abort grace in
  `worker-abort-lifecycle_test.ts` (150 ms & 550 ms dispatch-stall probes PASS, 50/50 isolated
  sanitizer runs PASS, scoped wrappers + `quality:scan` + `arch:check` PASS), Tier-A review log in
  `worklog.md`, refreshed `context-pack.md`.

## In Progress

- S3 commit/push, IMPL-EVAL Round 2 (`codex/gpt-6.2-sol` `xhigh`), and 5 hosted CI runs on the
  certified PR #2718 head.

## Next Steps

1. Commit and push S3 (`worker-abort-lifecycle_test.ts` + run artifacts including R1 `evaluate.md`),
   post S3 comment on PR #2718.
2. Run independent separate-session IMPL-EVAL Round 2 (`codex/gpt-6.2-sol` `xhigh`) on the S3 head.
3. Verify 5 green full hosted CI runs on exact certified PR head, add `acceptance-evidence` block +
   `status:ready-merge`, re-run `close-gate`, and squash-merge PR #2718 (`Closes #2681`).

## Key Decisions

| Decision | Source | Notes |
| -------- | ------ | ----- |
| Inject `MemoryDeadLetterStore` + `ManualDrainClock` + `FakeTime` in `worker-abort-lifecycle_test.ts` | `research.md` / `plan.md` / IMPL-EVAL R1 | Zero product changes; eliminates `"database"` leak, drain race, and pre-readiness job-deadline race (C1). |
| Use temp file-backed `DenoKvAdapter` in `shutdown-requeue_test.ts` | `research.md` / `plan.md` | Zero product changes; eliminates 5s `parkDelayMs` collision and tests true restarts. |

## Files Changed

| Path | Status | Notes |
| ---- | ------ | ----- |
| `.llm/runs/fix-2681-ci-timing-flakes--impl/*` | `changed` | Harness run artifacts (including R1 `evaluate.md`) |
| `plugins/workers/worker/worker-abort-lifecycle_test.ts` | `changed` | S1 + S3: `MemoryDeadLetterStore`, `ManualDrainClock`, `FakeTime` |
| `packages/queue/tests/shutdown-requeue_test.ts` | `changed` | S2: temp file-backed `DenoKvAdapter` restarts |

## Gates

| Gate family | Current status | Evidence |
| ----------- | -------------- | -------- |
| Static | `PASS` | `plugins/workers` (165/165) + `packages/queue` (88/88) `check`/`lint`/`fmt` exit 0 |
| Fitness | `PASS` | `quality:scan` (`ok: true`), `arch:check` (`FAIL=0`), `audit-jsr-package` (`dry-run: OK` x2) |
| Runtime | `PASS` (local) / `PENDING` (CI) | S3: 50/50 isolated `--sanitize-ops --sanitize-resources` on both files + 150 ms / 550 ms C1 dispatch-stall probes PASS; 5 CI runs pending on S3 head |
| Consumer | `N/A` | Test-only changes |

## Open Questions

- None.

## Drift and Debt

- Drift: Owner-authorized Neon (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`) override
  recorded in `supervisor.md`, `worklog.md`, and `drift.md`.
- Debt: None.

## Commits

- See the draft PR's commit list + per-slice PR comments (V3 retired `commits.md`).
