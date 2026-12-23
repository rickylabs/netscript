# RFC 0019 W9c Research — Prisma Decommissioning, Doctrine Closure & Lockfile Purge

- **Issue:** `#2799` (`[RFC 0019 W9] Complete Prisma decommissioning & AP-17 / AP-3 Doctrine closure`, `Part of #2789`, Milestone `37` `"Drizzle v1 Database Architecture"`).
- **Sub-PR Position:** Third and final sub-PR for `#2799` (`W9a #3231` merged at `1e56cd6ecce44000589ea07c422a500a8a47c677`, `W9b #3234` merged at `19b6fb9594d0195f7956e45abd03c4f9896dcab4`). This PR carries `Closes #2799` and `Part of #2789`.
- **Branch / Base:** `feat/drizzle-w9c-prisma-purge` cut from `origin/next` (`19b6fb9594d0195f7956e45abd03c4f9896dcab4`), merged forward with `origin/next` (`16ff73a49`, `#3237`).
- **Repository History Check:** `git rev-parse --is-shallow-repository` = `false` (full history available locally).

---

## 1. Decommissioning Ledger Audit Against Live `origin/next`

Every row of RFC 0019's Decommissioning Ledger (`rfcs/0019-drizzle-v1-database-architecture.md:118-137`) was verified against tracked files at `19b6fb9594d0195f7956e45abd03c4f9896dcab4`:

