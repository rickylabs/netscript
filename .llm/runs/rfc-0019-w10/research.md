# RFC 0019 W10 Research — Full Docs Rewrite, Consumer Skills, and Guarded Runtime Release Gate

- **Issue:** `#2800` (`[RFC 0019 W10] Full docs rewrite, consumer skills, MSSQL/Realtime/Views guides & guarded runtime 0.1.0 release gate`), `Part of #2789`, Milestone `37` (`Drizzle v1 Database Architecture`).
- **Base commit:** `origin/next` at `a5c97254d` (immediately after W9c `#3238` merged and closed `#2799`).
- **Branch:** `feat/drizzle-w10-docs-skills-release-gate`.
- **Archetype / Overlays:** `SCOPE-docs.md` (documentation corpus, Mermaid diagrams, consumer skills, generated carriers) + `.llm/harness/gates/release-gates.md` (guarded runtime release-gate fixture, Quickstart/README alignment, and post-GA/OIDC honesty boundary).

## 1. Live Legacy Inventory (Token Sweep + Structural Audit)

### 1A. Primary Token Sweep (`prisma|db:generate|DatabaseAdapter`)
Command executed on `a5c97254d`:
```bash
git grep -in "prisma\|db:generate\|DatabaseAdapter" -- \
  docs/site/ docs/content/ README.md skills/ .agents/skills/ packages/cli/src/kernel/assets/
```
Result: **76 files, 380 matching lines** (`0` hits for `DatabaseAdapter`, `1` hit for `db:generate` at `docs/site/cli-reference.md:313`).

| Category | Count | Files | W10 Disposition |
| --- | ---: | --- | --- |
| **Active `docs/site/` user pages** | 38 | `data-persistence/{index.md,database.md,how-to/database-migration.md,how-to/use-a-second-database.md}`, `upgrade.md`, `index.vto`, `quickstart.vto`, `cli-reference.md`, `reference/cli/commands.md`, `reference/plugin-sagas-core/index.md`, `glossary.md`, `explanation/{architecture.md,auth-model.md,durability-model.md,index.vto}`, `identity-access/{auth.md,better-auth-plugins.md,how-to/add-authentication.md,session-lifecycles.md}`, `durable-workflows/sagas.md`, `orchestration-runtime/{cli-scaffold.md,how-to/add-a-plugin.md,how-to/author-a-plugin.md,how-to/deploy-local-aspire.md,how-to/deploy.md}`, `services-sdk/{how-to/add-a-service.md,service-layout.md,services.md}`, `tutorials/erp-sync/05-deploy.md`, `tutorials/live-dashboard/{02-contract-to-service.md,05-live-stream.md}`, `tutorials/storefront/{index.md,01-scaffold.md,02-catalog-service.md,03-cart-contracts.md}`, `tutorials/workspace/{02-auth.md,03-workspace-data.md,04-provision-job.md}` | **Rewrite / update to Drizzle ORM v1.** Zero legacy Prisma workflow presented as current. `upgrade.md` intentionally retains Prisma only in the `0.0.x -> 0.1.0` migration section (`netscript db adopt`, No-Compatibility Law). `cli-reference.md:313` updates the `db:generate` description to Drizzle Kit migration generation (still a real task in `database/<engine>/deno.json`, not Prisma client generation). |
| **Mermaid diagrams + committed SVGs** | 8 (4 pairs) | `docs/site/_diagrams/{database-schema-aggregation,fresh-page-model,saga-state-machine,streams-pipeline}.mmd` + `docs/site/assets/diagrams/*.svg` | **Update `.mmd` sources and re-render `.svg` assets** via `docs/site/_diagrams/render.ts` (`@mermaid-js/mermaid-cli@10.9.1` verified available via `npx`). |
| **Consumer skills & generated skill barrel** | 2 | `skills/deno/SKILL.md` (1 hit), `packages/cli/src/kernel/assets/skills.generated.ts` | **Update all consumer & internal DB skills**, regenerate `skills.generated.ts` via `gen:assets-barrel`, and refresh tracked `.agents/generated/consumer-skills/` via `deno task maint:dogfood-skills`. |
| **Pinned walk baseline (`walks.json`)** | 1 | `docs/content/_data/walks.json:197` | **Preserve unchanged.** Line 197 is on the `old` side of `g09-add-column`, which describes the frozen baseline commit (`3b6381ac2…`, `docs/site/_plan/16-docs-engine-plan.md:463-465`) where `database-migration.md` did contain `.prisma`. The `new` side has zero Prisma evidence. |
| **Syntax config & file-tree unit test** | 2 | `docs/site/_config.ts:199` (`prisma: plaintextLanguage`), `docs/site/_plugins/file-tree_test.ts:44` | **Preserve `_config.ts:199`** so legacy `.prisma` migration snippets in `upgrade.md` highlight cleanly (`code-languages_test.ts`); preserve or update `file-tree_test.ts:44` cleanly. |
| **Pinned coverage baseline (`coverage.json`)** | 1 | `docs/content/_data/coverage.json` (16 lines) | **Preserve unchanged.** Checked against pinned 1,798-row `baseline.json` (`reference/prisma-adapter-mysql/index.md*` rows are `"to": "dropped"`). |
| **Archived docs-engine planning notes** | 19 | `docs/site/_plan/**` (29 lines) | **Preserve unchanged (historical, excluded from `_site` build).** |
| **Edition 1 historical benchmark dataset** | 5 | `docs/site/comparisons/{_benchmarks-data.ts,_pg18.json,_two-series-data.ts,benchmarks.page.ts}`, `docs/site/assets/docs/pg18.js` (90 lines) | **Preserve historical measurements verbatim (no fabrication).** Confirm `benchmarks.page.ts` frames Edition 1 clearly as the historical `0.0.x` baseline. |
| **Total** | **76** | `38 + 8 + 2 + 1 + 2 + 1 + 19 + 5 = 76` | **26 preserved historical/baseline/config** (`1 + 1 + 19 + 5`, plus `_config.ts`), **48 active docs/diagrams/skills rewritten/regenerated**. |

