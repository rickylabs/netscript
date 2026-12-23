# RFC 0019 W10 Implementation Plan — Docs Rewrite, Consumer Skills & Guarded Runtime Release Gate

- **Issue:** `Refs #2800` (`Part of #2789`, Milestone `37` — `Drizzle v1 Database Architecture`)
- **Branch:** `feat/drizzle-w10-docs-skills-release-gate` (base: `origin/next` @ `a5c97254d`)
- **Why `Refs #2800` instead of `Closes #2800`:** Per `.llm/harness/gates/release-gates.md` (Honesty Rule + `DEBT_ACCEPTED`), `#2800` requires re-verifying against upstream `drizzle-orm@1.0.0` GA (currently `1.0.0-rc.6`), comparing against the off-repo `W0_PRIVATE` content store, and recording a green owner-dispatched `0.1.0` OIDC canary pair (`e2e-cli-prod`). This PR delivers 100% of W10's repository code, docs, diagrams, consumer skills, dogfooded bundle, carriers, Quickstart/README alignment, and executable 1-vCPU guarded runtime + CDC conformance harness/receipts on `next`, while leaving `#2800` open exclusively for the post-GA / OIDC release cut.

## Public Writing & Doctrine Rules (Non-Negotiable)

- Follow `.agents/skills/netscript-writing/SKILL.md` and `docs/architecture/doctrine/12-public-writing.md` (`AP-26`, `AP-27`):
  - Every API name, option, default, and behavior comes directly from live source / `deno doc`.
  - Zero advertising/filler words, zero em-dashes or middots as punctuation in new/rewritten prose, zero hardcoded version numbers (except `upgrade.md` migration headings/notes where the version is the subject, per `R-COPY-VERSION`).
  - Zero downstream/private consumer references (`AP-26`: use `acme` / `.example` placeholders only) and zero leaked wave codenames (`W0`–`W10`) or `RFC 0019 §` in shipped docs/skills/source.
  - Every new page under `docs/site/` passes `deno task docs:copy <file>` with **0 findings**.
  - Existing modified pages never raise `.llm/tools/docs/copy-baseline.json` (ratchet down only via `docs:copy --write-baseline`).
  - Every TypeScript snippet in new/rewritten `data-persistence/` and `upgrade.md` pages is compile-verified with `deno check --unstable-kv`.

## Implementation Slices

### Slice 1 — Core Data Persistence Rewrite + 3 New Dedicated Drizzle Guides + Upgrade Guide
1. **Rewrite existing `docs/site/data-persistence/` pages:**
   - `docs/site/data-persistence/index.md`: rewrite intro for Drizzle ORM v1 spaces, zero app client codegen, `@database/dto`, and add cards linking the 3 new guides (`mssql-and-engines`, `extensions-and-views`, `realtime-and-caching`).
   - `docs/site/data-persistence/database.md`: title `# Database & Drizzle`; document Drizzle spaces (`database/<engine>/spaces/app/schema.ts`, `spaces/app/dto.ts`, plugin spaces `ns_auth`/`ns_sagas`/`ns_workers`/`ns_triggers`), `appsettings.json` (`PrimaryDatabase: "main"`, `DataPath: ".data/main"`), `database/registry.ts`, `@database/dto` + `@database/zod` contract derivation (keeping `docs:contract-derivation` green), `defineDatabase` / `defineAppDatabase`, all 5 dialect packages, 6 narrow ports (`DbConnectionPort`, `TransactionPort`, `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbTelemetryPort`), 3-principal RLS, `AutoMigrate` & `AutoSeed`, `#query-telemetry-and-tracing` (preserving anchor for `telemetry.md`), and testing kits.
   - `docs/site/data-persistence/how-to/database-migration.md`: rewrite end-to-end for `main` target and Drizzle CLI verbs (`db init`, `db generate`, `db plan`, `db migrate`, `db check [--live]`, `db push`, `db pull`, `db seed`, `db status`, `db doctor`, `db dto-emit`, `db sync`, `plugin db emit`), `AutoMigrate` 4 policies (`on-start`, `watch`, `explicit`, `off`), `AutoSeed` (`on-empty`, `manual`), and PgWeb (`netscript db studio` / Aspire PgWeb).
   - `docs/site/data-persistence/how-to/use-a-second-database.md`: remove all 12 remaining Prisma references; document multi-target `database/registry.ts`, `netscript db add <engine> --name <target>`, Aspire `addMySql`/`addSqlServer`/Turso helpers, while **strictly preserving** all 3 MCP guidance anchors (`#4-decision-rule-direct-application-ownership-vs-reusable-integration-adapter`, `#unsupported-by-netscript-supported-by-drizzle-custom-external-driver-example`, `#connect-an-external-database-by-hand`) and `comp.tabbedCode` tabs (`documentation-checks.ts:44`).