| Ledger # | Path(s) on `origin/next` | Status on `19b6fb959` | W9c Action |
| --- | --- | --- | --- |
| 1 | `packages/database/scripts/patch-prisma-client.ts` | Still present & exported via `./scripts` | **DELETE** (entire `packages/database/scripts/`) |
| 2 | `packages/database/scripts/{fix-zod-imports,generate-zod}.ts` | Still present & exported via `./scripts` | **DELETE** |
| 3 | `packages/database/scripts/plugin-migrations.ts` | Still present; used only by `tests/plugin-migrations_test.ts` & `tests/saga-command-postgres_test.ts` | **DELETE** |
| 4 | `packages/database/prisma-tracing.ts`, `packages/database/src/adapters/{prisma-tracing-attachment,prisma-poll-observation}.ts`, `packages/database/mod.ts` (`enableInstrumentation`) | Still present & exported via `./tracing` and root `.` | **DELETE** (replaced by sanitized Drizzle OTel + `packages/database-drizzle-postgres/tests/attribution_live_test.ts`) |
| 5 | `packages/database/extensions/sql-json.extension.ts`, `extensions/mod.ts` | Still present & exported via `./extensions` and root `.` | **DELETE** |
| 6 | `packages/prisma-adapter-mysql/` (17 files), `packages/database/adapters/{postgres,mssql,mysql}.adapter.ts`, `adapters/mod.ts`, `src/adapters/postgres-driver-factory.ts` | Still present (`packages/prisma-adapter-mysql` added at `0ef13de359b1eb1cdd653ab4400ae57fd19644f6` on `2026-06-05`, verified ancestor of both `origin/main` and `origin/next`); `connection-strings/{postgres,mysql,mssql}.ts` already landed in W1; `mssql.provider.ts` already Drizzle-clean in W7 | **DELETE** `packages/prisma-adapter-mysql/` and Prisma adapter shims; **RETAIN** `connection-strings/{postgres,mysql,mssql}.ts` (moving `tokenize-ado-net.ts` & `postgres-connection-string{,-error}.ts` out of `adapters/`), `pg-fast.ts` (moving impl into `src/adapters/pg-fast.ts`), and pure `allocateConnections` |
| 7 | `packages/cli/src/kernel/adapters/plugin/{prisma-declaration-scanner,prisma-schema-writer,db-integration}.ts` | Scanner & writer already deleted in W9b; `db-integration.ts` is Drizzle-only | Verified complete; remove remaining `prisma-adapter-mysql`, `NETSCRIPT_DATABASE_{SCRIPTS,TESTING,TRACING}`, `postgres-connection-string.ts.template`, and obsolete test fixtures (`postgres-normalizer/`, `install-saga-command-schema.ts`) |
| 8 | `packages/cli/src/kernel/adapters/database/operations/` | `refresh-generated-client-consumers.ts` already deleted in W9b; remaining files are generic Aspire/direct orchestration | Verified complete |
| 9 | `packages/cli/src/kernel/adapters/deploy/compile/compile-bundler.ts` | Kept; `@prisma/client` WASM comment already cleaned | Verified complete; update `compile-service_test.ts` to drop `@prisma/adapter-pg` / `@prisma/client` test fixtures |
| 10 | `packages/auth-better-auth/src/better-auth.ts`, `mod.ts`, `plugins/auth/` | Transitional `prismaAdapter`, `AUTH_PRISMA_MODEL_NAMES`, `BetterAuthPrismaClient`, `BetterAuthPrismaProvider`, `plugins/auth/database/auth.prisma`, `AUTH_PRISMA_CONTRACT` still present alongside Drizzle path | **DELETE** transitional Prisma branch, `auth.prisma`, `prismaContract`, and fallback in `plugins/auth/services/src/backend-registry.ts` (fail closed when Drizzle `ns_auth` space is absent) |
| 11 | `packages/database/src/commands/adapters/prisma-transactions.ts`, `packages/database/scripts/migrate.ts`, `packages/plugin-sagas-core/src/stores/{prisma-saga-store,prisma-saga-transition-store,prisma-saga-command-retention}.ts`, `saga-store-backend.ts` | Still present; `DurableSagaStoreBackend` still accepts `'prisma'` | **DELETE** `./commands/prisma`, `scripts/migrate.ts`, `prisma-saga-*.ts`, `PrismaSagaInstanceProjection`, `runner-prisma-client.ts`; restrict `DurableSagaStoreBackend` to `'kv' \| 'database'` & `SagaProjectionBackend` to `'kv' \| 'database' \| 'none'`, **failing closed on `'prisma'` with `nextAction`**; **RETAIN** `@netscript/database/commands` & `@netscript/database/commands/postgres` without Prisma imports or `@prisma/instrumentation-contract` |
| 12 | `packages/database/ports/database-client.ts` (`DatabaseAdapter<TClient>`, `DatabaseAdapterFactory`), `testing/mock-database.ts` | Still present (AP-3 debt open) | **DELETE** `ports/database-client.ts` & `testing/`; move `DatabaseProvider`, `IsolationLevel`, `TransactionOptions` into `ports/transaction-options.ts` for `@netscript/database/commands` & `@netscript/service/commands` |
| 13 | `generate-register-tools.ts`, `generate-apphost-{deno,package}-json.ts` | Already migrated to Drizzle in W6/W9b; `packages/aspire/constants.ts:92` still has `PrismaStudio` | Remove `CONFIG_SECTIONS.PrismaStudio` & update `packages/aspire/config.ts` (`SagaStoreBackend`, `SagaProjectionBackend`) |
| 14 | Additional shipped consumers: `packages/plugin` (`DbSchemaContribution`, `MigrationContribution`, `prismaContract`), `plugins/{sagas,workers,triggers}/database/*.prisma` + `*.migration.sql`, `plugins/workers/mod.ts`, `packages/cli/src/kernel/assets/plugins/service-context.ts.template` (`$disconnect`), `packages/service` (`$disconnect`, `$queryRaw`, `deno task prisma:migrate`), `packages/telemetry` (`prismaFailure`), `packages/logger` (`PrismaClientKnownRequestError`), `packages/contracts` (`buildPrismaWhere`, `PrismaModelDelegate`), `packages/plugin-notifications-core` (`adaptPrismaSqlClient`), `packages/mcp` (`workspace-db-inventory.ts`) | Still present in live code | Purge all Prisma shims, `$disconnect`/`$queryRaw` hooks, and legacy `.prisma` schemas; rename `buildPrismaWhere` → `buildFilterWhere` & `PrismaModelDelegate` → `QueryModelDelegate`; preserve dollar-quoted `DO` block test fixtures locally for `database-drizzle`/`database-drizzle-postgres`; keep `hashPrismaSchemaFiles` in `packages/mcp` strictly for the retained `netscript db adopt` workflow |

---

## 2. Live `packages/database` Doctrine Baseline (`check-doctrine.ts`)

Running `deno run --allow-read --allow-run .llm/tools/fitness/check-doctrine.ts --root packages/database --text` on `19b6fb959` reports:

- `FAIL=0 WARN=8 INFO=1`
- All 8 warnings come exclusively from files scheduled for W9c deletion:
  - `A8/AP-1/F-1`: `scripts/fix-zod-imports.ts` (555 LOC), `scripts/migrate.ts` (515 LOC), `adapters/mssql.adapter.ts` (537 LOC), `extensions/sql-json.extension.ts` (642 LOC)
  - `F-16`: 16 immediate children in `packages/database/` (cap 12)
  - `A13`: `Deno.exit` in `scripts/migrate.ts` and `scripts/generate-zod.ts`
  - `F-5/F-6`: `export default` in `extensions/sql-json.extension.ts:641`

