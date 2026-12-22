# Research — RFC 0019 W8: Governed `@netscript/mcp` DB Tools & Bottleneck Diagnostics (`#2798`)

- **Date:** 2026-12-22
- **Wave / Issue:** RFC 0019 W8 — `#2798` (Part of `#2789`, Milestone `37` `"Drizzle v1 Database Architecture"`)
- **Base:** `origin/next` at `3d987ecfe946f24c2030aa4d35ea6d7806c33670` (post-W7 PR `#3226`)
- **Branch:** `feat/drizzle-w8-mcp-diagnostics`
- **Governing Spec:** `rfcs/0019-drizzle-v1-database-architecture.md` (§6.3, §8.2, §8.3, §10.2, W8 roadmap lines 1191–1205)

## 1. Baseline Repository State & Architecture Doctrine

- **Doctrine Classification (`docs/architecture/doctrine/10-codebase-verdict-and-handoff.md:55`):**
  `| packages/mcp | @netscript/mcp | 2 | Keep | Keep MCP transports behind token-bounded tool contracts. |`
  Archetype 2 (Integration / Port-Adapter package) with `SCOPE-docs.md` overlay for `packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, and `docs/site/ai/agent-tooling.md`.
- **Existing Architecture Debt Entries (`.llm/harness/debt/arch-debt.md`):**
  1. `MCP-A6-V2-SHAPE` (line 2473): accepted horizontal skeleton (`src/{domain,ports,application,infrastructure}`).
  2. `mcp-tool-contracts-a8-1102` (line 2620, extended `#2269`): `packages/mcp/src/domain/tool-contracts.ts` is currently **494 lines** against the 300-line `src/domain/` F-1 cap; target explicitly states *"Before the next MCP public-tool expansion. Split docs/guidance input and output schemas into one role-named domain module consumed by the central contract registry."*
- **Baseline Doctrine Fitness (`deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/mcp`):**
  - `FAIL=0 WARN=20 INFO=1`
  - Notable existing warnings:
    - `src/domain/tool-contracts.ts`: `494 lines (cap 300)`
    - `src/domain`: `15 immediate children (cap 12)`
    - `src/infrastructure`: `14 immediate children (cap 12)`
    - `src/application/flows`: `16 immediate children (cap 12)`
    - `src/application`: `9 immediate children (<= 12)` (clean!)
    - `src/ports`: `4 immediate children (<= 12)` (clean!)
- **Baseline JSR Doc-Lint (`deno run --allow-read --allow-run .llm/tools/run-deno-doc-lint.ts --root packages/mcp --pretty`):**
  - Exit `0`: `totalErrors: 0`, `totalPrivateTypeRef: 0`, `totalMissingJSDoc: 0` across all 4 entrypoints (`./mod.ts`, `./cli.ts`, `./docs.ts`, `./openapi-projection.ts`).
- **Baseline Dependencies (`packages/mcp/deno.json`):**
  - Imports ONLY `@netscript/fresh-ui/{theme,registry,registry-v2}`, `@netscript/plugin/health`, `@netscript/aspire`, `@netscript/telemetry/{attributes,query}`, `@standard-schema/spec`, `@std/assert`, `@std/path`.
  - **Zero** `drizzle-orm`, **zero** `drizzle-kit`, **zero** npm MCP SDK — must preserve RFC 0019 §10.2 transitive-closure ban (`drizzle-kit` prohibited outside `@netscript/database-drizzle/control-plane`).

## 2. Live Codebase Inventory & Gaps

### 2.1 `CommandPolicy` & `execute_command` Bypass
- `packages/mcp/src/domain/command-policy.ts:1-66`:
  - Two-tier model only (`allow`, `deny`; no `confirm` tier).
  - `DEFAULT_COMMAND_POLICY.allow` currently auto-allows `db init`, `db generate`, `db migrate`, `db seed`, `db status`, `db introspect` — leaving `execute_command` as an open bypass for unconfirmed database writes.
  - `DEFAULT_COMMAND_POLICY.deny` currently denies `deploy`, `init`, `marketplace`, `db reset`, `plugin remove`, `ui:remove` — missing `db studio` and `db push`.
  - Missing W6/W7 Drizzle verbs: `db list`, `db plan`, `db check`, `db doctor`, `db sync [status|pull|push]`, `db add`, `db remove`, `db deploy`, `db pull`, `db resolve`, `db dto-emit`, `db adopt`, and `plugin db emit [--verify]`.
- `packages/mcp/src/application/flows/execute-command-flow.ts:1-36`:
  - Evaluates `decideCommand(policy, [...path, ...args])` only; no cryptographic approval check on `confirm`-tier commands, and no credential/SQL sanitization on `outputTail` or error details.
- `packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts:1-41`:
  - Verifies every prefix in `DEFAULT_COMMAND_POLICY.allow` and `.deny` matches a real command in `PublicCliCommandCatalog`.
  - **Critical Cliffy detail verified directly in `packages/cli/src/public/features/db/operations/drizzle-verb-commands.ts:242` and `packages/cli/src/public/features/plugins/plugins-group.ts:130`:**
    - `db sync` registers positional `[action:string]`, so `PublicCliCommandCatalog` emits path `'db sync'` (NOT `'db sync status'`).
    - `plugin db emit` registers nested command `'plugin' -> 'db' -> 'emit'`, so `PublicCliCommandCatalog` emits path `'plugin db emit'` (with `--verify` as a flag).
    - Therefore `CommandPolicyRule.prefix` MUST be `['db', 'sync']` and `['plugin', 'db', 'emit']` with declarative arg/flag matching predicates so `command-policy-parity_test.ts` stays 100% green across all three tiers (`allow`, `confirm`, `deny`).