2. **Author 3 new dedicated guides under `docs/site/data-persistence/` (0 `docs:copy` findings, compile-verified TS snippets, registered in `docs/site/_data/xref.ts`):**
   - `docs/site/data-persistence/mssql-and-engines.md` (`cap:database-engines`, `order: 2`): MSSQL (`@netscript/database-drizzle-mssql`, `drizzle-orm/node-mssql`, `mssqlSchema`, `sp_getapplock`, `mssqlView`, Aspire `addSqlServer`, `RQBv2` GA gate vs day-1 QB/joins/migrations/seeding/plugins), MySQL 8 (`mysql2`, `GET_LOCK`, `mysqlView`, Aspire `addMySql`), SQLite (`node:sqlite` zero-FFI, serialized transactions, `sqliteView`), Turso (`Local` `multiprocess_wal` + `Sync` + zero-FFI `External`, `--allow-ffi`, `db sync`, multi-writer doctor warning), and gated PGlite refusal (`db.capability.unsupported`).
   - `docs/site/data-persistence/extensions-and-views.md` (`cap:database-extensions-views`, `order: 3`): PostgreSQL extension descriptors (`pgExtension`, `pgVectorExtension`, `postgisExtension`, `citextExtension`, `cosineSimilarity`, custom `SQLWrapper` helpers, `generatesCreateExtension: false`), and cross-dialect views (`pgView`, `pgMaterializedView`, `mysqlView`, `sqliteView`, `mssqlView`, `createMaterializedViewRefresher` coalesced `REFRESH MATERIALIZED VIEW CONCURRENTLY`).
   - `docs/site/data-persistence/realtime-and-caching.md` (`cap:database-realtime-caching`, `order: 4`): PostgreSQL 18 logical WAL `DbCdcPort`, `createPostgresCdcClient`, `createEmbeddedRealtime` (`drizzle-pulse/embedded`, `pull: false`), `defineCdcStreamProjection`, `createCdcFanoutDeliverer`, `(event.pk, lsn)` idempotency, durable-delivery-before-WAL-ack guarantee, `@netscript/sdk/cache/db-invalidation` (Garnet 2.2.14 Lua LSN watermark invalidator, `Deno.openKv` pending journal, `@netscript/kv/singleflight` read fence), and `@netscript/plugin-streams/cdc` (`createCdcStreamProxy`).
3. **Author `0.0.x -> 0.1.0` Database Upgrade Guide in `docs/site/upgrade.md`:**
   - Replace placeholder `## Database migration status` with full `## Database: 0.0.x Prisma to 0.1.0 Drizzle ORM v1` covering No-Compatibility Law, `netscript db adopt` (one-shot schema & migration history adoption), `@database/zod` → `@database/dto` (`crudSchemas`), `Decimal` → `numeric` string values, narrow ports replacing removed `DatabaseAdapter`, `createPostgresCommandClient` + `($1::text)::jsonb`, `createPostgresSagaCommandRetention`, `buildFilterWhere`/`QueryModelDelegate`, `NETSCRIPT_SAGA_STORE=database`, and `PrimaryDatabase: "main"` (`aspire wait main`).

### Slice 2 — Full Docs Inventory Sweep, Diagrams & Quickstart/README `main` Target Alignment
1. **Update all remaining 32 active `docs/site/` pages & `docs/content/_data/walks.json`:**
   - `index.vto`, `quickstart.vto`, `cli-reference.md` (remove `db:generate` on line 289 and update full `db` table + `plugin db emit`), `reference/cli/commands.md`, `reference/plugin-sagas-core/index.md`, `glossary.md`.
   - `explanation/{architecture.md,auth-model.md,durability-model.md,index.vto}`.
   - `identity-access/{auth.md,better-auth-plugins.md,how-to/add-authentication.md,session-lifecycles.md}`.
   - `durable-workflows/sagas.md`.
   - `orchestration-runtime/{cli-scaffold.md,how-to/add-a-plugin.md,how-to/author-a-plugin.md,how-to/deploy-local-aspire.md,how-to/deploy.md}` (document `DatabaseSpaceContribution` + `netscript plugin db emit` in `author-a-plugin.md`).
   - `services-sdk/{how-to/add-a-service.md,service-layout.md,services.md}`.
   - `tutorials/erp-sync/05-deploy.md`, `tutorials/live-dashboard/{02-contract-to-service.md,05-live-stream.md}`, `tutorials/storefront/{index.md,01-scaffold.md,02-catalog-service.md,03-cart-contracts.md}`, `tutorials/workspace/{02-auth.md,03-workspace-data.md,04-provision-job.md}`.
   - `docs/content/_data/walks.json:197`.
