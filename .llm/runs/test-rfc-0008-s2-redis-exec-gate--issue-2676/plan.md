# Plan — Issue #2676 (RFC 0008 S2)

## Profile & Authority

- **Profile:** `straightforward` (test + docs certification slice; `PLAN-EVAL: N/A` because RFC 0008 Gate 5b(a) and issue #2676 already lock exact requirements; mandatory independent separate-session non-Google `IMPL-EVAL` before merge).
- **Goal:** Certify `createKvRateLimitStore(RedisKvAdapter, { policy: { kind: 'gcra' } })` under Gate 5b(a) and remove the pre-#2648 Redis rolling-quota caveat from service docs, completing RFC 0008 (#2653).

## Slices

1. **S1 — Harness run setup & draft PR**
   - Commit `.llm/runs/test-rfc-0008-s2-redis-exec-gate--issue-2676/` artifacts on `test/rfc-0008-s2-redis-exec-gate` from `origin/main` (`13b390609`), push, open draft PR (`Closes #2676`, `Part of #2653`, milestone `0.0.10`, labels `type:test`, `area:kv`, `area:service`, `priority:p2`, `status:impl`), and post `[PHASE: PLAN]`.
2. **S2 — Gate 5b(a) inert-transport regression suite + service doc updates + derived carrier regeneration**
   - Add `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` testing `createKvRateLimitStore(kv, { prefix: ['rfc0008-gate5ba'], policy: { kind: 'gcra' } })` over `RedisKvAdapter` with an inert ioredis-5.11.1-faithful transport:
     - Positive control: confirmed `EXEC` (`[null, 'OK']`) admits and stores the GCRA state; subsequent call observes stored state and enforces rolling quota.
     - Gate 5b(a) command error (`[new Error('ERR synthetic private detail')]`): rejects with `KvAtomicCommitUnconfirmedError` (`instanceof KvError`, `reason === 'command_failed'`, `possiblyApplied === true`, `cause === undefined`, payload-free message), never returns `{ allowed: true }`, performs `1` EXEC attempt (no CAS retry), and emits `0` watch notifications.
     - Malformed/missing `EXEC` receipts (`[null, undefined]`, sparse inner tuple, wrong-length reply): rejects with `KvAtomicCommitUnconfirmedError` (`reason === 'malformed_result'`, `possiblyApplied === true`), `1` EXEC attempt, `0` notifications.
     - Rejected `EXEC` with failing `unwatch()`: rejects with `KvAtomicCommitUnconfirmedError` (`reason === 'execution_unconfirmed'`, `possiblyApplied === true`), `1` EXEC attempt, `0` notifications, cleanup failure does not mask original error.
     - Optimistic `WATCH` conflict control (`null` EXEC on attempt 1, confirmed `[null, 'OK']` on attempt 2): retries conflict and admits cleanly on attempt 2 (`attempts === 2`).
     - Post-auth / pre-seeded live-key update command error: verifies command error during an update of an existing GCRA record (non-null `versionstamp`) also throws `KvAtomicCommitUnconfirmedError` without retrying or returning `{ allowed: true }`.
   - Remove the pre-#2648 Redis caveat from `packages/service/README.md` and `docs/site/reference/service/index.md`, replacing it with an accurate statement of `RedisKvAdapter`'s confirmed `MULTI`/`EXEC` receipt validation.
   - Regenerate any affected derived doc carriers (`gen:agent-docs-prose`, `gen:publish-assets`, `gen:assets-barrel`) and run full local validation (`packages/service` tests, scoped check/lint/fmt, `doc:lint --root packages/service`, `check-doctrine.ts --root packages/service`, `audit-jsr-package.ts --root packages/service`, `deno publish --dry-run`, `quality:scan`, all doc and carrier gates).
   - Perform Tier-A pre-commit review, commit S2, push, mark PR ready for review (`status:impl-eval`), and wait for hosted `ci` (`quality`, `check-test`) to finish green before dispatching independent non-Google `codex/gpt-6.2-sol` (`xhigh`) `IMPL-EVAL`.
3. **S3 — Merge, close-gate, and `#2653` completion check**
   - Post verbatim `IMPL-EVAL PASS`, mirror fenced `acceptance-evidence` onto `#2676` (all 3 boxes), check PR DoD boxes, apply `status:ready-merge`, pass `close-gate`, squash-merge PR, ensure `#2676` closes with `status:shipped`, and verify parent RFC `#2653` completion readiness.
