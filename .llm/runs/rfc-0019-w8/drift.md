# Drift Log — RFC 0019 W8 (`#2798`)

- **Run:** `.llm/runs/rfc-0019-w8/`
- **Base:** `origin/next` (`3d987ecfe946f24c2030aa4d35ea6d7806c33670`)

## Recorded Baseline Diversions / Constraints

1. **Aspire Dashboard Read API Metrics Surface (`nativeMetrics: 'dashboard_only'`):**
   - Aspire 17's supported HTTP dashboard read API exposes `/api/telemetry/{spans,logs,resources}` without a native histogram/metric query endpoint (`packages/mcp/src/domain/telemetry/telemetry-snapshot.ts:43`).
   - **Disposition:** W8 implements the RFC 0019 §6.3 metrics ingestion path via an injectable `DbMetricsSnapshotPort` (for OTel/sidecar metric readers and tests) plus span/log metric attribute extraction (`db.client.connection.*`, `netscript.db.pool.wait_ms`, `netscript.db.cdc.lag_ms`, `netscript.db.lock_wait_ms`), omitting `metrics` when absent so missing measurements never become fabricated zeros.
2. **Cliffy `db sync [action]` Positional Argument Shape (`command-policy-parity_test.ts`):**
   - `packages/cli/src/public/features/db/operations/drizzle-verb-commands.ts:242` registers `db sync` with positional `[action:string]` rather than separate `status`/`pull`/`push` subcommands, so `PublicCliCommandCatalog` emits `path = "db sync"`.
   - **Disposition:** `CommandPolicyRule` retains CLI-matching `prefix: ['db', 'sync']` and adds declarative `matchOnlyPositionalArg: 'status'` for `allow_db_sync_status` (and `requireFlag: '--verify'` on `prefix: ['plugin', 'db', 'emit']` for `allow_plugin_db_emit_verify`) so `command-policy-parity_test.ts` verifies every rule across all three tiers (`allow`, `confirm`, `deny`).
3. **Frozen Benchmark Questions vs Unit Fixture (`guidance-concepts.ts`):**
   - `packages/mcp/benchmarks/questions/` is frozen by repository policy and verified to contain zero Prisma/MCP-policy references requiring edits.
   - `packages/mcp/tests/fixtures/guidance-evaluation.json` (unit test fixture, Case 4) specifically tests the `application-database` concept in `guidance-concepts.ts` and is updated alongside `guidance-concepts.ts` to validate Drizzle multi-engine guidance against the live embedded Drizzle reference docs.
4. **F-16 Directory Cardinality on Pre-Existing `src/domain` and `src/infrastructure`:**
   - Pre-existing debt (`MCP-A6-V2-SHAPE`, `mcp-tool-contracts-a8-1102`) already places `src/domain` (15) and `src/infrastructure` (14) above the 12-child F-16 warning cap. W8 groups all new DB domain files under one subfolder `src/domain/db/` (+1 child) and all new DB infrastructure files under one subfolder `src/infrastructure/db/` (+1 child), places new DB flows under `src/application/db/` (keeping `src/application/` at 10 `<= 12`), places new ports under `src/ports/` (keeping `src/ports/` at 6 `<= 12`), and shrinks `src/domain/tool-contracts.ts` from 494 LOC to `< 300` LOC (eliminating its F-1 warning).