Deleting the Prisma directories (`adapters/`, `extensions/`, `scripts/`, `testing/`, `prisma-tracing.ts`, `package.json` after moving `@opentelemetry/api` to `deno.json` `imports`) drops immediate children to **11** (<= 12) and eliminates **every single warning** (`FAIL=0, WARN=0`), satisfying the `AP-17` and `AP-3` closure gates in `.llm/harness/debt/arch-debt.md:620-644`.

---

## 3. `command-postgres` Conformance Suite & Zero-Prisma Execution

`.github/workflows/command-postgres.yml` runs three jobs:
1. `command-postgres` → `.llm/tools/command-postgres-conformance.sh`
2. `drizzle-postgres-18` → attribution, W5 plugin acceptance (`packages/service/tests/drizzle-postgres-plugins_test.ts`), W6 CLI acceptance, W9a starter acceptance
3. `drizzle-engine-matrix` → 4-lane cross-dialect matrix

Currently `.llm/tools/command-postgres-conformance.sh` executes 7 suites, ALL of which shell out to `npm:prisma@7.10.1 generate` + `@prisma/adapter-pg`:
1. `packages/database/tests/saga-command-postgres_test.ts` — tests legacy `sagas.prisma` + `*.migration.sql` sidecar appending (`plugin-migrations.ts`) + `PrismaSagaCommandRetention`. Replaced by Drizzle `ns_sagas` migrations & `plugins/sagas/tests/database-postgres_test.ts`.
2. `packages/database/tests/prisma-attribution-postgres_test.ts` — tests `@netscript/database/tracing`. Already replaced by `packages/database-drizzle-postgres/tests/attribution_live_test.ts` in `drizzle-postgres-18`.
3. `packages/database/tests/commands-postgres_test.ts` (recovery + legacy) — tests `createPostgresCommandStore` (C4 receipt/audit/outbox atomicity, `lock_timeout` busy claim, serialization retry, rollback, abort). Only uses Prisma to obtain `{ $queryRawUnsafe, $executeRawUnsafe, $transaction }`.
4. `packages/database/tests/commands-relay-postgres_test.ts` (recovery + legacy) — tests `createPostgresCommandOutboxRelayStore`, `createPostgresOutboxNotifier`, `createPostgresRelayListener`. Only uses Prisma to obtain `{ $queryRawUnsafe, $executeRawUnsafe, $transaction }`.
5. `packages/plugin-sagas-core/tests/prisma-transition-postgres_test.ts` — tests `PrismaSagaStore` + `createPrismaSagaTransitionStore` + `PrismaSagaInstanceProjection`. Replaced by `createDrizzlePostgresSagaTransitionStore` + `createDrizzlePostgresSagaProjection` (already exercising real PG 18 in `drizzle-postgres-plugins_test.ts`, plus we will add direct Drizzle `assertAtomicTransitionConformance` + rollback-per-table coverage!).
6. `packages/plugin-sagas-core/tests/saga-relay-cohort_test.ts` — tests `SagaEngine` atomic outbox emission + C5 `createCommandOutboxRelay` + `createWorkerCommandOutboxSink` + `createPostgresCommandOutboxRelayStore`. Migrates cleanly to Drizzle `ns_sagas` (`createDrizzlePostgresSagaTransitionStore`) + `postgres` relay bridge!
7. `plugins/sagas/tests/runtime/publish-process-postgres_test.ts` & `projected-receipt-postgres_test.ts` — test real HTTP saga process crash/replay/reversed-delivery/stale-writer and issue 2390 projected atomic saga worker relay + stream receipt across restarts. Migrate cleanly to Drizzle `ns_sagas` (`createDrizzlePostgresSagaTransitionStore` + `createDrizzlePostgresSagaProjection` + `createDrizzleSagaServiceDatabaseClient`) + `postgres` relay bridge!

