# Worklog — fix-redis-atomic-unconfirmed--issue-2648

## Owner authorization

> Owner confirmed "yes tackle it now" on 2026-11-29. Run on **Neon** (`antigravity/gemini-4-neon`, `thought_level: "xhigh"`); keep independent separate-session IMPL-EVAL mandatory (Codex `gpt-6.2-sol` or Claude `claude-fable-5-2` `xhigh`, or Hydrogen `xhigh` for pass 2).

## Plan-Gate

- **`PLAN-EVAL: N/A`** — Re-applying reviewed PR `#2649` (`fdbef564d`) onto current `origin/main` (`80c45587c`) after Aspire 17 (`#2693`) and regenerating derived carriers (`aspire-surface-manifest.tsv`, `export-surface-corpus.generated.ts`). Contract, scope, acceptance criteria, and tests are already established in `#2648` and reviewed on `#2649`. Independent separate-session `IMPL-EVAL` remains mandatory.

## Design

1. **Public surface (`@netscript/kv`):**
   - `KvAtomicCommitUnconfirmedError` (subclass of `KvError`) with `readonly possiblyApplied = true` and `readonly reason: KvAtomicCommitUnconfirmedReason`.
   - `type KvAtomicCommitUnconfirmedReason = 'command_failed' | 'malformed_result' | 'execution_unconfirmed'`.
   - Updated `AtomicResult.ok` JSDoc documenting Redis unconfirmed-commit throws and post-commit watch separation.
2. **Domain vocabulary:**
   - `KvAtomicCommitUnconfirmedReason` finite union (`command_failed`, `malformed_result`, `execution_unconfirmed`).
   - `CommandSignalAtSettlement` (`{ abortRequested: boolean; deadlineExpired: boolean }`) and `CommandObservation` in `packages/cli/e2e`.
3. **Ports:**
   - Existing `KvStore.atomic(checks, mutations)` contract unchanged.
   - `CommandResult.signalAtSettlement?` and `CommandGateDefinition.afterCommand?` in `packages/cli/e2e`.
4. **Constants:**
   - `REDIS_ATOMIC_MAX_ATTEMPTS = 5` (existing), `INVOCATION_ARTIFACT_DIRECTORY = '.llm/tmp/e2e-invocation-diagnostics'`, allowlisted diagnostic resource/error sets in `invocation-diagnostic.ts`.
5. **Commit slices:**
   - S1: `packages/kv/` EXEC confirmation + tests + README.
   - S2: `.llm/tools/docs/` strict export-corpus controls + `packages/cli/e2e/` flat diagnostics + Aspire 17 `verify-documented-scaffold.ts` merge + `.github/workflows/e2e-cli.yml`.
   - S3: Freshly regenerated `aspire-surface-manifest.tsv` + `export-surface-corpus.generated.ts` + `.llm/runs/fix-redis-atomic-unconfirmed--issue-2648/`.
   - S4: Independent IMPL-EVAL verdict (`evaluate.md`) and close-gate / merge reconciliation.
6. **Deferred scope:**
   - Live Redis/Garnet fault injection, rollback semantics, reconnect resend/WATCH behavior, and post-merge `v0.0.10-canary.9` published-JSR verification for Cockpit `#1046`.
   - RFC 0008 S2 Gate 5b(a) (`#2676`) lands in an immediate follow-up leaf PR from `origin/main` after `#2649` merges.
7. **Contributor path:**
   - Read `packages/kv/application/errors.ts` → `packages/kv/adapters/redis/atomic-result.ts` → `packages/kv/adapters/redis.adapter.ts` (`tryCommit`) → `packages/kv/tests/redis-atomic-outcomes_test.ts`.

## Local Validation Gates (pre-push)

| Gate | Command | Result | Evidence |
| --- | --- | --- | --- |
| Focused affected unit tests | `.llm/tools/run-deno-test.ts -- --allow-all packages/kv/tests/redis-atomic-outcomes_test.ts packages/kv/tests/redis-internals_test.ts ...` | PASS | `exit 0`; `59 passed, 0 failed, 0 ignored` |
| Broad affected test suites | `.llm/tools/run-deno-test.ts -- --allow-all packages/kv/tests/ packages/cli/e2e/src/application/gates/scaffold/runtime/evidence/ ...` | PASS | `exit 0`; `264 passed, 0 failed, 51 ignored` (live-Redis-gated tests) |
| Scoped typecheck | `run-deno-check.ts --root packages/kv --root packages/cli/e2e --ext ts,tsx` + `deno check --unstable-kv .llm/tools/docs/*` | PASS | `exit 0` |
| Scoped lint | `run-deno-lint.ts --root packages/kv --ext ts,tsx` + `deno lint` on all touched `packages/cli/e2e` files | PASS | `exit 0` |
| Scoped fmt | `run-deno-fmt.ts --root packages/kv --ext ts,tsx --ignore-line-endings` + `deno fmt --check verify-documented-scaffold.ts` | PASS | `exit 0` |
| KV JSR doc lint | `deno task doc:lint --root packages/kv --pretty` | PASS | `exit 0` |
| KV JSR audit | `.llm/tools/fitness/audit-jsr-package.ts --root packages/kv --text` | PASS | `exit 0` |
| KV publish dry-run | `cd packages/kv && deno publish --dry-run --allow-dirty` | PASS | `exit 0` |
| Quality & doctrine gate | `deno task quality:gate` (`quality:scan` + `arch:check`) | PASS | `exit 0` |
| Aspire 17 version parity (phase 1 & 2) | `deno task check:aspire-version-parity` & `-- --phase 2` | PASS | `exit 0`; `expectedVersion: 17.0.0`, `checked: 1058`, `fail: 0`, `manifestFresh: true` |
| MCP export corpus | `deno task check:mcp-export-corpus` | PASS | `exit 0`; `sha256: 76581adbd2a45a7eb92a6dbed8e7ca176c2eda48c7599c3be46931038ee418fe` |
| Publish & embedded assets | `check:publish-assets`, `check:agent-docs-prose`, `check:assets-barrel` | PASS | `exit 0` |
| Docs gates | `docs:exports-drift`, `docs:jsdoc-examples`, `docs:links`, `docs:accuracy` | PASS | `exit 0` (`jsdoc: 564 checked, 0 fail`; `links: 0 broken`) |
| README fences (`packages/kv/README.md`) & CLI quality | `docs:readme-fences` (kv snippets 82, 140) + `deno task quality:cli` + `docs:tagline:check` | PASS | `packages/kv/README.md` 2/2 fences checked cleanly; `quality:cli` exit 0 (`0` lint / `0` fmt findings); `docs:tagline:check` exit 0 (`38` checked, `0` over) |

## Post-slice reconcile notes

- Reconcile (pre-push): PR `#2649` carries `Closes #2648`, `type:fix`, `priority:p1`, `area:kv`, `e2e-cli-gate`. Milestone on `#2649` is currently `Backlog / Triage` while `#2648` is on `0.0.10`; will align PR `#2649` milestone to `0.0.10` when pushing.