### 1B. Additional Legacy Content Outside the 3-Token Sweep (`B3`, `N7`, `N8`)
Files surfaced by structural search (Prisma delegate patterns, `aspire wait postgres`, `database/postgres/schema`, `db generate` → `@database/zod`, missing `turso` engine, internal CLI skills, other public surfaces):

| Surface / File | Observed Legacy Content | W10 Disposition |
| --- | --- | --- |
| `docs/site/tutorials/workspace/05-route-authz.md:265` | `workspaceDb.member.findMany` (Prisma delegate call) | **Rewrite** to Drizzle query. |
| `docs/site/explanation/contracts.md:41,67` & `docs/site/web-layer/server.md:14` (plus link checks on `web-layer/builders.md:20`, `web-layer/route.md:17`) | `netscript db generate` described as the source of `@database/zod` | **Rewrite** to Drizzle space DTOs (`spaces/app/dto.ts`, `@database/dto` / `@database/zod`, `netscript db dto-emit`) while preserving `#generated-schemas-feed-public-contracts`. |
| `docs/site/orchestration-runtime/how-to/detached-start-agents-ci.md:131` | `aspire wait postgres` (now broken resource name) | **Rewrite** to `aspire wait main`. |
| `docs/site/explanation/aspire.md:254` & `docs/site/tutorials/workspace/06-deploy.md:85` | Primary Aspire DB resource named `postgres` | **Rewrite** to `main`. |
| `docs/site/orchestration-runtime/runtime-config.md:53` & `packages/config/README.md:55` | `schema: 'database/postgres/schema'` | **Rewrite** to `database/postgres/spaces` (matching Drizzle space directory layout). |
| `docs/site/_diagrams/contract-flow.mmd:8` & `docs/site/assets/diagrams/contract-flow.svg` | **5th stale diagram**: `db generate` producing `@database/zod` | **Update `.mmd` and re-render `.svg`** via `docs/site/_diagrams/render.ts` (`spaces/app/dto.ts` → `@database/dto` / `@database/zod`). |
| `docs/site/cli-reference.md:115` & `docs/content/start/create-a-project.md:70` | Engine lists omit `turso` | **Add `turso`** (`postgres`, `mysql`, `mssql`, `sqlite`, `turso`). |
| `docs/site/reference/database/index.md:204` | `$queryRawUnsafe` + `($1::text)::jsonb` guidance | **Preserve intentionally.** `$queryRawUnsafe` is the active `PostgresCommandClient` SQL surface in `@netscript/database/commands/postgres` (`createPostgresCommandClient` over `postgres@4.3.0`). |
| `docs/content/guides/apis/handle-a-missing-record.md:45` & `docs/content/_example/services/members/src/routers/get-member.ts:6` | `db.client.member.findUnique` | **Rewrite** both to Drizzle query matching `docs/content/_example/database/sqlite/spaces/`. |
| `docs/presentation/tour/data.html:9,36` | "The order service and its plugins share a Prisma client." | **Rewrite** to Drizzle database wording. |
| `docs/presentation/deck.html:2521` | `0.1.0: Drizzle ORM v1 replacing Prisma 7 (RFC 0019)` | **Preserve as historical milestone roadmap note.** |
| `docs/operations/kv-runtime-retention-backfill.md:5` | "This migration does not archive to Prisma." | **Rewrite** to "This migration does not archive to the SQL database." |
| `docs/architecture/doctrine/06-archetypes.md:220` | "Keep runtime clients, private workspaces and Prisma fragments out of these contributions." | **Preserve intentionally** (active doctrine prohibition banning legacy Prisma fragments). |
| `apps/docs/landing/{sections/live.tsx:56,data/included.ts:122,samples/invite.ts:37,44,samples/command.ts:24,data/trace.ts:33-65}` | Landing page copy, sample delegates, and recorded `prisma:client:*` spans | **Hand off explicitly to Landing lane** (per `lanes.md` Rule 1: `apps/docs/landing/` has its own dedicated Opus 5.6 owner and Figma screens; recorded in `drift.md` `D4` and `lanes.md` so W10 does not collide with Landing-owned assets/tests). |
| `skills/{netscript-build,netscript-operate,netscript}/SKILL.md`, `skills/help.md`, `.agents/skills/netscript-cli/{SKILL.md,commands.md,maintainer-cli.md}` | Incomplete DB verb maps, missing `db doctor`/7 governed MCP DB tools, stale `db:generate`/`studio` descriptions | **Update all 7 skill files** + run `gen:assets-barrel` and `maint:dogfood-skills`. |

