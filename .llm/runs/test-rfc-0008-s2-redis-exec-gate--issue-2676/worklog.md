# Worklog — Issue #2676 (RFC 0008 S2)

## Owner Authorization & Routing

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

- **Workload Tier / Profile:** `straightforward` (`PLAN-EVAL: N/A`; `IMPL-EVAL` max 5 rounds, notify owner after 3).
- **Builder Route (requested & observed):** `antigravity` / Google `gemini-4-neon`, `thought_level: "xhigh"`, session `5ca0ebbe-8375-4460-b78f-590c5bb8da22`.
- **Evaluator Route:** Independent separate-session non-Google `codex/gpt-6.2-sol` (`reasoningEffort: "xhigh"`) or `claudeAgent/claude-fable-5-2` (`effort: "xhigh"`); Google-family evaluators are excluded under `.llm/harness/workflow/lane-policy.md` rule 1.
- **PLAN-EVAL:** `N/A` — RFC 0008 (`rfcs/0008-rolling-service-quotas.md:1050`) and issue #2676 already specify the exact Gate 5b(a) contract and doc updates; no production runtime code or public API changes.

## Design

1. **Test isolation (`packages/service/tests/rate-limit-gcra-redis-exec_test.ts`):**
   - Dedicated test file (`<= 300` lines) keeping `rate-limit-gcra-stores_test.ts` (`557` lines) untouched.
   - Inert Redis client fixture models pinned `ioredis@5.11.1` `wrapMultiResult` (`Error` -> `[error]`, value -> `[null, value]`), backed by an in-memory key-value map for `get`/`mget` and recording `watch`, `unwatch`, `multi` (`set`/`psetex`/`del`/`exec`), and `pipeline` (`publish`/`exec`) calls without opening sockets.
   - Exercises the public `createKvRateLimitStore(kv, { prefix: ['rfc0008-gate5ba'], policy: { kind: 'gcra' } })` entrypoint end-to-end across confirmed commit, `command_failed` (on initial admission and on update of an existing record), `malformed_result` (`[null, undefined]`, sparse tuple, wrong length), `execution_unconfirmed` (with failing `unwatch()`), and optimistic `null` `EXEC` conflict retry.
2. **Documentation updates:**
   - Update `packages/service/README.md:842-843` and `docs/site/reference/service/index.md:160-162` to remove the pre-#2648 caveat and describe `RedisKvAdapter`'s confirmed `MULTI`/`EXEC` receipt validation (`KvAtomicCommitUnconfirmedError`).
   - Regenerate affected derived doc/publish carriers cleanly if required by `check:agent-docs-prose`, `check:publish-assets`, and `check:assets-barrel`.

## Slice Log & Reconcile Notes

### S1 — Harness run setup & draft PR (`188c17abc`, 2026-11-29)
- Verified prerequisite #2648 / PR #2649 merged on `origin/main` at `13b3906094b030b1ce7687606157502e51545148` (`status:shipped`).
- Updated issue #2676 to `status:impl` and milestone `0.0.10`.
- Branched `test/rfc-0008-s2-redis-exec-gate` cleanly from `origin/main` (`13b390609`).
- Created `.llm/runs/test-rfc-0008-s2-redis-exec-gate--issue-2676/` run artifacts before any code or doc edits, committed S1 (`188c17abc`), opened draft PR #2726 (`Closes #2676`, `Part of #2653`), and posted `[PHASE: PLAN]`.
- **Reconcile S1:** Artifacts match `straightforward` profile; no source drift.

