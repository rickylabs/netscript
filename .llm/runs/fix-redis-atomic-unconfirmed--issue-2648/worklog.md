# Worklog — fix-redis-atomic-unconfirmed--issue-2648

## Owner authorization

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

## Plan-Gate

- **`PLAN-EVAL: N/A`** — Re-applying reviewed PR `#2649` (`fdbef564d`) onto current `origin/main` (`80c45587c`) after Aspire 17 (`#2693`) and regenerating derived carriers (`aspire-surface-manifest.tsv`, `export-surface-corpus.generated.ts`). Contract, scope, acceptance criteria, and tests are already established in `#2648` and reviewed on `#2649`. Independent separate-session `IMPL-EVAL` remains mandatory. (Process-order drift from Round 1 is recorded transparently in `drift.md` #4.)

## Design

1. **Public surface (`@netscript/kv`):**
   - `KvAtomicCommitUnconfirmedError` (subclass of `KvError`) with `readonly possiblyApplied = true` and `readonly reason: KvAtomicCommitUnconfirmedReason`.
   - `type KvAtomicCommitUnconfirmedReason = 'command_failed' | 'malformed_result' | 'execution_unconfirmed'`.
   - Updated `AtomicResult.ok` JSDoc documenting Redis unconfirmed-commit throws and post-commit watch separation.
2. **Domain vocabulary:**
   - `KvAtomicCommitUnconfirmedReason` finite union (`command_failed`, `malformed_result`, `execution_unconfirmed`).
   - `CommandSignalAtSettlement` (`{ abortRequested: boolean; deadlineExpired: boolean }`), `CommandObservation`, `ObservedCommandOutput`, `DocumentedScaffoldCommandInput`, and `DocumentedScaffoldCommandSeams` in `packages/cli/e2e`.
3. **Ports:**
   - Existing `KvStore.atomic(checks, mutations)` contract unchanged.
   - `CommandResult.signalAtSettlement?` and `CommandGateDefinition.afterCommand?` in `packages/cli/e2e`.
4. **Constants:**
   - `REDIS_ATOMIC_MAX_ATTEMPTS = 5` (existing), `INVOCATION_ARTIFACT_DIRECTORY = '.llm/tmp/e2e-invocation-diagnostics'`, `DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES = ['users', 'dashboard']`, allowlisted diagnostic resource/error sets in `invocation-diagnostic.ts`.
5. **Commit slices:**
   - S1 (`56ec06269`): `packages/kv/` EXEC confirmation + tests + README.
   - S2 (`a80920e03`): `.llm/tools/docs/` strict export-corpus controls + `packages/cli/e2e/` flat diagnostics + Aspire 17 `verify-documented-scaffold.ts` merge + `.github/workflows/e2e-cli.yml`.
   - S3 (`eb9573f83`): Freshly regenerated `aspire-surface-manifest.tsv` + `export-surface-corpus.generated.ts` + `.llm/runs/fix-redis-atomic-unconfirmed--issue-2648/`.
   - S4 (Round 1 IMPL-EVAL remediation): Strict sparse-array / `undefined` receipt detail rejection, `execRedisAtomic`/`unwatchRedisSafely` extraction (`redis.adapter.ts` back to `704` baseline lines), `users`/`dashboard` trusted scope binding + observed-command helper extraction (`verify-documented-scaffold.ts` reduced to `477` lines), AP-26 scrubbing, route fix, and `evaluate-r1.md` archive.
   - S5 (`docs(harness)`): Round 2 independent IMPL-EVAL `PASS` verdict (`evaluate.md`) + close-gate / merge reconciliation.
6. **Deferred scope:**
   - Live Redis/Garnet fault injection, rollback semantics, reconnect resend/WATCH behavior, and post-merge `v0.0.10-canary.9` published-JSR verification for downstream consumers.
   - RFC 0008 S2 Gate 5b(a) (`#2676`) lands in an immediate follow-up leaf PR from `origin/main` after `#2649` merges.
7. **Contributor path:**
   - Read `packages/kv/application/errors.ts` → `packages/kv/adapters/redis/atomic-result.ts` → `packages/kv/adapters/redis.adapter.ts` (`tryCommit`) → `packages/kv/tests/redis-atomic-outcomes_test.ts`.

## Tier-A Slice Reviews

- **S1 (`56ec06269`, retroactive reconciliation — refined in S4):** Verified `KvAtomicCommitUnconfirmedError` inherits `KvError`, exposes payload-free `reason` and `possiblyApplied: true` without `cause`, preserves `null` EXEC optimistic-conflict retries (5 attempts) and check-mismatch `{ ok: false }`, and leaves post-commit watch publication non-fatal without write replay. Round 1 IMPL-EVAL (`evaluate-r1.md`) identified sparse-tuple / `[null, undefined]` acceptance and `+14` lines on `redis.adapter.ts`; both fixed in S4.
- **S2 (`a80920e03`, retroactive reconciliation — refined in S4):** Verified Aspire 17 `origin/main` additions (`CommandOutput`, `aspireScope`, `workerPid` diagnostics, Aspire 17.0.0 CI caches/preflights) were preserved alongside flat `.llm/tmp/e2e-invocation-diagnostics/*-diagnostic.json` uploads, direct command ownership, and strict export-corpus controls. Round 1 IMPL-EVAL identified missing `'users'` in documented observer `scopedResources` and `verify-documented-scaffold.ts` crossing 500 lines (`588`); both fixed in S4.
- **S3 (`eb9573f83`, retroactive reconciliation — refined in S4):** Verified Aspire 17.0.0 manifest (`1061` rows, `0` unmatched, `manifestFresh: true`) and MCP export corpus (`37` packages, `314` subpaths, `9503` symbols) regenerated cleanly from committed source. Round 1 IMPL-EVAL identified AP-26 downstream consumer names and ineligible same-family fallback in `supervisor.md`/`drift.md`; all fixed in S4.
- **S4 (pre-sign-off substantive review before commit):**
  - Reviewed `packages/kv/adapters/redis/atomic-result.ts` (`80` lines): `assertRedisAtomicResult` now checks `Object.hasOwn(result, index)`, `Object.hasOwn(command, 0)`, `Object.hasOwn(command, 1)`, and `command[1] !== undefined`, rejecting sparse outer arrays, sparse inner tuples, and `[null, undefined]` (including ioredis normalized `undefined`) as `malformed_result` while preserving `[null, null]` bulk-null details and `[Error]` `command_failed`. `execRedisAtomic` and `unwatchRedisSafely` isolate EXEC/cleanup without changing behavior, restoring `packages/kv/adapters/redis.adapter.ts` to exact baseline `704` lines (zero deepened F-1/AP-1 violation).
  - Reviewed `packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/database-generate-diagnostic.ts` (`264` lines) and `verify-documented-scaffold.ts` (`477` lines): `DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES = ['users', 'dashboard']` binds the documented observer to its real fixture resources while refusing foreign names and foreign AppHosts; `runObservedCommand` and `runDocumentedScaffoldCommandOutput` keep `verify-documented-scaffold.ts` well below the 500-line F-1 cap without adding new files in `scaffold/` or `runtime/evidence/`.
  - Reviewed tests: `packages/kv/tests/redis-atomic-outcomes_test.ts` adds 4 malformed-receipt controls (sparse inner tuple, `[null, undefined]`, ioredis normalized `undefined`, sparse outer array); `database-generate-diagnostic_test.ts` adds documented `users`/`dashboard`/foreign-resource/foreign-host assertions.
  - Reviewed run artifacts: `evaluate-r1.md` archived verbatim, AP-26 consumer references scrubbed (`0` matches across `.llm/runs/fix-redis-atomic-unconfirmed--issue-2648/`), and `supervisor.md`/`drift.md` restrict all IMPL-EVAL rounds to different-vendor-family evaluators.

## Local Validation Gates (S4 pre-push)

| Gate | Command | Result | Evidence |
| --- | --- | --- | --- |
| Focused affected unit tests | `.llm/tools/run-deno-test.ts -- --allow-all` (9 affected test files) | PASS | `exit 0`; `64 passed, 0 failed, 0 ignored` (`3018ms`) |
| Broad affected test suites (S3 baseline) | `.llm/tools/run-deno-test.ts -- --allow-all packages/kv/tests/ ...` | PASS | `exit 0`; `264 passed, 0 failed, 51 ignored` (live-Redis-gated tests) |
| Scoped typecheck | `run-deno-check.ts --root packages/kv --root packages/cli/e2e --ext ts,tsx` + `deno check --unstable-kv .llm/tools/docs/*` | PASS | `exit 0`; `394` files selected, `0` diagnostics |
| Scoped lint | `run-deno-lint.ts --root packages/kv --ext ts,tsx` + `deno lint` on touched `packages/cli/e2e` files | PASS | `exit 0`; `63` KV + touched CLI E2E files, `0` findings |
| Scoped fmt | `run-deno-fmt.ts --root packages/kv --ext ts,tsx --ignore-line-endings` + `deno fmt --check` on touched CLI E2E files | PASS | `exit 0`; `0` findings |
| KV JSR doc lint | `deno task doc:lint --root packages/kv --pretty` | PASS | `exit 0`; `0` errors across all 4 entrypoints (`./kvdex.ts`, `./mod.ts`, `./redis.ts`, `./src/testing/mod.ts`) |
| Private CLI E2E doc-lint baseline | `packages/cli/e2e` (`publish: false`) | BASELINE | `93` pre-existing diagnostics carried unchanged from `origin/main` (`+0` added by diff) |
| KV JSR audit & publish dry-run | `audit-jsr-package.ts --root packages/kv --text` + `cd packages/kv && deno publish --dry-run --allow-dirty` | PASS | `exit 0`; raw dry-run zero slow-type diagnostics |
| Quality & CLI quality | `deno task quality:scan` + `deno task quality:cli` | PASS | `exit 0`; `0` quality scan findings, `0` CLI lint/fmt findings |
| Doctrine fitness & file sizes | `check-doctrine.ts --root packages/kv --root packages/cli/e2e` + `wc -l` | PASS | `exit 0`; `redis.adapter.ts` `704` (`=== 704` baseline), `atomic-result.ts` `80`, `verify-documented-scaffold.ts` `477` (`<= 500`), `database-generate-diagnostic.ts` `264` (`< 300`); zero new or deepened AP-1/F-1 warnings |
| Aspire 17 version parity (phase 1 & 2) | `deno task check:aspire-version-parity` & `-- --phase 2` | PASS | `exit 0`; `expectedVersion: 17.0.0`, `checked: 1058`, `fail: 0`, `manifestFresh: true` |
| MCP export corpus | `deno task check:mcp-export-corpus` | PASS | `exit 0`; `sha256: 76581adbd2a45a7eb92a6dbed8e7ca176c2eda48c7599c3be46931038ee418fe` |
| Publish & embedded assets | `check:publish-assets`, `check:agent-docs-prose`, `check:assets-barrel` | PASS | `exit 0` |
| Docs gates | `docs:exports-drift`, `docs:jsdoc-examples`, `docs:links`, `docs:accuracy`, `docs:tagline:check`, KV README fences (lines 82, 140) | PASS | `exit 0` (`jsdoc: 564 checked, 0 fail`; `links: 0 broken`; `tagline: 38/38 OK`) |

## Post-slice reconcile notes

- Reconcile (S3 → Round 1): PR `#2649` pushed at `eb9573f83`, milestone aligned to `0.0.10`, label `status:impl-eval`. Hosted CI passed `quality`, `code-quality`, `scaffold-static`, `build`, and `breaking-migration` (`desktop-native-linux` reported success via policy skip); `scaffold-runtime-sqlite` passed 105/106 gates and failed solely on `behavior.service-client-refetch`, later diagnosed as a baseline `#2703` (`80c45587c`) browser `Illegal invocation` regression in `packages/sdk/src/internal/fetch-rpc-link.ts` (tracked in `#2722`, fixed in PR `#2723` `393166564`). Independent Codex `gpt-6.2-sol` (`xhigh`) Round 1 IMPL-EVAL returned `FAIL_FIX` (`evaluate-r1.md`).
- Reconcile (S4 → Rounds 2 & 3): All 4 blocking + 2 non-blocking Round 1 findings fixed in S4 (`3173baf8b`) with `64/64` focused tests green and zero AP-1/AP-26/F-1 regressions. Independent Round 2 (`codex/gpt-6.2-sol` `xhigh`, `evaluate-r2.md`) verified all source, probe, static, fitness, and anti-pattern checks passed while returning `FAIL_FIX` on process history and pending runtime/close-gate checks. Independent Round 3 (`claudeAgent/claude-fable-5-2` `xhigh`, `evaluate-r3.md`) verified all code/tests/probe (`27/27`)/static/doctrine/AP-1..AP-26 checks passed on `3173baf8b`, independently confirmed the baseline `#2703` `options.transportFetch` Chromium `Illegal invocation` bug (`#2722`), and returned `FAIL_FIX` solely on the red baseline runtime lanes (B1: SQLite `105/106` & Postgres `113/114` failing `behavior.service-client-refetch`) and consequent `close-gate` (B2), plus 6 non-blocking notes (`N1`–`N6`; Round 3 of 5 owner notification recorded).
- Reconcile (S5 — post-`#2723` rebase & Round 3 cleanup):
  - Fixed baseline regression `#2722` in dedicated leaf PR `#2723` (merged to `main` at `393166564`, proving SQLite `116/116` and Postgres `124/124` green with `behavior.service-client-refetch` passing on first attempt).
  - Rebased `fix/redis-atomic-unconfirmed` cleanly onto `origin/main` (`393166564`) with zero conflicts (`680ebd329`, `200739fce`, `6a1c206e3`, `e7c615aae`).
  - Addressed Round 3 non-blocking findings (`N1`–`N6`): corrected `worklog.md` (`N1`, `N2`), updated `documentedScaffoldCommand` JSDoc in `verify-documented-scaffold.ts` (`N3`, `477` lines unchanged), updated `database-generate-diagnostic.ts` file/function headers (`N4`, `264` lines unchanged), noted strict export-corpus CLI flags (`N5`, planned decision 2), and archived `evaluate-r2.md` and `evaluate-r3.md` plus `drift.md` entries 6–7 (`N6`).
  - Tier-A pre-commit review (S5): verified zero code-behavior drift on KV or CLI E2E, line counts unchanged (`redis.adapter.ts` `704`, `verify-documented-scaffold.ts` `477`, `database-generate-diagnostic.ts` `264`), `AP26_CLEAN`, and all derived carriers fresh (`check:mcp-export-corpus` `sha256: cff19df5afd56329d5479fec5232fe06c1ea7ac4b6b3ad87ee77e388bd6a7ae8` `37` packages / `315` subpaths / `9521` symbols, `check:aspire-version-parity` phase 1 & 2 `manifestFresh: true`, `check:publish-assets`, `check:assets-barrel`, `check:agent-docs-prose` all exit 0).