### Critical Technical Findings for Zero-Prisma `command-postgres`
- `packages/database/src/commands/adapters/postgres-relay-recovery.ts:1` imports `getGlobalTracingHelper` from `@prisma/instrumentation-contract` solely for the optional `netscriptObserveNextDue` hook previously installed by `prisma-tracing.ts`. Removing that import removes the last `@prisma/*` import in `packages/database/src/commands/`.
- `packages/database/src/commands/adapters/postgres-command-errors.ts` currently only extracts SQLSTATE from `PrismaClientKnownRequestError` / `DriverAdapterError` and treats `P2028` at `phase === 'begin'` as a retryable admission failure. `packages/database/tests/commands-postgres-errors_test.ts:124,148-172` explicitly requires unnamed `Object.assign(new Error('domain'), { code: '40001' })` to stay unclassified (passing through as business error and non-retryable at commit), and Node error codes such as `EPERM`/`EPIPE` are also 5 uppercase letters. Therefore `postgresCommandCode` MUST restrict SQLSTATE extraction strictly to authentic `postgres` `PostgresError` (`name === 'PostgresError'`, `typeof severity === 'string'`, 5-char SQLSTATE `/^[0-9A-Z]{5}$/`) — directly or unwrapped from `DrizzleQueryError.cause` / `DbError.cause` — and authentic `@netscript/database/contracts` `DbError` (`'db.tx.serialization_failure'` → `'40001'`, `'db.tx.deadlock_detected'` → `'40P01'`), while preserving `phase === 'begin'`-only admission retry for authentic connection/pool admission timeouts (`DbError` `'db.connection.timeout' | 'db.connection.unavailable'` and `postgres` `CONNECT_TIMEOUT`/`CONNECTION_ENDED`/`CONNECTION_CLOSED`/`CONNECTION_DESTROYED`).
- Shipping `createPostgresCommandClient` directly from `@netscript/database/commands/postgres` (backed by `postgres@4.3.0`, with optional validated `searchPath` for schema-scoped consumers like `ns_sagas`) replaces deleted `prismaTransactions` (`@netscript/database/commands/prisma`) so production callers and conformance tests share one first-party bridge.
- `plugins/sagas/database/command-outbox.migration.sql` is currently read by two Drizzle test suites (`packages/database-drizzle/tests/split_test.ts:7` and `packages/database-drizzle-postgres/tests/postgres_live_test.ts:841`) solely to verify splitting/applying dollar-quoted `DO $netscript$ ... END $netscript$;` blocks; both must be migrated to local test fixtures before deleting `command-outbox.migration.sql`.
- `plugins/sagas/src/runtime/saga-runner.ts` enforces per-saga `retention.archiveToDb` (default `false`) on KV projection archival, and `plugins/sagas/streams/producer.ts:118-126` pages `sagaInstance.findMany` with `orderBy: [{ updatedAt: 'asc' }, { correlationId: 'asc' }]`, `take: 100`, `skip: offset`; both require explicit Drizzle equivalents (`FilteredSagaInstanceProjection` and multi-key `orderBy` across all dialects in `createDrizzleSagaServiceDatabaseClient`).
- In `.llm/tools/command-postgres-conformance.sh`, listening on both the isolated Unix socket AND a dedicated ephemeral TCP port on `127.0.0.1` (`-k "$COMMAND_POSTGRES_SOCKET" -h 127.0.0.1 -p "$PGPORT"`) lets `postgres` tests and `drizzle-orm/postgres` (`ns_sagas` Drizzle tests) share the same temporary native PostgreSQL instance in CI (and locally against PG 18 via DinD!).
- Also note: `packages/service/tests/drizzle-postgres-plugins_test.ts:257-259` currently injects `catalog['@prisma/adapter-pg']` and `catalog['@prisma/instrumentation-contract']` into its consumer `deno.json` import map — those 2 lines MUST be removed when those entries leave root `deno.json` `catalog`!

---

## 4. Lockfiles, Catalog & Reference Locks Inventory

Root `deno.json` `catalog` entries to remove:
- `@prisma/adapter-mssql`
- `@prisma/adapter-pg`
- `@prisma/client`
- `@prisma/driver-adapter-utils`
- `@prisma/instrumentation-contract`
- `prisma`
- `pg` (zero remaining workspace members use `"pg": "catalog:"`; `packages/cli/src/kernel/constants/windows.ts` keeps its standalone userland string `'npm:pg@^8.23.1'` for optional `netscript compile` externalization)

