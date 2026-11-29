# Context Pack — fix-redis-atomic-unconfirmed--issue-2648

## Current Status

- **Branch:** `fix/redis-atomic-unconfirmed` (PR `#2649`, resolves `#2648`)
- **Base:** `origin/main` (`80c45587c`, post-Aspire 17 `#2693`)
- **Phase:** `impl-eval` (Round 1 `FAIL_FIX` archived in `evaluate-r1.md`; S4 remediation complete and verified locally; dispatching Round 2 independent IMPL-EVAL on `codex/gpt-6.2-sol` `xhigh` + hosted CI).

## What Changed

- **S1 (`56ec06269`):** Reviewed `packages/kv/` Redis atomic EXEC receipt confirmation (`KvAtomicCommitUnconfirmedError`, `assertRedisAtomicResult`, `redis.adapter.ts`, `mod.ts`, `types/common.ts`, `README.md`, `redis-atomic-outcomes_test.ts`).
- **S2 (`a80920e03`):** `.llm/tools/docs/` strict export-corpus controls and `packages/cli/e2e/` flat safe-diagnostics staging merged with Aspire 17 `verify-documented-scaffold.ts` and `.github/workflows/e2e-cli.yml`.
- **S3 (`eb9573f83`):** Regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` (Aspire 17.0.0, `1061` rows, `0` unmatched), `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, and initial harness run artifacts.
- **S4 (Round 1 IMPL-EVAL remediation):**
  - Tightened `assertRedisAtomicResult` to reject sparse outer arrays, sparse inner tuples, and `[null, undefined]` details as `malformed_result` (preserving `[null, null]` and `[Error]`), and extracted `execRedisAtomic`/`unwatchRedisSafely` into `atomic-result.ts` (restoring `redis.adapter.ts` to baseline `704` lines).
  - Bound `documentedDatabaseGenerateEvidence` to `DOCUMENTED_SCAFFOLD_SCOPED_RESOURCES = ['users', 'dashboard']` and moved shared observed-command execution helpers into `database-generate-diagnostic.ts` (`264` lines), bringing `verify-documented-scaffold.ts` to `477` lines (`<= 500`).
  - Added 5 regression tests (`64/64` focused tests passing, `0` ignored), scrubbed AP-26 downstream names from tracked run prose, removed ineligible same-family fallback from `supervisor.md`/`drift.md`, archived `evaluate-r1.md`, and recorded substantive Tier-A slice reviews in `worklog.md`.

## Next Actions

1. Commit S4 on `fix/redis-atomic-unconfirmed`, push to `origin`, and post Round 1 IMPL-EVAL + S4 slice comments on PR `#2649`.
2. Run independent separate-session Round 2 IMPL-EVAL (`codex/gpt-6.2-sol` `reasoningEffort: xhigh`, `isolation: worktree`) and wait for full hosted CI (including Postgres `scaffold-runtime` and SQLite `scaffold-runtime-sqlite`).
3. Land Round 2 `evaluate.md` (`PASS`), verify fenced `acceptance-evidence` dry-run for `#2648`, apply `status:ready-merge`, re-run `close-gate`, squash-merge PR `#2649`, and ensure `#2648` closes with `status:shipped`.
4. Immediately open clean leaf PR from `origin/main` for RFC 0008 S2 (`#2676`) closing `#2676` (`Part of #2653`).