### 2.2 Named Drizzle MCP Tools & Approval / Staging Hardening
- `packages/mcp/src/domain/tool-types.ts:5-34` currently registers **28 tools** (`TOOL_NAMES`).
- RFC 0019 §8.3 specifies 7 governed database tools enforced through the **same single execution-boundary policy** as `execute_command`:
  - Read-only (`allow`): `db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`
  - Mutating (`confirm`): `db_generate`, `db_migrate`, `db_pull`
- Existing tests asserting exact count `28`:
  - `packages/mcp/tests/registry_test.ts:103-122` (also checks `packages/mcp/README.md`, `docs/site/reference/mcp/index.md`, and `docs/site/ai/agent-tooling.md` for matching tool count and every tool name in `TOOL_NAMES`)
  - `packages/mcp/tests/guidance-contract_test.ts:37`
  - `packages/mcp/tests/stdio_test.ts:44`
  - All CLI/E2E tests (`packages/cli/src/public/features/agent/mcp/cli-mcp-adapters_test.ts:172`, `packages/cli/src/public/features/agent/init/init-agent_test.ts:394`, `packages/cli/e2e/tests/agent/agent-mcp-stdio_test.ts:203`) import `TOOL_NAMES` dynamically (`[...TOOL_NAMES]`).
- Frozen benchmark corpus (`packages/mcp/benchmarks/questions/`): verified via `git grep` — **0 references** to `28`, `execute_command`, `CommandPolicy`, `db_plan`, `db_check`, `db_migrate`, `db_pull`, or `analyze_db_bottlenecks`. Frozen directory will NOT be touched.

### 2.3 `analyze_db_bottlenecks` & Telemetry Aggregation
- `packages/mcp/src/application/telemetry-aggregation.ts:309-385`:
  - Current `dbLabel(span)` precedence is: `netscript.kv.operation` -> `db.operation.name` -> `db.statement` -> `span.name`.
  - **Bug:** Drizzle spans emit `db.operation.name = 'SELECT'`, `db.collection.name = 'orders'`, `netscript.db.space = 'sales'`, and `db.query.summary = 'SELECT orders'` (verified in `packages/database-drizzle/src/telemetry/sanitize.ts:100-122`). Under the current code, `db.operation.name` shadows `db.query.summary` and `db.collection.name`, collapsing all Drizzle `SELECT` queries across all tables and spaces into one generic `'SELECT'` bucket!
  - Current `dbLabel` does NOT sanitize legacy `db.statement` strings.
  - Current `DbBottleneckSummary` (`packages/mcp/src/domain/telemetry/telemetry-summaries.ts:103-117`) and `TELEMETRY_ANALYSIS_OUTPUT_SHAPES.analyze_db_bottlenecks` (`telemetry-analysis-schemas.ts:36-49`) lack pool-wait / CDC WAL lag metrics ingestion and Drizzle-native remediation advice.
- Drizzle telemetry metric names verified in `packages/database-drizzle/src/telemetry/metrics.ts:35-76`:
  - Histograms: `db.client.operation.duration`, `db.client.connection.use_time`, `netscript.db.batch.size`
  - Gauges: `db.client.connection.count`, `db.client.connection.pending_requests`, `netscript.db.cdc.lag_ms`
- Existing tests to preserve:
  - `packages/mcp/tests/telemetry-aggregation_test.ts:118-145`: expects `SELECT 1` from `{ 'db.statement': ' SELECT   1 ' }` to remain `'SELECT 1'` (sanitizer must preserve trivial `SELECT 1` while redacting string/PII/bind literals and credentials).
  - `packages/mcp/tests/telemetry-flows_test.ts:55-68`: expects empty window to return `telemetry_no_data` (missing metrics must NEVER fabricate numeric zeros).

### 2.4 `guidance-concepts.ts` & Docs Retrieval
- `packages/mcp/src/domain/docs/guidance-concepts.ts:135-163` hardcodes Prisma/Turso doc-retrieval rules (`aliases: ['prisma supported database', ...]`, `requiredAnyTerms: ['prisma']`, `routeHints` targeting `unsupported by netscript, supported by prisma (libsql / turso example)` and `4. decision rule: direct use vs. reusable databaseadapter wrapper`).
- Existing Drizzle reference docs ALREADY present in `docs/site/reference/` and `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`:
  - `docs/site/reference/database-drizzle/index.md` (`## Spaces`, `## Requests and pages`, `## Hooks`, `## Telemetry`, `## Migrations`, `## Generation and Kit`)
  - `docs/site/reference/database-drizzle-{postgres,mysql,mssql,sqlite,turso}/index.md` (`## Targets and transactions`, `## Migrations`, `## Extensions`, `## Row-level security`, `## Realtime, CDC and materialized views`, `## Testing kit`)
- `packages/mcp/tests/fixtures/guidance-evaluation.json` (Case 4, lines 30-37) tests the `application-database` concept against the embedded release docs corpus (Case 8 tests score-only retrieval with `activatedGuidanceConcepts(intent) === []`). Updating `guidance-concepts.ts` requires updating Case 4 in `packages/mcp/tests/fixtures/guidance-evaluation.json` (a unit test fixture, NOT the frozen `benchmarks/questions/` corpus) to assert Drizzle multi-engine guidance against the live embedded Drizzle reference docs.

### 2.5 Existing Tests Checked on `origin/next` Baseline
- `deno test --allow-all --unstable-kv packages/mcp/tests/command_flows_test.ts packages/mcp/tests/telemetry-aggregation_test.ts packages/mcp/tests/guidance-evaluation_test.ts packages/mcp/tests/registry_test.ts packages/mcp/tests/stdio_test.ts packages/cli/src/public/features/agent/mcp/command-policy-parity_test.ts`: **20 passed, 0 failed**.
