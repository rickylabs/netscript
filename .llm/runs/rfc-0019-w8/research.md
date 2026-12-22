# Research — RFC 0019 W8: Governed `@netscript/mcp` DB Tools & Bottleneck Diagnostics (`#2798`)

- **Date:** 2026-12-22 (Pass 2 re-baseline after Opus 5.6 Pass 1 audit `B1`–`B9`, `N1`–`N9`)
- **Wave / Issue:** RFC 0019 W8 — `#2798` (Part of `#2789`, Milestone `37` `"Drizzle v1 Database Architecture"`)
- **Base:** `origin/next` at `3d987ecfe946f24c2030aa4d35ea6d7806c33670` (post-W7 PR `#3226`)
- **Branch:** `feat/drizzle-w8-mcp-diagnostics`
- **Governing Spec:** `rfcs/0019-drizzle-v1-database-architecture.md` (§6.3, §8.2, §8.3, §10.2, W8 roadmap lines 1191–1205)

## 1. Baseline Repository State & Architecture Doctrine

- **Doctrine Classification (`docs/architecture/doctrine/10-codebase-verdict-and-handoff.md:55`):**
  `| packages/mcp | @netscript/mcp | 2 | Keep | Keep MCP transports behind token-bounded tool contracts. |`
  Archetype 2 (Integration / Port-Adapter package) with `SCOPE-docs.md` overlay (`packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, `docs/site/ai/agent-tooling.md`) and a targeted `packages/cli` slice (Archetype 6 CLI DB commands & MCP host wiring).
- **Existing Architecture Debt Entries (`.llm/harness/debt/arch-debt.md`):**
  1. `MCP-A6-V2-SHAPE` (line 2473): accepted horizontal skeleton (`src/{domain,ports,application,infrastructure}`).
  2. `mcp-tool-contracts-a8-1102` (line 2620, extended `#2269`): `packages/mcp/src/domain/tool-contracts.ts` is currently **494 lines** against the 300-line `src/domain/` F-1 cap; target explicitly states *"Before the next MCP public-tool expansion. Split docs/guidance input and output schemas into one role-named domain module consumed by the central contract registry."*
- **Baseline Doctrine Fitness (`deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/mcp`):**
  - `FAIL=0 WARN=20 INFO=1`
  - Existing structural warnings: `src/domain/tool-contracts.ts` (`494 lines`, cap `300`), `src/domain` (`15` children, cap `12`), `src/infrastructure` (`14` children, cap `12`), `src/application/flows` (`16` children, cap `12`). Clean directories: `src/application` (`9 <= 12`), `src/ports` (`4 <= 12`).
- **Baseline JSR Doc-Lint (`run-deno-doc-lint.ts --root packages/mcp --pretty`):**
  - Exit `0`: `totalErrors: 0`, `totalPrivateTypeRef: 0`, `totalMissingJSDoc: 0` across all 4 entrypoints (`./mod.ts`, `./cli.ts`, `./docs.ts`, `./openapi-projection.ts`).
- **Baseline Dependencies (`packages/mcp/deno.json`):**
  - Zero `drizzle-orm`, zero `drizzle-kit`, zero npm MCP SDK — preserves RFC 0019 §10.2 transitive-closure ban (`drizzle-kit` prohibited outside `@netscript/database-drizzle/control-plane`).

## 2. Live Codebase Inventory & Verified Gaps

### 2.1 `CommandPolicy`, CLI Option Grammar & `execute_command` Bypass
- `packages/mcp/src/domain/command-policy.ts:1-66`: two-tier model (`allow`, `deny`; no `confirm` tier). `DEFAULT_COMMAND_POLICY.allow` currently auto-allows `db init|generate|migrate|seed|status|introspect`, leaving `execute_command` as an open bypass. `db studio` and `db push` are missing from `deny`.
- **Verified Cliffy CLI Option Shapes:**
  - `packages/cli/src/public/features/plugins/host/plugin-db-command.ts:34-43`: `plugin db emit` defines value options `--plugin <path>`, `--dialect <dialect>`, `--emission <path>`, and boolean flags `--verify`, `--json`. Passing `plugin db emit -- --verify` or `plugin db emit --plugin --verify` parses in **write mode**! Furthermore, `plugin-emit-adapter.ts:44-76` imports arbitrary `--emission` paths with no project-root confinement.
  - `packages/cli/src/public/features/db/operations/drizzle-verb-commands.ts:242-279`: `db sync` registers positional `[action:string]` defaulting to `'pull'` when omitted, plus value options `--db`, `--target`, `--project-root`, `--url` and boolean `--json`. Passing `db sync --db status` or `db sync -- status` runs **`pull`**! Meanwhile `db sync status --db main` is valid read-only status.
  - `packages/cli/src/public/features/db/operations/db-operation-command.ts:117-130`: `DRIZZLE_DIRECT_VERBS` currently omits `'deploy'`, so `db deploy` does not yet route as the Drizzle `migrate` alias.
  - `packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts:1-41`: verifies every `rule.prefix` in `DEFAULT_COMMAND_POLICY` exists verbatim in `PublicCliCommandCatalog` (which emits `'db sync'` and `'plugin db emit'`).

### 2.2 Live CLI Control-Plane & Workspace Layout Facts (Verified)
- **Actual Drizzle workspace layout on disk** (verified in `packages/cli/src/kernel/adapters/database/drizzle/db-check-fast-path.ts` and `control-plane-adapter.ts:580-615`):
  - `database/<engine>/spaces/<spaceId>/schema.ts`
  - `database/<engine>/spaces/<spaceId>/migrations.generated.ts`
  - `database/<engine>/spaces/<spaceId>/snapshot.json` (scaffolded spaces)
  - `database/<engine>/spaces/<spaceId>/migrations/<id>/migration.sql`
  - **No `meta/_journal.json` exists.**
- **Existing CLI gaps that W8 must close to support governed MCP:**
  1. `control-plane-adapter.ts:185`: `--url` overrides the configured connection string — MCP MUST refuse `--url` to uphold RFC 0019 §8.3 *"trusted target references"*, and CLI should emit a credential-free `physicalTarget` fingerprint from the resolved connection URL.
  2. `control-plane-adapter.ts:372`: `runDrizzleMigrate` calls `port.apply(plan)` without forwarding `expectedDigest`, even though `MigrationPort.apply(plan, { expectedDigest })` (`packages/database/src/ports/operations.ts:47`) already supports it!
  3. `control-plane-adapter.ts:565-571`: `runDrizzlePull` writes directly into `spaces/<id>/pulled/` inside the workspace; it needs `--stage-dir <path>` so MCP staging never mutates workspace files.
  4. `drizzle-cli-runtime.ts:195`: in `--mode auto` with a running AppHost, Aspire returns only `{ via: 'aspire', exitCode }` with no plan or digest — MCP control-plane reads must force `--mode direct` (and emit `plan.digest`, `physicalTarget`, and pending SQL statements in `db plan --json`).
  5. `readDrizzleCliContext` has no `--read-only` credential/session flag for read-only inspection (`db plan`, `db check --live`, `db pull --stage-dir`).
  6. `packages/mcp/src/infrastructure/spawn-command-executor.ts:18`: default `outputTailBytes = 4_096` truncates larger JSON receipts (~9 KB), sets no `cwd`, and inherits parent env (including `NETSCRIPT_MCP_APPROVAL_SECRET`). Note `ProjectWiringDoctorFamily` at `packages/mcp/cli.ts:248` already uses `outputTailBytes: 1_048_576`.
  7. `packages/cli/src/public/features/agent/mcp/run-agent-mcp.ts` is the second MCP host entrypoint (`netscript agent mcp`) and must enforce the exact same policy, approval verifier, nonce store, and `DbControlPlanePort` as standalone `packages/mcp/cli.ts`.
  8. Default scaffolds still use Prisma (`generate-appsettings.ts:360`) until W9 switches scaffolds to Drizzle; tightening `DEFAULT_COMMAND_POLICY` removes MCP auto-allow for legacy Prisma `db init|generate|migrate|seed|introspect` (documented in breaking-change migration note).

### 2.3 Governed Tool Surface (8 Governed DB Tools; `TOOL_NAMES`: 28 → 35)
- RFC 0019 §8.3 names **8** governed database tools:
  - 1 existing tool upgraded in W8: `analyze_db_bottlenecks`
  - 7 new Drizzle control-plane tools: `db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`
- Existing tests asserting exact count `28`: `registry_test.ts:103-122` (also checks `packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, `docs/site/ai/agent-tooling.md`), `guidance-contract_test.ts:37`, `stdio_test.ts:44`. CLI/E2E tests import `TOOL_NAMES` dynamically.
- Note `docs/site/ai/agent-tooling.md:198` currently claims the server never returns project source code; `db_export_ddl` and `db_pull` return bounded, sanitized schema DDL and staged pull diffs, so that wording must be updated accurately.

### 2.4 `analyze_db_bottlenecks`, Telemetry Instruments & `dbLabel`
- `packages/mcp/src/application/telemetry-aggregation.ts:309-385`:
  - Current `dbLabel` checks `db.operation.name` before `db.query.summary`/`db.collection.name`, collapsing all Drizzle `SELECT` spans into `'SELECT'`.
  - RFC 0019 §6.3 line 806 specifies **exact 5-branch precedence**:
    `netscript.kv.operation` → `${space ? `[${space}] ` : ''}${db.query.summary}` → `${db.operation.name} ${db.collection.name}` → sanitized legacy `db.statement` → `span.name`.
- **Verified Telemetry Fact (`packages/database-drizzle/src/telemetry/metrics.ts:35-76` & `sanitize.ts:100-122`):**
  - Spans emit: `db.system.name`, `netscript.db.target`, `netscript.db.space`, `db.operation.name`, `db.namespace`, `db.collection.name`, `db.query.summary`, `netscript.db.rls_active`, `netscript.db.tx_depth`, `error.type`.
  - Meter instruments (NOT span attributes) record: `db.client.operation.duration` (unit `'s'`), `db.client.connection.use_time` (**unit `'s'`, seconds!**), `netscript.db.batch.size` (`'{query}'`), `db.client.connection.count` (`'{connection}'`), `db.client.connection.pending_requests` (`'{request}'`), `netscript.db.cdc.lag_ms` (**unit `'ms'`**).
  - `netscript.db.pool.wait_ms`, `netscript.db.lock_wait_ms`, and `netscript.db.query_mode` are NOT emitted on Drizzle spans today.
  - `analyze-db-bottlenecks-flow.ts:26` currently returns `telemetryEmptyResult` before checking any metric source when `snapshot.spans.length === 0`.
  - Aspire's dashboard read API currently reports `nativeMetrics: 'dashboard_only'` (`telemetry-snapshot.ts:43`).

### 2.5 `guidance-concepts.ts` & Frozen Benchmark Corpus
- `packages/mcp/src/domain/docs/guidance-concepts.ts:135-163` hardcodes Prisma/Turso rules (`application-database`).
- All 6 Drizzle reference pages (`docs/site/reference/database-drizzle{,-postgres,-mysql,-mssql,-sqlite,-turso}/index.md`) exist in the live embedded docs corpus, and all 6 share a `## Migrations` heading — so route hints MUST specify `title` alongside `heading` to avoid ambiguity.
- Frozen `packages/mcp/benchmarks/questions/extra/g09.json` includes `g09-q02` (about a reporting/second database) — `guidance-concepts.ts` must NOT use the broad `'second database'` alias that would hijack frozen `g09-q02`, and Case 8 in `packages/mcp/tests/fixtures/guidance-evaluation.json` must remain at `0` activated concepts.
- Frozen `packages/mcp/benchmarks/questions/` will NOT be edited.