Maintained lockfiles to refresh cleanly via Deno (`--frozen=false` / dedicated refresh tasks; NEVER delete caches or run `deno cache --reload`):
1. `deno.lock` (`deno install --frozen=false`)
2. `packages/fresh-ui/deno.lock` (`deno task --cwd packages/fresh-ui lock:update` — required by `deps:check` `check-private-lock-workspace.ts`)
3. `packages/cli/e2e/fixtures/desktop-native/deno.lock` (`deno task deps:refresh:desktop-lock`)
4. `packages/cli/e2e/fixtures/clean-clone-readme/deno.lock` (`deno task deps:refresh:readme-lock`)
5. `resources/examples/expo-streams/deno.lock` (`deno install --lock=deno.lock --frozen=false --entrypoint stream-react.fixture.ts` in `resources/examples/expo-streams`)

Obsolete fixture lockfile to DELETE:
- `packages/cli/tests/fixtures/postgres-normalizer/` (`deno.json`, `deno.lock`, `probe.ts`, `README.md`) — no longer referenced by `postgres-normalizer_test.ts` (migrated to Drizzle in W9b). Update `.llm/tools/testing/locked-fixture_test.ts` lines 124–168 to test multi-lock merging without `postgres-normalizer/deno.lock` or `@prisma/config`.

---

## 5. Docs, Generated Carriers & Hosted CI Gates Impact

Hosted CI (`ci.yml`, `pages.yml`, `pr-metadata-gates.yml`, `command-postgres.yml`, `e2e-cli.yml`) runs strict validation on every PR. Deleting `packages/prisma-adapter-mysql` and removing legacy exports from `@netscript/database`, `@netscript/plugin`, `@netscript/plugin-sagas-core`, `@netscript/auth-better-auth`, `@netscript/service`, and `@netscript/contracts` directly impacts:
1. `breaking-migration` (`pr-metadata-gates.yml`): requires a non-empty `## Breaking change and migration` section in the PR body when the `breaking` label is present.
2. `docs:exports-drift` (`pages.yml`): `.llm/tools/docs/check-exports-drift.ts` maps `prisma-adapter-mysql`, `database`, `contracts`, etc. Must remove `prisma-adapter-mysql` from `AUTHORITATIVE_MAPPING`, delete `docs/site/reference/prisma-adapter-mysql/`, and update `docs/site/reference/{database,contracts}/index.md` + `docs/site/reference/contracts/examples_test.ts`.
3. `docs:snippets` + `docs:jsdoc-examples` + `docs:readme-fences` (`ci.yml` + `pages.yml`): compiles TypeScript fences across `docs/site/`, `packages/*/README.md`, `plugins/*/README.md`, and exported JSDoc examples. Any snippet importing deleted subpaths (`@netscript/database/{adapters/*,tracing,scripts,extensions,testing,commands/prisma}`, `@netscript/prisma-adapter-mysql`, `PrismaSagaStore`, `BetterAuthPrismaClient`, `DbSchemaContribution`, `MigrationContribution`) MUST be updated so compilation passes 100%.
4. `docs/site build`, `check:links`, `docs:links`, `docs:copy`, `docs:accuracy`, `apps/docs verify`, `docs:parity`, `docs-utility-browser` (`pages.yml` + `ci.yml`):
   - Remove `'prisma-adapter-mysql'` from `docs/site/_data/xref.ts`, `tools/docs-site/tour/catalog.mjs` (and regenerate `docs/presentation/brand/samples.js` via `node tools/docs-site/tour/build-editor.mjs`), `.llm/tools/docs/snippet-supports.ts`, `docs/content/_data/coverage.json`, `docs/content/_data/coverage-owners.json`, and `.llm/tools/docs/copy-baseline.json`.
   - Update `README.md:187-188`, `.llm/tools/docs/jsdoc-example-corpus_test.ts:26-28`, `.llm/tools/docs/jsdoc-example-compiler_test.ts:597-616`, and `tools/fresh-ui-browser/docs-tests/docs.spec.ts:1599-1600`.
   - Preserve `.llm/tools/release/baselines/public-surfaces.json` as an intentional prior-release snapshot (refreshed at release cut; non-blocking `continue-on-error` in `.github/workflows/surface-diff.yml:98`).
   - Remove all links/xrefs to `/reference/prisma-adapter-mysql/` and `ref:prisma-adapter-mysql` in `docs/site/data-persistence/database.md` and `docs/site/data-persistence/how-to/use-a-second-database.md`.
   - Leave `.llm/tools/docs/fixtures/legacy-carrier-parity/digests.json` untouched (frozen historical decoding fixture) and leave `packages/mcp/benchmarks/questions/` strictly untouched (frozen benchmark questions).