### Frozen Paths (Zero Edits)
- `packages/mcp/benchmarks/questions/**`
- `packages/mcp/benchmarks/faults/**`
- `.llm/tools/docs/fixtures/legacy-carrier-parity/**`

## 2. Quickstart & README `main` Target Drift (`B2`, `N3`, `N4`)

W9b (`#3234`) changed default scaffold `appsettings.json` (`packages/cli/src/kernel/templates/aspire/generate-appsettings.ts:167`) to `PrimaryDatabase: "main"` and `NetScript.Databases.main` with `DataPath: ".data/main"`. Note that `packages/cli/src/kernel/adapters/database/workspace-resolver.ts:96-116` still resolves `--db postgres` by unique engine match, whereas the **hard runtime breaks** are `aspire wait postgres` and `.data/postgres`:

1. **`README.md:63`** (`<!-- readme-quickstart:start -->`) and **`packages/cli/e2e/src/domain/readme-quickstart.ts:24`** (plus its drift/unit tests): still execute `aspire wait postgres --status healthy --timeout 60` instead of `aspire wait main --status healthy --timeout 60`. (`netscript init my-app --db postgres --service --yes` stays `--db postgres` because `init` takes an engine name!)
2. **`packages/cli/e2e/src/application/gates/quickstart/aspire-walk.ts:63`** and **`packages/cli/e2e/tests/application/gates/quickstart-aspire-walk_test.ts:11`**: `aspire-walk.ts:63` hardcodes `aspire wait postgres`, and the unit test only checks `command.slice(0, 2)` (never asserting the resource argument `'main'`). Both MUST be updated to wait on `'main'` and assert `commands[2][2] === 'main'`.
3. **`packages/cli/e2e/src/application/gates/quickstart/database-integrity-walk.ts:35,53`**: hardcodes `.data/postgres` (must be `.data/main`) and passes `--db postgres` (normalize to `--db main`).
4. **`docs/site/quickstart.vto`** (`<!-- quickstart-walk:start -->` + prose at `:166-180,274`) and **`packages/cli/e2e/suites/quickstart/quickstart-walk-suite.ts:27-29`** (checked by `quickstart-command-drift_test.ts`): keep `netscript init my-app --db postgres --yes` (engine name), normalize `db init|generate|seed` to `--db main`, update `.data/postgres` → `.data/main` and `schema.prisma` (`:274`) → Drizzle spaces, and correct the stale prose claiming the scaffold has no tables until `db init` (`AutoMigrate: 'on-start'` + shipped `0001_init` migration) and claiming `db generate` builds a Prisma client.

