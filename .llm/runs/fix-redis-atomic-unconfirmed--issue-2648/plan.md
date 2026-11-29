# Plan — fix-redis-atomic-unconfirmed--issue-2648

## Scope and Archetype

- **Issue / PR:** Resolves `#2648` via PR `#2649` (`fix/redis-atomic-unconfirmed`), unblocking `v0.0.10-canary.9`, Cockpit PR `#1046`, and RFC 0008 S2 `#2676`.
- **Primary archetype:** `ARCHETYPE-2-integration.md` (`packages/kv` Redis adapter ports/adapters/errors).
- **Secondary archetype:** `ARCHETYPE-6-cli-tooling.md` (`packages/cli/e2e` flat safe-diagnostics staging and `.llm/tools/docs` export-corpus strict mode).
- **Scope overlay:** `SCOPE-docs.md` (`packages/kv/README.md` and generated MCP export corpus).
- **Current doctrine verdict:** `Refactor` (`packages/kv`), `Restructure` (`packages/cli`).

## PLAN-EVAL Selection

- **`PLAN-EVAL: N/A`** — Re-applying an already source-reviewed and approved PR (`#2649`, prior head `fdbef564d`) onto current `origin/main` (`80c45587c`) after Aspire 17 (`#2693`) and regenerating derived carriers (`aspire-surface-manifest.tsv`, `export-surface-corpus.generated.ts`). Contract, scope, acceptance criteria, and gates are already locked in `#2648` and `#2649`; independent separate-session **IMPL-EVAL** remains mandatory before merge.

## Locked Architecture Decisions

1. **Preserve reviewed KV EXEC confirmation contract verbatim:** Export `KvAtomicCommitUnconfirmedError` (`possiblyApplied: true`, payload-free `reason`: `'command_failed' | 'malformed_result' | 'execution_unconfirmed'`) from `@netscript/kv`, validate all command receipts in `assertRedisAtomicResult()` including ioredis 5.11.1 `[Error]` 1-element tuples, preserve `null` EXEC optimistic-conflict retries, never let `unwatch()` cleanup failures mask original uncertainty, and keep post-commit watch notification failures non-fatal without write replay.
2. **Preserve reviewed flat safe-diagnostics staging and export-corpus controls:** Retain `.llm/tools/docs/*` strict-mode controls, `packages/cli/e2e` flat `.llm/tmp/e2e-invocation-diagnostics/*-diagnostic.json` staging, and direct command ownership.
3. **Clean Aspire 17 merge for `verify-documented-scaffold.ts` and `.github/workflows/e2e-cli.yml`:** Preserve all Aspire 17 `origin/main` additions (`runCommandOutput` returning `CommandOutput`, `aspireScope`, `workerPid` diagnostics, Aspire 17.0.0 CI caches/preflights) alongside PR `#2649`'s `afterCommand` / `documentedScaffoldCommand` evidence observer, `--allow-env=HOME,USERPROFILE` + `repoRoot` cleanup args, and 2 flat diagnostic artifact upload globs.
4. **Regenerate derived carriers cleanly on `origin/main`:** Drop stale pre-Aspire-17 manifest/corpus hunks and regenerate `.llm/tools/validation/fixtures/aspire-surface-manifest.tsv` (`17.0.0`) and `packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts` via repo generators.

## Required Gates (Archetype 2 + 6 + Docs)

- Static & test wrappers: `run-deno-check.ts`, `run-deno-test.ts`, `run-deno-lint.ts`, `run-deno-fmt.ts`.
- JSR & publishability: `deno task doc:lint --root packages/kv`, `audit-jsr-package.ts --root packages/kv`, `deno publish --dry-run --allow-dirty` in `packages/kv`.
- Quality & doctrine: `deno task quality:gate` (`quality:scan` + `arch:check`), `deno task check:aspire-version-parity` (phase 1 & phase 2).
- Derived carriers & docs: `check:mcp-export-corpus`, `check:publish-assets`, `check:assets-barrel`, `check:agent-docs-prose`, `docs:exports-drift`, `docs:jsdoc-examples`, `docs:readme-fences`, `docs:links`, `docs:accuracy`.
- Hosted CI: full `ci` (`quality`, all 6 `check-test` shards, `close-gate`), `code-quality`, `e2e-cli` (`scaffold-static`, `scaffold-runtime (aspire + docker + postgres)`, `scaffold-runtime-sqlite`).
- Independent separate-session `IMPL-EVAL` (`PASS`) on exact final head before `status:ready-merge` and squash-merge.

## Commit Slices

1. **S1 (`fix(kv)`):** Redis atomic EXEC receipt confirmation, `KvAtomicCommitUnconfirmedError`, README, and inert-transport tests (`packages/kv/**`).
2. **S2 (`chore(validation)`):** Export-corpus strict-mode helpers, flat E2E invocation diagnostics, Aspire 17 `verify-documented-scaffold.ts` merge, and `.github/workflows/e2e-cli.yml` artifact globs.
3. **S3 (`chore(generated)`):** Freshly regenerated Aspire 17 `aspire-surface-manifest.tsv` and MCP `export-surface-corpus.generated.ts`, plus `.llm/runs/fix-redis-atomic-unconfirmed--issue-2648/` harness artifacts.
4. **S4 (`docs(harness)`):** Independent IMPL-EVAL verdict (`evaluate.md`) + final `worklog.md`/`context-pack.md` update before `status:ready-merge`.

## Risk Register

| Risk | Mitigation |
| --- | --- |
| Aspire 17 `verify-documented-scaffold.ts` regression from merge | Preserve `CommandOutput` return path for `aspireStart`/`dbSeed` while keeping `documentedScaffoldCommand` returning `Promise<string>` and verified by `database-generate-diagnostic_test.ts` + hosted `scaffold-runtime` Postgres/SQLite E2E. |
| Stale Aspire 13.x literals failing parity phase 2 | Regenerated `aspire-surface-manifest.tsv` via `aspire-surface-manifest.ts` and verified both phase 1 and phase 2 exit 0 (`manifestFresh: true`). |
| Close-gate blocking merge on unchecked #2648 box or DoD box | Provide fenced `acceptance-evidence` block + verified CI/IMPL-EVAL evidence, dry-run `mirror-acceptance-evidence.ts` before labeling `status:ready-merge`, and verify `close-gate` passes live. |

## Arch-Debt & Deferred Scope

- **Arch-debt:** Zero new debt introduced; existing `packages/kv` and `packages/cli` entries remain unchanged.
- **Deferred (post-merge):** Published-canary verification of `jsr:@netscript/kv@0.0.10-canary.9` against `redis-atomic-outcomes_test.ts` and downstream Cockpit PR `#1046` handoff happen after the release captain cuts `v0.0.10-canary.9`.