### S2 — Gate 5b(a) inert-transport regression suite, service docs, & derived carriers (2026-11-29)
- **Implementation:**
  - Added `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` (`304` lines, `8` tests) exercising `createKvRateLimitStore(kv, { prefix: ['rfc0008-gate5ba'], policy: { kind: 'gcra' } })` over `RedisKvAdapter` with an inert `ioredis@5.11.1`-faithful transport:
    1. Positive control: confirmed `EXEC` (`[null, 'OK']`) admits and persists GCRA state; subsequent denied request performs zero extra `EXEC` writes.
    2. Gate 5b(a) command error (`[new Error(privateDetail)]`): throws `KvAtomicCommitUnconfirmedError` (`instanceof KvError`, `reason === 'command_failed'`, `possiblyApplied === true`, `cause === undefined`, message excludes server payload detail), `1` EXEC attempt (no CAS retry), `0` notifications, never admits.
    3. Existing GCRA key update command error: throws `KvAtomicCommitUnconfirmedError` (`command_failed`) without CAS retry or admission.
    4. Malformed/missing `EXEC` replies (`[null, undefined]`, sparse inner tuple, wrong-length reply): throw `KvAtomicCommitUnconfirmedError` (`malformed_result`, `possiblyApplied === true`), `1` EXEC attempt, `0` notifications.
    5. Rejected `EXEC` with failing `unwatch()` cleanup: throws `KvAtomicCommitUnconfirmedError` (`execution_unconfirmed`, `possiblyApplied === true`, `cause === undefined`), `1` EXEC attempt, `1` `unwatch`, `0` notifications.
    6. Optimistic `WATCH` conflict control (`null` EXEC attempt 1 -> `[null, 'OK']` attempt 2): retries and commits (`attempts === 2`, `{ allowed: true, resetAt: 31_000 }`).
  - Removed pre-#2648 Redis rolling-quota caveats from `packages/service/README.md:842-843` and `docs/site/reference/service/index.md:160-162`, documenting `RedisKvAdapter`'s confirmed `MULTI`/`EXEC` receipt validation (`KvAtomicCommitUnconfirmedError`).
  - Regenerated derived doc/publish carriers (`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` — only `pages/reference/service/index.md` row changed — and `packages/mcp/src/publish-assets.generated.ts`).
- **Tier-A pre-commit review (S2):** Verified strict scope (test file + 2 docs + 2 matching regenerated carriers + run artifacts), zero growth on 557-line `rate-limit-gcra-stores_test.ts`, zero production runtime or public export changes, zero lock churn, AP-1..AP-26 clear (no downstream consumer references), and exact prerequisite `#2648` merge provenance (`13b390609`).
- **Local validation (all exit 0):**
  - Standalone Gate 5b(a) test file (`rate-limit-gcra-redis-exec_test.ts`): `8 passed, 0 failed, 0 ignored`
  - Focused rate-limit test files (`rate-limit-gcra-redis-exec_test.ts`, `rate-limit-gcra-stores_test.ts`, `rate-limit_test.ts`): `30 passed, 0 failed, 1 ignored` (live-Redis-gated 5b(b)-(c))
  - Full `packages/service/tests/`: `714 passed, 0 failed, 3 ignored`
  - Scoped `run-deno-check.ts`, `run-deno-lint.ts`, `run-deno-fmt.ts` (`--root packages/service --ext ts,tsx`): `162` files, `0` findings each
  - `deno task doc:lint --root packages/service --pretty`: `0` errors across all `8` entrypoints
  - `.llm/tools/fitness/check-doctrine.ts --root packages/service`: `FAIL=0 WARN=5 INFO=1` (`+0` delta)
  - `.llm/tools/fitness/audit-jsr-package.ts --root packages/service` & `(cd packages/service && deno publish --dry-run --allow-dirty)`: OK
  - `deno task quality:scan`: `ok: true`, `0` findings, `0` allowance failures
  - `check:publish-assets`, `check:agent-docs-prose`, `check:mcp-export-corpus`, `docs:links`, `docs:accuracy`, `docs:exports-drift`, `docs:jsdoc-examples` (`573` checked, `0` failures), `docs:tagline:check` (`38/38` OK): all exit `0`
- **Reconcile S2:** Ready to commit S2, confirm `deno task check:assets-barrel` exit 0 on the committed tree, push PR #2726, mark ready for review (`status:impl-eval`), wait for green hosted `ci`, and dispatch independent non-Google `codex/gpt-6.2-sol` (`xhigh`) `IMPL-EVAL`.