2. **Update the 4 Mermaid `.mmd` diagrams and re-render committed `.svg` files:**
   - `database-schema-aggregation.{mmd,svg}`, `fresh-page-model.{mmd,svg}`, `saga-state-machine.{mmd,svg}`, `streams-pipeline.{mmd,svg}` via `deno run -A docs/site/_diagrams/render.ts` (verify `render.ts --check` if supported or diff only those 4 SVGs).
3. **Align Quickstart, README, and their E2E drift guards with the `main` primary DB target:**
   - `README.md` (`aspire wait main --status healthy --timeout 60`) + `packages/cli/e2e/src/domain/readme-quickstart.ts` + its unit/drift tests (`readme-command_test.ts`, `readme-quickstart_test.ts`, `readme-quickstart-drift_test.ts`, `readme-quickstart-suite_test.ts`).
   - `docs/site/quickstart.vto` (`--db main`, `.data/main`, Drizzle spaces tree) + `packages/cli/e2e/suites/quickstart/quickstart-walk-suite.ts` + `packages/cli/e2e/src/application/gates/quickstart/database-integrity-walk.ts` + `quickstart-walk-suite_test.ts` / `quickstart-command-drift_test.ts`.
   - Update `.llm/tools/docs/snippet-supports.ts` to add `@database/dto` alongside `@database/zod` and update `DbHealthPort` return shape.

### Slice 3 — Consumer Skills, Internal CLI Skills, Dogfood Bundle & Generated Carriers
1. **Update consumer skills (`skills/`) and internal CLI skills (`.agents/skills/netscript-cli/`):**
   - `skills/deno/SKILL.md:109` (remove Prisma client reference).
   - `skills/netscript-build/SKILL.md` (full Drizzle DB lifecycle verb map: `db init|generate|plan|migrate|push|pull|check|seed|status|doctor|adopt|dto-emit|sync`, `plugin db emit`, `main` target).
   - `skills/netscript-operate/SKILL.md` (add the 7 governed DB MCP tools: `db_inspect_spaces`, `db_plan`, `db_check`, `db_export_ddl`, `db_generate`, `db_migrate`, `db_pull`, plus Drizzle bottleneck diagnostics).
   - `skills/netscript/SKILL.md` & `skills/help.md` (update DB lifecycle / `netscript db doctor` guidance).
   - `.agents/skills/netscript-cli/{commands.md,maintainer-cli.md}` (update Databases section to full Drizzle CLI verbs).
2. **Regenerate all carriers and dogfood bundle:**
   - `deno task gen:agent-docs-prose`
   - `deno task gen:mcp-export-corpus --allow-dirty`
   - `deno task gen:assets-barrel` (refreshes `packages/cli/src/kernel/assets/skills.generated.ts`, `agent-docs.generated.ts`, etc.)
   - `deno task gen:publish-assets`
   - `deno run --allow-read --allow-run=git --allow-write=.llm/tools/validation/fixtures .llm/tools/validation/aspire-surface-manifest.ts`
   - `deno task maint:dogfood-skills` (updates tracked `.agents/generated/consumer-skills/` so `deno task maint:dogfood-skills:check` passes)
   - `deno task docs:copy --write-baseline` (ratcheting baseline counts strictly downward where findings decreased)

