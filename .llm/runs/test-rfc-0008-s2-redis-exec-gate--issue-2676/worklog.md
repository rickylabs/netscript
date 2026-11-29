# Worklog — Issue #2676 (RFC 0008 S2)

## Owner Authorization & Routing

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

- **Workload Tier / Profile:** `straightforward` (`PLAN-EVAL: N/A`; `IMPL-EVAL` max 5 rounds, notify owner after 3).
- **Builder Route (requested & observed):** `antigravity` / Google `gemini-4-neon`, `thought_level: "xhigh"`, session `5ca0ebbe-8375-4460-b78f-590c5bb8da22`.
- **Evaluator Route:** Independent separate-session non-Google `codex/gpt-6.2-sol` (`reasoningEffort: "xhigh"`); Google-family evaluators are excluded under `.llm/harness/workflow/lane-policy.md` rule 1.
- **PLAN-EVAL:** `N/A` — RFC 0008 (`rfcs/0008-rolling-service-quotas.md:1050`) and issue #2676 already specify the exact Gate 5b(a) contract and doc updates; no production runtime code or public API changes.

## Design

1. **Test isolation (`packages/service/tests/rate-limit-gcra-redis-exec_test.ts`):**
   - Dedicated test file (`316` lines, well under the `500`-line F-1/AP-1 cap; see `drift.md` Entry 5) keeping `rate-limit-gcra-stores_test.ts` (`557` lines) untouched.
   - Inert Redis client fixture models pinned `ioredis@5.11.1` `wrapMultiResult` (`Error` -> `[error]`, value -> `[null, value]`), backed by an in-memory key-value map for `get`/`mget` and recording `watch`, `unwatch`, `multi` (`set`/`psetex`/`del`/`exec`), and `pipeline` (`publish`/`exec`) calls without opening sockets.
   - Shared `assertSafeUnconfirmedError` helper asserts `instanceof KvError`, exact `reason`, `possiblyApplied === true`, `cause === undefined`, and absence of every forbidden server/cleanup/key detail on `error.message` across all 6 negative cases.
   - Exercises the public `createKvRateLimitStore(kv, { prefix: ['rfc0008-gate5ba'], policy: { kind: 'gcra' } })` entrypoint end-to-end across confirmed commit, `command_failed` (on initial admission and on update of an existing record), `malformed_result` (`[null, undefined]`, sparse inner tuple, wrong-length reply with private payload), `execution_unconfirmed` (with failing `unwatch()`), and optimistic `null` `EXEC` conflict retry.
2. **Documentation updates:**
   - Update `packages/service/README.md:842-844` and `docs/site/reference/service/index.md:160-163` to remove the pre-#2648 caveat and describe `RedisKvAdapter`'s confirmed `MULTI`/`EXEC` receipt validation (`KvAtomicCommitUnconfirmedError`).
   - Regenerate affected derived doc/publish carriers cleanly (`agent-docs-prose.generated.ts`, `publish-assets.generated.ts`).

## Slice Log & Reconcile Notes

### S1 — Harness run setup & draft PR (`188c17abc`, 2026-11-29)
- Verified prerequisite #2648 / PR #2649 merged on `origin/main` at `13b3906094b030b1ce7687606157502e51545148` (`status:shipped`).
- Updated issue #2676 to `status:impl` and milestone `0.0.10`.
- Branched `test/rfc-0008-s2-redis-exec-gate` cleanly from `origin/main` (`13b390609`).
- Created `.llm/runs/test-rfc-0008-s2-redis-exec-gate--issue-2676/` run artifacts before any code or doc edits, committed S1 (`188c17abc`), opened draft PR #2726 (`Closes #2676`, `Part of #2653`), and posted `[PHASE: PLAN]`.
- **Reconcile S1:** Artifacts match `straightforward` profile; no source drift.