## 3. Verbatim Public Exports Verified via `deno doc --json` (`B1`, `N9`)

Every symbol below was extracted verbatim from `deno doc --json` (v2) at `a5c97254d`:

- **`@netscript/database` (`packages/database/mod.ts`) & `@netscript/database/ports` (`packages/database/ports/mod.ts`)** — **7 narrow ports**:
  - `DbConnectionPort`, `TransactionPort`, `DbHealthPort`, `MigrationPort`, `SeedPort`, `DbTelemetryPort`, **`DbCdcPort`**
  - Core types/errors: `DbError`, `DbErrorCode`, `DbErrorDetails`, `DbRpcCode`, `requireRow`, `DatabaseProvider`, `DbCapabilities`, `DbDialect`, `DbOperations`, `DbTransactionHandle`, `IsolationLevel`, `TransactionOptions`, `TX_BRAND`, `TransactionClientPort`, `withTransaction`, `parseConnectionString`, `buildPostgresConnectionString`, `buildMssqlConnectionString`, `allocateConnections`
- **`@netscript/database-drizzle` (`packages/database-drizzle/mod.ts`)**:
  - `defineDbSpace`, `orderSpaces`, `pgExtension`, `PgExtension`, `PgExtensionOptions`, `defineView`, `ViewDescriptor`, `ViewOptions`, `ViewSource`, `DbSpaceDescriptor`, `SpaceDialect`, `SpaceMigration`, `SpaceOptions`
- **`@netscript/database-drizzle/dto` (`packages/database-drizzle/src/dto/mod.ts`)**:
  - `crudSchemas` (returns `{ idSchema, entitySchema, createSchema, updateSchema }`), `CrudSchemas`, `PatchSchema`, `wireCodec`, `WireCodec`, `WireField`, `WireFields`, `cursorPage`, `CursorPage`, `CursorOptions`
- **`@netscript/database-drizzle/hooks` (`packages/database-drizzle/src/hooks/mod.ts`)**:
  - `createDbHooks`, `DbHooks`, `DbHookRegistration`, `DbHookContext`, `DbQueryContext`, `DbQueryInterceptor`, `DbConnectionObserver`, `DbTransactionObserver`, `DbMigrationObserver`
- **`@netscript/database-drizzle/telemetry` (`packages/database-drizzle/src/telemetry/mod.ts`)**:
  - `instrument`, `DbInstrumentation`, `DbTelemetryOptions`, `InstrumentedConnection`, `DbOperation`, `DbQueryRecord`, `DbQueryScope`
- **`@netscript/database-drizzle/migrations` (`packages/database-drizzle/src/migrations/mod.ts`)**:
  - `createMigrationPort`, `migrationDigest`, `splitPostgresSql`, `splitSqlForDialect`, `MigrationPort`, `ApprovedExtension`, `ExtensionInstall`, `ExtensionRequirement`, `ExtensionState`
- **`@netscript/database-drizzle/control-plane` (`packages/database-drizzle/src/control-plane/mod.ts`)**:
  - `runKit`, `normalizePull`, `emitDto`, `emitSpace`, `verifyEmission`
- **`@netscript/database-drizzle-postgres` (`packages/database-drizzle-postgres/mod.ts`)**:
  - `defineDbSpace`, `postgres`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `createSystemDbCapability`, `createPostgresAuditSink`, `fromAspire`, `mapPostgresError`, `postgresCapabilities`
  - **Principals (`packages/database-drizzle-postgres/src/domain/principals.ts`):** login principals are **`migration_owner`**, **`tenant_runtime`**, and **`replication_reader`**; **`netscript_app_tenant`** (`TENANT_ROLE_NAME`) is the `NOLOGIN` role assumed via `SET LOCAL ROLE`, NOT a login principal.