### Slice 4 — Guarded Runtime Release Gate Harness & Live 5-Run PG 18 + CDC Receipts
1. **Create `.llm/runs/rfc-0019-w10/verify-guarded-runtime.ts` (and comparator/unit tests `.llm/runs/rfc-0019-w10/verify-guarded-runtime_test.ts`):**
   - **Self-contained live 1-vCPU DinD PostgreSQL 18 + Garnet 2.2.14 runner:**
     - Spins up `postgres:18-alpine` (`--cpus=1`, `wal_level=logical`, `max_replication_slots=4`, `max_wal_senders=4`) and `ghcr.io/microsoft/garnet:2.2.14` in DinD (`DOCKER_HOST=tcp://netscript-dind:2375`) with deterministic `finally` container teardown.
     - Seeds a pinned, content-hashed multi-tenant dataset (`tenant-a`, `tenant-b`, `orders` + `order_summary_v` `pgView` + `order_totals_mv` `pgMaterializedView`) under 3-principal `FORCE ROW LEVEL SECURITY` (`netscript_migrator`, `netscript_app_tenant`, `netscript_replication_reader`).
     - Executes the **full Drizzle v1 guarded runtime path**: `defineAppDatabase` + `postgres` + 3-principal RLS (`withDbExecutionContext`) + Drizzle hooks + sanitized OpenTelemetry span exporter (verifying `sqlLiteralLeaks === 0`, `tenantAttrLeaks === 0`) + `pgView` / `pgMaterializedView` + `@netscript/sdk/cache/db-invalidation` (Garnet Lua LSN watermark + `Deno.openKv` pending journal + `@netscript/kv/singleflight`) across both `cache: 'cold'` and `cache: 'warm'` policy modes.
     - Runs **5 matched full-window trials**, each with 2 warmup windows (`warmupDriftPct` recorded), measuring ceiling throughput (`ceiling` RPS), steady 50 RPS p99 latency (`steadyP99Ms`), peak RSS (`peakRssBytes`), `dropped === 0`, `errors === 0`, `conformance === true`, and cross-tenant isolation negative controls (`crossTenantReads === 0`).
     - Executes the **CDC Reconnect, MV Refresh, and Isolation Conformance Suite** (`@netscript/database-drizzle-postgres/realtime` + `createCdcFanoutDeliverer` + `createMaterializedViewRefresher` + `@netscript/sdk/cache/db-invalidation` + `@netscript/plugin-streams/cdc`):
       - Forces mid-stream transport disconnect & reconnect and a failing-sink negative control, proving `lostCommittedEvents === 0`, `duplicateDurableSideEffects === 0` (via `(event.pk, lsn)`), `earlyWalAcknowledgements === 0` (`confirmed_flush_lsn` held until durable sink commit), and `crossTenantReads === 0` under concurrent MV refresh + readers.
     - **W0 Baseline Comparator (`--baseline-store <dir> --baseline-manifest <sha256>` / `W0_PRIVATE`):**
       - Validates the W0 manifest via `.llm/runs/rfc-0019-w0/baseline.ts` `guarded()` and enforces `medianCeiling >= baselineCeiling`, `medianSteadyP99Ms <= 1.25 * baselineSteadyP99Ms`, `medianPeakRssBytes <= baselinePeakRssBytes` (unit-tested with positive and regression negative controls in `verify-guarded-runtime_test.ts`!).
       - When `W0_PRIVATE` is absent, records `"baselineComparison": "deferred-missing-private-store"` and `"drizzleGaGate": "pending-drizzle-1.0.0-ga"` (currently `1.0.0-rc.6`) alongside the full 5-run candidate measurements, medians, SHA-256 hashes, and CDC conformance assertions in `.llm/runs/rfc-0019-w10/guarded-runtime-receipt.json`.
2. **Execute live** and commit `.llm/runs/rfc-0019-w10/guarded-runtime-receipt.json`.

## Verification Gates (Before & After Final PR `IMPL-EVAL`)

1. **Docs & Skills Gates:**
   - `deno task docs:maintenance` (`docs:links`, `docs:copy`, `docs:accuracy`, `docs:contract-derivation`, `maint:check-claude`)
   - `deno task --cwd docs/site check:links`
   - `deno task docs:coverage && deno task docs:exports-drift && deno task docs:readme-fences && deno task docs:snippets`
   - `deno task docs:parity` (verify `## Differences: None.` across Lume and Fresh builds on committed `HEAD`)
   - `deno task check:assets-barrel && deno task check:publish-assets && deno task check:mcp-export-corpus && deno task check:agent-docs-prose && deno task maint:dogfood-skills:check`
   - Compile check on every TypeScript code fence in new/rewritten `docs/site/data-persistence/*.md` and `docs/site/upgrade.md`.
   - Falsifiable grep audit across all active `docs/site/` user pages, `skills/`, `.agents/skills/`, and `README.md`: zero legacy Prisma instructions presented as current, zero `db:generate`, zero `DatabaseAdapter`, zero AP-26 leaks, zero wave codenames / `RFC 0019 §` in shipped surfaces.
2. **Guarded Runtime & E2E Gates:**
   - `deno test --allow-all --unstable-kv .llm/runs/rfc-0019-w10/verify-guarded-runtime_test.ts`
   - `DOCKER_HOST=tcp://netscript-dind:2375 deno run --allow-all .llm/runs/rfc-0019-w10/verify-guarded-runtime.ts`
   - `deno test --allow-all --unstable-kv packages/mcp/ packages/cli/e2e/tests/ skills/canonical-tree-references_test.ts`
   - `deno task check && deno task lint && deno task fmt:check && deno task quality:cli && deno task arch:check && deno task check:aspire-version-parity && deno task publish:dry-run`
   - Hosted CI (`ci:full` label on PR): `e2e-cli/scaffold-runtime`, `scaffold-runtime-drizzle`, `scaffold-runtime-sqlite`, `scaffold-static`, `Deploy docs site to Pages` (`build` + `Compare Lume and Fresh` + `Utility docs`), `ci/quality`, `code-quality`, `ci/check-test` (all 8 shards), `Command PostgreSQL conformance` (all 3 lanes), `close-gate`.