### S2 — Gate 5b(a) inert-transport regression suite, service docs, & derived carriers (`ce6446934`, 2026-11-29)
- Added `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` (`304` lines, `8` tests), removed pre-#2648 caveats from `packages/service/README.md` and `docs/site/reference/service/index.md`, and regenerated `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` (only `pages/reference/service/index.md` row changed) and `packages/mcp/src/publish-assets.generated.ts`.
- Committed S2 (`ce64469342764bf2e5f4c2f81e16301dcf62d74e`), verified `check:assets-barrel` exit 0, pushed PR #2726, marked ready for review (`status:impl-eval`), and posted `[PHASE: IMPL]`.
- **Local validation on S2 (all exit 0):** `8/8` standalone Gate 5b(a), `30/30` focused rate-limit (`1` live-Redis ignored), `714/714` full `packages/service/tests/` (`3` ignored), `162` files check/lint/fmt, `doc:lint --root packages/service` (`0` errors across 8 entrypoints), `check-doctrine.ts --root packages/service` (`FAIL=0 WARN=5 INFO=1`), JSR audit + publish dry-run, `quality:scan`, `check:publish-assets`, `check:agent-docs-prose`, `check:assets-barrel`, `check:mcp-export-corpus`, `docs:links`, `docs:accuracy`, `docs:exports-drift`, `docs:jsdoc-examples` (`573/573`), `docs:tagline:check` (`38/38`).
- **Reconcile S2 → Round 1 IMPL-EVAL (`FAIL_FIX`, `evaluate-r1.md`):** Independent `codex/gpt-6.2-sol` (`xhigh`) evaluation on `ce6446934` confirmed all 8 tests, docs updates, carriers, static/doctrine/JSR/AP-1..AP-26 checks passed, and returned `FAIL_FIX` on two items: (1) missing `cause === undefined` and payload/detail non-leakage assertions on the existing-record update, malformed-reply, and rejected-EXEC+cleanup negative cases; (2) stale S2 reconcile / pending supervisor records, 304-line vs 300-line drift note, upstream brief missing `## SKILL`, and Round 1 starting while `check-test-shard (test-2)` on run `46242736799` was still pending.

### S3 — Round 1 IMPL-EVAL remediation (2026-11-29)
- **Finding 1 fix:** Added `assertSafeUnconfirmedError(error, expectedReason, forbiddenDetails)` in `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` (`316` lines, `8` tests) and applied it to all 6 negative test cases:
  - Initial `command_failed` checks `cause === undefined` and non-leakage of both `privateDetail` and `key`.
  - Existing-record update `command_failed` checks `cause === undefined` and non-leakage of both `updateDetail` and `key`.
  - All 3 `malformed_result` cases (`[null, undefined]`, sparse inner tuple, wrong-length reply carrying private payload strings) check `cause === undefined` and non-leakage of both reply payload strings and `key`.
  - Rejected `EXEC` with failing `unwatch()` checks `cause === undefined` and non-leakage of `execDetail`, `cleanupDetail`, and `key`.
- **Finding 2 fix:** Archived `evaluate-r1.md` verbatim; reconciled `supervisor.md`, `worklog.md`, `drift.md` (Entries 3–5), and `context-pack.md` with exact S1/S2 heads, observed Round 1 route, line-count drift note, upstream brief drift note, and strict wait-for-all-CI policy before Round 2 dispatch.
- **Tier-A pre-commit review (S3):** Verified every negative case enforces the full `KvAtomicCommitUnconfirmedError` safety contract (`KvError`, `reason`, `possiblyApplied: true`, `cause: undefined`, no leaked server/cleanup/key strings), `1` EXEC attempt, `0` notifications, docs and carriers untouched since S2, `AP26_CLEAN`, and zero architecture-debt delta.
- **Local validation on S3 (all exit 0):**
  - Focused rate-limit tests (`rate-limit-gcra-redis-exec_test.ts`, `rate-limit-gcra-stores_test.ts`, `rate-limit_test.ts`): `30 passed, 0 failed, 1 ignored`
  - Scoped `run-deno-check.ts`, `run-deno-lint.ts`, `run-deno-fmt.ts` (`--root packages/service --ext ts,tsx`): `162` files, `0` findings each
  - `.llm/tools/fitness/check-doctrine.ts --root packages/service`: `FAIL=0 WARN=5 INFO=1` (`+0` delta)
  - `deno task quality:scan`: `ok: true`, `0` findings, `0` allowance failures
- **Reconcile S3:** Committed and pushed to PR #2726; waiting for ALL hosted CI jobs (including all 6 `check-test` shards + `check-test` aggregate + `quality` + docs checks) to complete green before dispatching Round 2 `codex/gpt-6.2-sol` (`xhigh`) IMPL-EVAL.