- **`@netscript/database-drizzle-postgres/extensions` (`packages/database-drizzle-postgres/src/extensions/mod.ts`)**:
  - `pgVectorExtension`, `postgisExtension`, `citextExtension`, `citext`, `cosineSimilarity`, `l2Similarity`, `stDWithin`, `stIntersects`, `stMakeEnvelope`, `stSrid`, `stX`, `stY`, `GeoEnvelope`, `GeoPoint`, `PgExtensionConfig` (note: `pgExtension` is exported from `@netscript/database-drizzle`)
- **`@netscript/database-drizzle-postgres/rls` (`packages/database-drizzle-postgres/src/rls/mod.ts`)**:
  - `buildPrincipalProvisioningSql`, `TENANT_ROLE_NAME`, `TENANT_SETTING_KEY`, `tenantColumn`, `tenantIsolation`, `verifyRlsPrincipals`
- **`@netscript/database-drizzle-postgres/realtime` (`packages/database-drizzle-postgres/src/realtime/mod.ts`)**:
  - `createEmbeddedRealtime`, `defineRealtimeQueries`, `defineCdcStreamProjection`, `verifyCdcPrerequisites`, `createPostgresCdcPort`, `createMaterializedViewRefresher`, `ensureMaterializedViewWatermarkTable`, `createCdcFanoutDeliverer`, `makeRealtimeIdempotencyKey`
  - **Composite-PK eligibility rule (`embedded.ts:17-26,93-95`):** `defineRealtimeQueries` / `createEmbeddedRealtime` enforce single-column PK tables (`db.capability.unsupported` on composite PKs); multi-tenant composite-PK tables MUST use `defineCdcStreamProjection` + `createPostgresCdcPort`.
- **`@netscript/database-drizzle-postgres/effect` (`packages/database-drizzle-postgres/src/effect/mod.ts`)**:
  - `makeNetScriptEffectDbLayer`, `NetScriptEffectDb`, `DbExecutionContextService`, `withEffectDbExecutionContext` (standalone preview; mixed ambient sessions fail closed with `db.tx.context_mismatch`)
- **`@netscript/database-drizzle-postgres/testing` (`packages/database-drizzle-postgres/src/testing/mod.ts`)**:
  - `withDbExecutionContext`, `createTestDatabase`, `withRollback`, `provisionTestPrincipals`
- **Other dialect packages (`mysql`, `mssql`, `sqlite`, `turso`)**:
  - `@netscript/database-drizzle-{mysql,mssql,sqlite,turso}` export: `defineDbSpace`, `mysql`/`mssql`/`sqlite`/`turso`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `fromAspire`, `map{Mysql,Mssql,Sqlite,Turso}Error`, `{mysql,mssql,sqlite,turso}Capabilities` (plus `./migrations`, `./testing`).
  - Dialect view/schema builders (`pgView`, `pgMaterializedView`, `mysqlView`, `mssqlView`, `mssqlSchema`, `sqliteView`) are exported from upstream **`drizzle-orm/<dialect>-core`** (`drizzle-orm/pg-core`, `drizzle-orm/mysql-core`, `drizzle-orm/mssql-core`, `drizzle-orm/sqlite-core`), wrapped with `defineView` from `@netscript/database-drizzle`.
- **`@netscript/sdk/cache/db-invalidation` (`packages/sdk/src/cache/db-invalidation.ts`)**:
  - `defineDbCacheRegistry`, `createDbCacheCoordinator`, `createMemoryDbCacheGenerationStore`, `createRedisDbCacheGenerationStore`, `buildDbCachePrefix`, `buildDbCacheQueryKey`, `compareWatermarks`, `encodeMonotonicWatermark`
- **`@netscript/plugin-streams-core/cdc` (`packages/plugin-streams-core/cdc.ts`)**:
  - `bindCdcStreamProxy`, `createCdcStreamPublisher`, `CdcStreamDeliveryError`

## 4. Docs Invariants, Protected Anchors & Nav Order (`B3`, `N5`, `N12`)

