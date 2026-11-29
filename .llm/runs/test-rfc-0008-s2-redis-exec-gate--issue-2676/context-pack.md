# Context Pack — Issue #2676 (RFC 0008 S2)

## Current State

- **Branch:** `test/rfc-0008-s2-redis-exec-gate` (based on `origin/main` `13b3906094b030b1ce7687606157502e51545148`)
- **Prerequisite:** #2648 / PR #2649 merged at `13b3906094b030b1ce7687606157502e51545148` (`status:shipped`)
- **Target:** Close #2676 (`Part of #2653`) and certify RFC 0008 Gate 5b(a) + service doc caveat removal.

## Key Files

- `packages/service/tests/rate-limit-gcra-redis-exec_test.ts` — new Gate 5b(a) inert-transport regression suite (avoids growing 557-line `rate-limit-gcra-stores_test.ts`).
- `packages/service/README.md` (lines 842–843) — remove pre-#2648 Redis caveat.
- `docs/site/reference/service/index.md` (lines 160–162) — remove pre-#2648 Redis caveat.
- Derived doc/publish carriers (regenerated if changed): `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`, `packages/cli/src/kernel/assets/agent-docs.generated.ts`, `packages/mcp/src/publish-assets.generated.ts`.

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