5. Generated carriers to regenerate:
   - `deno task gen:agent-docs-prose` (`packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts`)
   - `deno task gen:mcp-export-corpus --allow-dirty` (`packages/mcp/src/infrastructure/export-surfaces/export-surface-corpus.generated.ts`)
   - `deno task gen:assets-barrel` (`packages/cli/src/kernel/assets/{embedded,agent-docs,skills,agent-tools}.generated.ts`, etc.)
   - `deno task gen:publish-assets` (`packages/mcp/src/publish-assets.generated.ts`)
   - `deno run --allow-read --allow-write --allow-run=git .llm/tools/validation/aspire-surface-manifest.ts`
   - Update `.github/scripts/ci-test-shards.json` to remove deleted test paths.

---

## 6. Intentional Allowlist for the W9 Final Grep Audit

RFC 0019 W9 requires auditing:
`git grep -in -E 'prisma|\$queryRawUnsafe|DatabaseAdapter<|db:generate' -- packages/ plugins/ resources/ deno.json deno.lock`

Expected allowlisted matches after W9c:
1. **Adoption parser & `netscript db adopt` workflow (explicitly retained by RFC 0019):**
   - `packages/cli/src/kernel/adapters/database/drizzle/{prisma-schema-parser,adopt-reconciler,adopt-sql-builder,plugin-adopt-catalog}.ts`
   - `packages/cli/src/kernel/application/database/adopt-prisma-database.ts`
   - `packages/cli/src/public/features/db/operations/adopt-db-command.ts`
   - `packages/mcp/src/infrastructure/db/workspace-db-inventory.ts` (`hashPrismaSchemaFiles` for `db adopt` approval binding)
   - `packages/cli/tests/drizzle-w6-{cli,postgres_live}_test.ts`, `drizzle-w7-cli_test.ts` (testing `db adopt` and asserting absence of `@prisma/*`)
2. **Fail-closed migration refusals with `nextAction` (explicitly required by RFC 0019):**
   - `packages/cli/src/kernel/adapters/database/scaffolder.ts`, `packages/cli/src/kernel/application/scaffold/validate-init.ts`, `packages/cli/src/public/features/{init/run-init-command,db/add/plan-db-add,db/operations/db-operation-command,plugins/install/install-plugin-command}.ts`, `packages/cli/src/local/features/plugins/install/install-local-plugin-command.ts`, `packages/cli/src/maintainer/features/init/init-command.ts`
   - `packages/plugin-sagas-core/src/stores/saga-store-backend.ts` (refusing `'prisma'` with `nextAction`)
   - Negative-control assertions in CLI/sagas tests (`drizzle-default-scaffold_test.ts`, `init-command_test.ts`, `add-db_test.ts`, `operation-runner-helpers_test.ts`, `saga-store-backend_test.ts`, etc.)
3. **Retained `@netscript/database/commands/postgres` structural raw-SQL seam (`$queryRawUnsafe`):**
   - `packages/database/src/commands/{ports/postgres-command-client,adapters/*}.ts` and `packages/database/tests/` + `packages/service/tests/commands-postgres-completion_test.ts` (zero Prisma imports; pure structural PostgreSQL callback SQL seam preserving `@netscript/database/commands/postgres` and frozen `packages/mcp/benchmarks/questions/g09.json`)
4. **Frozen historical artifacts & benchmarks (must NOT be modified):**
   - `packages/mcp/benchmarks/questions/*.json` and `packages/mcp/benchmarks/faults/`
   - `*/CHANGELOG.md` historical release entries
   - `packages/cli/e2e/tests/application/gates/fixtures/aspire-describe-follow-17.0.0-*.ndjson` (historical Aspire 17 wire captures)
   - `packages/cli/src/kernel/assets/agent-docs.generated.ts` & `packages/mcp/src/infrastructure/docs/agent-docs-prose.generated.ts` (generated from `docs/site/` until W10 completes the full docs prose overhaul)
5. **Zero hits** for: `@prisma/*`, `npm:prisma`, `prisma-adapter-mysql`, `DatabaseAdapter<`, `DatabaseAdapter` (word match across `packages/` & `plugins/`), `$disconnect` / `$queryRaw` (outside frozen benchmarks/changelogs/historical captures), `DbSchemaContribution`, `MigrationContribution`, `PrismaSagaStore`, `PrismaSagaTransitionStore`, `PrismaSagaCommandRetention`, `PrismaSagaInstanceProjection`, `BetterAuthPrismaClient`, `adaptPrismaSqlClient`, `buildPrismaWhere`, `PrismaModelDelegate`, `db:generate` (live task registrations).
