# Context Pack — fix-redis-atomic-unconfirmed--issue-2648

## Current Status

- **Branch:** `fix/redis-atomic-unconfirmed` (PR `#2649`, resolves `#2648`)
- **Base:** `origin/main` (`393166564`, post-Aspire 17 `#2693` and post-`#2723` SDK browser fetch fix)
- **Phase:** `impl-eval` (Rounds 1–3 archived in `evaluate-r1.md`, `evaluate-r2.md`, `evaluate-r3.md`; baseline blocker `#2722` resolved in `#2723`; S5 rebase + Round 3 non-blocking cleanups ready for green hosted CI/E2E and final Round 4 `claudeAgent/claude-fable-5-2` `xhigh` IMPL-EVAL).

## What Changed

- **S1 (`680ebd329`):** Reviewed `packages/kv/` Redis atomic EXEC receipt confirmation (`KvAtomicCommitUnconfirmedError`, `assertRedisAtomicResult`, `redis.adapter.ts`, `mod.ts`, `types/common.ts`, `README.md`, `redis-atomic-outcomes_test.ts`).
- **S2 (`200739fce`):** `.llm/tools/docs/` strict export-corpus controls and `packages/cli/e2e/` flat safe-diagnostics staging merged with Aspire 17 `verify-documented-scaffold.ts` and `.github/workflows/e2e-cli.yml`.
- **S3 (`6a1c206e3`):** Regenerated `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` (Aspire 17.0.0, `1061` rows, `0` unmatched), `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`, and initial harness run artifacts.
- **S4 (`e7c615aae`):** Round 1 IMPL-EVAL remediation (strict sparse/undefined Redis receipts, `users`/`dashboard` scoped resources, `redis.adapter.ts` `704` lines, `verify-documented-scaffold.ts` `477` lines, `evaluate-r1.md`).
- **S5:** Clean rebase onto `origin/main` (`393166564` containing PR `#2723`) + Round 3 non-blocking cleanups (`N1`–`N6`, including `evaluate-r2.md`, `evaluate-r3.md`, header/JSDoc accuracy in `verify-documented-scaffold.ts` and `database-generate-diagnostic.ts`, and `drift.md` entries 6–7).

## Next Actions

1. Commit and force-with-lease push S5 on `fix/redis-atomic-unconfirmed`, update PR `#2649` body (remove circular `close-gate` self-reference), advance label to `status:impl-eval`, and wait for green hosted `ci` + `e2e-cli` (`scaffold-static`, `scaffold-runtime-sqlite`, `scaffold-runtime` Postgres).
2. Run independent separate-session Round 4 IMPL-EVAL (`claudeAgent/claude-fable-5-2` `effort: xhigh`, `isolation: worktree`) against the green hosted runtime proof.
3. Post Round 4 `PASS`, mirror fenced `acceptance-evidence` onto `#2648`, apply `status:ready-merge`, re-run `close-gate`, squash-merge PR `#2649`, and ensure `#2648` closes with `status:shipped`.
4. Immediately open clean leaf PR from `origin/main` for RFC 0008 S2 (`#2676`) closing `#2676` (`Part of #2653`).