- **Protected heading anchors (MUST remain intact — verified by `docs/site check:links` & MCP guidance tests):**
  - `/data-persistence/database/#generated-schemas-feed-public-contracts` (5 inbound links: `contracts.md:48`, `services.md:60`, `builders.md:20`, `route.md:17`, `server.md:14`)
  - `/data-persistence/database/#how-persistence-is-wired` (`database-migration.md:79`)
  - `/data-persistence/database/#query-telemetry-and-tracing` (`telemetry.md:260`)
  - `/data-persistence/how-to/use-a-second-database/#4-decision-rule-direct-application-ownership-vs-reusable-integration-adapter`, `#unsupported-by-netscript-supported-by-drizzle-custom-external-driver-example`, `#connect-an-external-database-by-hand` (`packages/mcp/tests/fixtures/guidance-evaluation.json:69-71`) + `comp.tabbedCode` (`tools/fresh-ui-browser/docs-tests/documentation-checks.ts:44`)
  - `/quickstart/#3-start-the-resource-graph` (`index.vto:122`) and `/quickstart/#know-what-you-own` (`index.vto:56`)
- **Non-colliding `order` frontmatter under `docs/site/data-persistence/`:**
  - `database.md` (`order: 1`), `kv-queues-cron.md` (`order: 2`, unchanged), `mssql-and-engines.md` (`order: 3`), `extensions-and-views.md` (`order: 4`), `realtime-and-caching.md` (`order: 5`).
- **Baseline gates:** `docs:maintenance`, `docs:walks`, `docs:coverage`, `docs:exports-drift`, `docs:readme-fences`, `docs:snippets`, `docs/site check:links`, `docs:parity`, `maint:dogfood-skills:check` (currently failing locally with 10 stale files under tracked `.agents/generated/consumer-skills/` — will be refreshed via `maint:dogfood-skills`).

## 5. Guarded Runtime Release Gate & W0 Baseline Contract (`B5`, `N11`)

- **W0 Baseline Schema (`.llm/runs/rfc-0019-w0/baseline.ts:39-122`):**
  - `guarded(store, manifestHash)` validates the W0 baseline manifest (`revision === pinnedMain`) and returns `void` — it does NOT validate W10 candidates or return measurements.
  - Required fields on every W0 manifest & run: content-addressed `workload` and `dataset` SHA-256 digests, `engine: 'postgres18'`, `postgresMajor: 18`, `vcpu: 1`, `mode: 'guarded'`, `window: 'full'`, `steadyRps: 50`, `clients`, `warmupSeconds`, `warmupWindows >= 2`, `durationSeconds`, `maxWarmupDriftPct` (enforced: `Math.abs(r.warmupDriftPct) <= manifest.maxWarmupDriftPct`), distinct `sha256:` image digests for `appImage` and `pgImage`, single `policy.cache` (`'cold'` or `'warm'`) per 5-run manifest (`policy: { rls: true, hooks: true, views: true, sdkCaching: true, otel: 'sanitized', cache }`), identical `argv`, 5 unique `id`s, 5 distinct raw outputs deep-equal to summaries, `dropped: 0`, `errors: 0`, `exit: 0`, `conformance: true`, positive finite `ceiling`, `steadyP99Ms`, `peakRssBytes`.
  - **Confidentiality (`baseline.ts:39`):** *"Private content store. Measurements never flow to stdout or public receipts."* Any W10-vs-W0 comparator MUST emit only pass/fail booleans and control-check metadata — NEVER baseline numbers or ratios (because candidate medians + ratios would disclose private baseline figures).
- **Existing CDC Proof Reuse (`N11`):** `packages/database-drizzle-postgres/tests/realtime_test.ts:348-790` already proves failed sink delivery holding `confirmed_flush_lsn`, replay/idempotency, slot recreation, tenant moves, and `createMaterializedViewRefresher` concurrency; W10's `verify-guarded-runtime.ts` integrates these real primitives against live DinD PostgreSQL 18 + Garnet 2.2.14.
- **Honesty boundary:** `W0_PRIVATE` is unmounted, `drizzle-orm`/`drizzle-kit` remain at `1.0.0-rc.6` (not `1.0.0` GA), and `0.1.0` OIDC canary publication (`e2e-cli-prod`) is owner-dispatched post-GA. Candidate runs are explicitly labeled **`"candidate, unmatched until compared"`** (`Refs #2800`, `DEBT_ACCEPTED`).
