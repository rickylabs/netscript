# Context Pack — Issue #2676 (RFC 0008 S2)

## Current State

- **Branch:** `test/rfc-0008-s2-redis-exec-gate` (PR #2726, `Closes #2676`, `Part of #2653`, milestone `0.0.10`, based on `origin/main` `13b3906094b030b1ce7687606157502e51545148`)
- **Prerequisite:** #2648 / PR #2649 merged at `13b3906094b030b1ce7687606157502e51545148` (`status:shipped`)
- **Phase:** `impl-eval` (S1 `188c17abc` + S2 complete and locally verified across `714/714` service tests and all doc/carrier gates; awaiting hosted CI and independent non-Google `codex/gpt-6.2-sol` `xhigh` IMPL-EVAL).

## Key Files

- `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` (`304` lines, `8` tests) — Gate 5b(a) inert-transport regression suite (keeps 557-line `rate-limit-gcra-stores_test.ts` untouched).
- `packages/service/README.md` (lines 842–844) — removed pre-#2648 Redis caveat.
- `docs/site/reference/service/index.md` (lines 160–163) — removed pre-#2648 Redis caveat.
- Regenerated derived carriers: `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` (only `pages/reference/service/index.md` row updated) and `packages/mcp/src/publish-assets.generated.ts`.

## Validation Commands

- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/service/tests/rate-limit-gcra-redis-exec_test.ts packages/service/tests/rate-limit-gcra-stores_test.ts packages/service/tests/rate-limit_test.ts`
- `deno run --allow-read --allow-write --allow-run .llm/tools/run-deno-test.ts -- --allow-all packages/service/tests/`
- `deno run --allow-read --allow-run .llm/tools/run-deno-check.ts --root packages/service --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-lint.ts --root packages/service --ext ts,tsx`
- `deno run --allow-read --allow-run .llm/tools/run-deno-fmt.ts --root packages/service --ext ts,tsx`
- `deno task doc:lint --root packages/service --pretty`
- `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/service`
- `deno run --allow-read --allow-run .llm/tools/fitness/audit-jsr-package.ts --root packages/service`
- `(cd packages/service && deno publish --dry-run --allow-dirty)`
- `deno task quality:scan`
- `deno task check:agent-docs-prose && deno task check:publish-assets && deno task check:assets-barrel && deno task check:mcp-export-corpus && deno task docs:links && deno task docs:accuracy && deno task docs:exports-drift && deno task docs:jsdoc-examples && deno task docs:tagline:check`
