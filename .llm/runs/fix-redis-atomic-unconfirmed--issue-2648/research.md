# Research — fix-redis-atomic-unconfirmed--issue-2648

## 1. Re-baseline against current `origin/main`

- Prior PR #2649 head: `fdbef564da76fe970861e73c42556130cc516845` (5 commits above merge-base `b91ee8719ae21b5ecaf9dc35217c6ef783b69c84`).
- Current `origin/main` head: `80c45587c` (21 commits ahead of `b91ee8719`, including Aspire 17.0.0 upgrade `#2693`, Deno 2.9.8 `#2689`, Garnet/Redis/Postgres bumps `#2690`/`#2691`, RFC 0009 S1–S4 `#2683`/`#2692`/`#2694`/`#2695`, RFC 0011–0013 `#2702`–`#2711`).
- Prior PR #2649 touched 33 files. Comparing `b91ee8719..fdbef564d` against `b91ee8719..80c45587c` shows **zero overlap in `packages/kv/`** and **exact 4-file overlap** repo-wide:
  1. `.github/workflows/e2e-cli.yml` — `main` upgraded Deno 2.9.8 and Aspire CLI 17.0.0 caches/preflights; PR #2649 adds 2 flat safe-diagnostic upload lines (`.llm/tmp/e2e-invocation-diagnostics/*-diagnostic.json`) to `scaffold-runtime` and `scaffold-runtime-sqlite`.
  2. `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` — `main` regenerated the Aspire 17.0.0 manifest; PR #2649's stale 13.5.3 rows are dropped and regenerated cleanly via `.llm/tools/validation/aspire-surface-manifest.ts` (`1061` rows, `0` unmatched, `+5/-0` with `17.0.0 fixtures`).
  3. `packages/cli/e2e/src/application/gates/scaffold/verify-documented-scaffold.ts` — `main` added `runCommandOutput()` returning `CommandOutput` (`{ stdout, stderr }`), `aspireScope`, and `workerPid()` failure diagnostics (`aspirePs`, `detachLog`, `aspireStart`, `dbSeed`); PR #2649 added `afterCommand` / `execute` seams, exported `documentedScaffoldCommand()`, and passed `--allow-env=HOME,USERPROFILE` + `repoRoot` to `cleanup.ts`. Both behaviors merge cleanly without loss: `runCommandOutput` hosts the settlement observer + `execute` seam, internal `runDocumentedScaffoldCommandOutput` feeds `runVariant` so `aspireStart`/`dbSeed` retain `{ stdout, stderr }`, and exported `documentedScaffoldCommand` delegates to it returning `Promise<string>` (preserving exact contract for `database-generate-diagnostic_test.ts`).
  4. `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` — `main` updated exports across `#2683`–`#2711`; PR #2649's stale carrier hunk is dropped and regenerated cleanly via `deno task gen:mcp-export-corpus` (`37` packages, `314` subpaths, `9503` symbols, `sha256: 76581adbd2a45a7eb92a6dbed8e7ca176c2eda48c7599c3be46931038ee418fe`).

## 2. Findings

- **KV atomic confirmation (`packages/kv/`):**
  - `packages/kv/application/errors.ts`: adds `KvAtomicCommitUnconfirmedReason` (`'command_failed' | 'malformed_result' | 'execution_unconfirmed'`) and `KvAtomicCommitUnconfirmedError extends KvError` with `readonly possiblyApplied = true` and payload-free message.
  - `packages/kv/adapters/redis/atomic-result.ts`: `assertRedisAtomicResult(result, commands)` verifies array length === `commands`, element tuple length 1..2, `command[0] instanceof Error` → `'command_failed'` (matching pinned `ioredis` 5.11.1 `wrapMultiResult` 1-element `[Error]` shape), and `command.length === 2 && command[0] === null` else `'malformed_result'`.
  - `packages/kv/adapters/redis.adapter.ts`: wraps `multi.exec()` rejection as `KvAtomicCommitUnconfirmedError('execution_unconfirmed')`, preserves `executed === null` → `'conflict'` retry loop, calls `assertRedisAtomicResult(executed, mutations.length)` before `publishChanges()`, preserves original error when `unwatch()` cleanup fails, and keeps post-commit watch notification failures non-fatal without replaying writes.
  - `packages/kv/mod.ts`: exports `KvAtomicCommitUnconfirmedError` and `type KvAtomicCommitUnconfirmedReason`.
  - `packages/kv/tests/redis-atomic-outcomes_test.ts`: inert-transport tests exercising ioredis 5.11.1 normalization fixture across success, null-EXEC conflict retry/cap, failed check mismatch, first/middle/last command failures, 9 malformed receipt shapes, rejected EXEC with failing `unwatch()` cleanup, and failing post-commit watch publication.
- **No stale Aspire 13.x literals:** Checked all 32 non-manifest files from PR #2649 (`0` matches). Both `check:aspire-version-parity` phase 1 and phase 2 pass with `ok: true`, `fail: 0`, `manifestFresh: true`.
- **No dependency or lockfile changes:** `deno.lock` and all `deno.json` manifests are untouched.

## 3. JSR surface scan (`packages/kv`)

- `deno task doc:lint --root packages/kv --pretty` — PASS (exit 0).
- `.llm/tools/fitness/audit-jsr-package.ts --root packages/kv --text` — PASS (exit 0).
- `cd packages/kv && deno publish --dry-run --allow-dirty` — PASS (exit 0, zero slow-type issues).
- `deno task docs:exports-drift` — PASS (exit 0).

## 4. Open questions / Arch-debt check

- Existing `packages/kv` debt in `.llm/harness/debt/arch-debt.md` (`bridge_test.ts` LOC, `REDIS-LEGACY-VALUE-FALLBACK`) and `packages/cli` debt are unchanged; zero new architecture debt is introduced.
- Published-canary verification of `@netscript/kv` against `v0.0.10-canary.9` (for downstream consumers) happens post-merge after release cuts `canary.9` and is explicitly out of pre-merge scope.
