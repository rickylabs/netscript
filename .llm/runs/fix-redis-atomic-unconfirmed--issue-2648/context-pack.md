# Context Pack — fix-redis-atomic-unconfirmed--issue-2648

## Current Status

- **Branch:** `fix/redis-atomic-unconfirmed` (PR `#2649`, resolves `#2648`)
- **Base:** `origin/main` (`80c45587c`, post-Aspire 17 `#2693`)
- **Phase:** Local gates complete (waiting on `docs:readme-fences` completion); ready to commit slices, push to `origin/fix/redis-atomic-unconfirmed`, run hosted CI (including Postgres `scaffold-runtime`), and dispatch independent IMPL-EVAL (`codex/gpt-6.2-sol` `xhigh`).

## What Changed

- Preserved all reviewed `packages/kv/` Redis atomic EXEC receipt confirmation code (`KvAtomicCommitUnconfirmedError`, `assertRedisAtomicResult` with ioredis 5.11.1 `[Error]` handling, `redis.adapter.ts` `tryCommit`, `mod.ts`, `types/common.ts`, `README.md`, `redis-atomic-outcomes_test.ts`).
- Preserved `.llm/tools/docs/` strict export-corpus controls and `packages/cli/e2e/` flat safe-diagnostics staging, merged cleanly with Aspire 17 `verify-documented-scaffold.ts` and `.github/workflows/e2e-cli.yml`.
- Regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` (Aspire 17.0.0, `1061` rows, `0` unmatched) and `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`.

## Next Actions

1. Record `docs:readme-fences` result and commit clean slices (S1–S3) on `fix/redis-atomic-unconfirmed`.
2. Push (`--force-with-lease`) to `origin/fix/redis-atomic-unconfirmed`, align milestone to `0.0.10`, and update PR `#2649` body.
3. Dispatch independent separate-session IMPL-EVAL (`codex/gpt-6.2-sol` `reasoningEffort: xhigh`, `isolation: worktree`) and wait for hosted CI (`quality`, 6 `check-test` shards, `scaffold-static`, `scaffold-runtime`, `scaffold-runtime-sqlite`).
4. Land `evaluate.md` (`PASS`), verify fenced `acceptance-evidence` dry-run for `#2648`, apply `status:ready-merge`, re-run `close-gate`, squash-merge PR `#2649`, and ensure `#2648` closes with `status:shipped`.
5. Immediately follow up with clean leaf PR from `origin/main` for RFC 0008 S2 (`#2676`) closing `#2676` (`Part of #2653`).
