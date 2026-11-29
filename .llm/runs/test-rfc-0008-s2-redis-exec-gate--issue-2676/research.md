# Research — Issue #2676 (RFC 0008 S2)

## Prerequisite Verification

- Issue #2648 (`Redis atomic: reject unconfirmed EXEC command results`) was resolved by PR #2649 and squash-merged to `origin/main` at `13b3906094b030b1ce7687606157502e51545148` (closed with `status:shipped`, milestone `0.0.10`).
- `RedisKvAdapter.atomic()` now validates every `MULTI`/`EXEC` command receipt through `execRedisAtomic` / `assertRedisAtomicResult` and throws a payload-free `KvAtomicCommitUnconfirmedError` (`instanceof KvError`, `possiblyApplied: true`) on:
  - `command_failed` (pinned `ioredis@5.11.1` `wrapMultiResult` 1-element `[Error]` tuples or `[Error, detail]`),
  - `malformed_result` (non-array, wrong length, sparse outer array, sparse inner tuple, `[null, undefined]`),
  - `execution_unconfirmed` (rejected `EXEC`),
  while keeping `null` `EXEC` optimistic-conflict retries bounded (`5` attempts) and keeping cleanup (`unwatch`) failures from masking the original error.

## RFC 0008 Gate 5b(a) & Code Surface

- `rfcs/0008-rolling-service-quotas.md:1050` specifies Gate 5b(a):
  > Command error inside Redis `MULTI`/`EXEC` throws and NEVER returns `{ allowed: true }`.
- `packages/service/src/rate-limit/adapters/kv-rate-limit-store.ts:102-131` executes GCRA reservations via:
  1. `kv.get(key)` (calls `client.get(redisKey)` on `RedisKvAdapter`),
  2. `evaluateGcra(prepared, stored)`,
  3. `kv.atomic([{ key, versionstamp }], [{ type: 'set', key, value: evaluation.nextState, expireIn: evaluation.expireIn }])` (calls `watch`, `mget`, `multi` -> `psetex` -> `exec`, `unwatch`, and `pipeline` -> `publish` -> `exec` on `RedisKvAdapter`).
- Gate 5b(b)–(c) live in `packages/service/tests/rate-limit-gcra-stores_test.ts:487-557` (`557` lines, already over the 500-line F-1 threshold). Adding Gate 5b(a) in a dedicated peer file `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` preserves zero AP-1/F-1 growth and matches existing naming (`rate-limit-gcra-{domain,boundaries,middleware,stores}_test.ts`).

## Pre-#2648 Doc Caveats to Remove

Repository-wide grep (`git grep -n "2648" packages/ docs/ ':!*.generated.ts'`) confirms exactly two non-generated documentation files carry the pre-#2648 caveat:

1. `packages/service/README.md:842-843`
2. `docs/site/reference/service/index.md:160-162`

## Derived Carriers & Baseline Doctrine

- Editing `packages/service/README.md` and `docs/site/reference/service/index.md` may require regenerating derived doc/publish assets (`deno task gen:agent-docs-prose`, `deno task gen:publish-assets`, `deno task gen:assets-barrel`) and checking `check:agent-docs-prose`, `check:publish-assets`, `check:assets-barrel`, `check:mcp-export-corpus`, `docs:links`, `docs:accuracy`, `docs:exports-drift`, `docs:jsdoc-examples`, and `docs:tagline:check`.
- Baseline `.llm/tools/fitness/check-doctrine.ts --root packages/service`: `FAIL=0 WARN=5 INFO=1` (unchanged by test/docs slice).
- No public TypeScript API surface or `deno.lock` changes.
