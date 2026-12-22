# Drift Log — RFC 0019 W9a (`Refs #2799`)

## Recorded Architecture & Scope Decisions

### D1. Three-PR Topological Decomposition for W9 (`#2799`)
- **Context:** Hosted CI (`e2e-cli.yml` `scaffold-runtime` / `scaffold-runtime-sqlite` and `command-postgres.yml`) validates the three shipped starters (`shop`, `analytics`, `assistant`), default scaffolds, and Postgres command conformance on every PR.
- **Decision:** Land `#2799` as three sequential, self-contained green sub-PRs into `next`:
  1. `W9a` (`feat/drizzle-w9a-starters`, `Refs #2799`): Shipped starters Drizzle cutover + showcase E2E suites.
  2. `W9b` (`feat/drizzle-w9b-cli-default`, `Refs #2799`): CLI default scaffold switch to Drizzle + CLI legacy Prisma template/scanner removal + core E2E suite cutover.
  3. `W9c` (`feat/drizzle-w9c-prisma-purge`, `Closes #2799`): Core/plugin Prisma deletion (`packages/prisma-adapter-mysql`, `packages/database` AP-3/AP-17 closure, `auth-better-auth`, `plugin*`, `plugins/*`, `service`, `telemetry`, `command-postgres` conformance, `deno.json` & lockfile cleanup).

### D2. Local SQLite/Turso `DataPath` Alignment Across CLI, Aspire `db-cli-mode`, and `render-ts-apphost`
- **Context:** Drizzle SQLite scaffolds emit `DataPath: ".data/main/<project>.db"` in `appsettings.json`. Previously:
  - `readDrizzleCliContext` ignored `DataPath` when no env URL was set, failing `netscript db migrate` / `db seed` during `deno task setup`.
  - `generate-db-cli-mode-1.ts.template` hardcoded `file:./${target.databaseName}` in BOTH resource registration (`:131`) and the command handler (`:194`).
  - `render-ts-apphost.ts` duplicated an older `switch` block that still emitted key `sqlite` without `DataPath`.
- **Decision:** Unify all three onto `DataPath` (via `buildDatabaseBlock` in `render-ts-apphost.ts`, `resolveSqliteTargetUrl` in both places in `generate-db-cli-mode-1.ts.template`, and local fallback in `readDrizzleCliContext`), while preserving legacy `file:./${target.databaseName}` whenever `DataPath` is unset.

### D3. Domain Exception Preservation Across `database.withSpaces` Transactions & Engine-Specific Adapter Helpers
- **Context:** `database-drizzle-sqlite` and `database-drizzle-postgres` sanitize non-`DbError` exceptions thrown inside `space.execute` / `withSpaces` into `DbError('db.connection.unavailable')`. Additionally, rendering `'sqlite' === 'postgres'` or calling `d.execute(...)` in a single SQLite/Postgres template fails `deno check` with TS2367 / TS2339.
- **Decision:** Keep fail-closed driver error sanitization in `@netscript/database-drizzle-*` untouched; ship separate engine-selected templates `drizzle-db.sqlite.ts.template` and `drizzle-db.postgres.ts.template` (and `setup-steps.sqlite.ts.template` / `setup-steps.postgres.ts.template`) providing `inTx` (preserving domain rollback errors outside `withSpaces`), `inSnapshotTx`, and dialect-specific `containsText` with zero dead-branch TS2367/TS2339 errors.

### D4. End-to-End `netscript db generate` Repair in `W9a` (`B4`)
- **Context:** Plan-Gate Pass 1 discovered a pre-existing bug on `next`: `runDrizzleGenerate` (`control-plane-adapter.ts:868-879`) and generated `migrate.ts --generate` prefixed the `runKit` `name` parameter with `NNNN_` (digits), failing `database-drizzle/src/control-plane/request.ts`'s `/^[a-z][a-z0-9_]{0,62}$/` check with `invalid_request`, AND only staged `migration.sql` without Drizzle Kit's `*/snapshot.json` files (causing `kit_failed`) and never refreshed top-level `<spaceDir>/snapshot.json`.
- **Decision:** Fix `runDrizzleGenerate` (and generated `migrate.ts --generate`) in `W9a` to pass lowercase letter-leading `name`, stage all existing `migrations/*/{migration.sql,snapshot.json}` files, normalize Postgres bare `CREATE SCHEMA "<ns>";` to `CREATE SCHEMA IF NOT EXISTS "<ns>";` for compatibility with `createPostgresMigrationPort.commit()`, and refresh top-level `<spaceDir>/snapshot.json`; emit authentic Drizzle Kit `migrations/0001_init/{migration.sql,snapshot.json}` in starter scaffolds so `edit schema.ts -> db generate -> db migrate -> db check --live` works end-to-end.

### D5. Drizzle ORM v1 Proxy Driver Codecs Fix (`sqlite-proxy` & `mysql-proxy`)
- **Context:** Live `shop-database_test.ts` on SQLite immediately caught `TypeError: row.createdAt.toISOString is not a function`. In Drizzle ORM `1.0.0-rc.6`, `SQLiteTimestamp` (`mode: 'timestamp_ms' | 'timestamp'`), `SQLiteBoolean` (`mode: 'boolean'`), JSON, and blob row hydration live in driver `codecs`. Native Drizzle drivers pass default codecs (`nodeSQLiteCodecs`, `libsqlCodecs`, `postgresCodecs`, `mysql2Codecs`), whereas `drizzle-orm/sqlite-proxy` and `drizzle-orm/mysql-proxy` default `codecs` to `undefined`.
- **Decision:** Pass zero-driver-import `refineSqliteCodecs` / `refineGenericMySqlCodecs` (from `drizzle-orm/{sqlite,mysql}-core`) in `packages/database-drizzle-sqlite/src/adapters/guarded-connection.ts`, `packages/database-drizzle-turso/src/adapters/guarded-connection.ts`, and `packages/auth-better-auth/src/drizzle-dialect-bridges.ts`, preserving `--deny-ffi` and zero native-driver import boundaries. Added codec round-trip regression tests in `sqlite_live_test.ts` and `turso_live_test.ts`.

### D6. `services/_shared/plugin-service-context.ts` Dual Prisma/Drizzle Handle Support
- **Context:** `showcase.check` surfaced `TS2352` in generated `services/_shared/plugin-service-context.ts` casting `database/mod.ts` directly to a Prisma-only `DatabaseModule { db?: { getClient() } }` type.
- **Decision:** Widened `packages/cli/src/kernel/assets/plugins/service-context.ts.template` (`as unknown as DatabaseModule`) to support both legacy Prisma `db.getClient()` (`$disconnect()`) and Drizzle `db` handles (`close()`), keeping all existing `generate-plugin-service_test.ts` contracts green while unblocking W9a/W9b Drizzle plugin hosts.

### D7. Idempotent Aspire SDK Restore in Starter Setup Scripts
- **Context:** Previously, starter `deno task setup` ran Prisma `netscript db init`, which routed through `aspire run` and restored `aspire/.aspire/modules/aspire.mts` as a side effect. With fast direct Drizzle `db migrate` / `db seed`, running `deno task check` immediately after `deno task setup` failed on missing `aspire/.aspire/modules/aspire.mts`.
- **Decision:** Added idempotent `restoreAspireSdk()` (guarded by `aspire/apphost.mts` presence and missing `aspire/.aspire/modules/aspire.mts`, with retry on transient Aspire exit 6) to both `setup-steps.sqlite.ts.template` and `setup-steps.postgres.ts.template`. Offline unit tests (`setup_test.ts`, no AppHost) stay fast and offline while real user workspaces and starter E2E suites strictly type-check `aspire/apphost.mts` and all `aspire/.helpers/*.mts`.

### D8. PostgreSQL Composite PK `notNull` Parsing in `catalog-matcher.ts`
- **Context:** Drizzle Kit v1 omits column-level `NOT NULL` on PostgreSQL composite primary key columns (relying on `CONSTRAINT ... PRIMARY KEY (...)`, for which PostgreSQL enforces `attnotnull = true`, and SQLite `migration-store.ts` treats `pk !== 0` as `not_null: true`).
- **Decision:** Updated `parseExpectedCatalogFromDdl` in `packages/cli/src/kernel/adapters/database/drizzle/catalog-matcher.ts` to mark table-level `PRIMARY KEY (...)` columns `notNull: true`, guaranteeing exact `db check --live` parity on both dialects.

### D9. Permanent Live PostgreSQL 18 Starter Acceptance Suite & Starter Test Migration
- **Context:** Plan `B5` required live PostgreSQL 18 verification of all 3 starters, and existing unit tests under `packages/cli/tests/{starters,showcase,analytics,assistant}/` mocked legacy Prisma clients (`memoryDatabase()`, `createPrismaAccounts`, `setup_test.ts` `db init`/`db deploy`).
- **Decision:** Added permanent checked-in `packages/cli/tests/starters/drizzle-starters-postgres_live_test.ts` wired into `.github/workflows/command-postgres.yml` (`drizzle-postgres-18` job), and migrated `rendered-{shop,analytics,assistant}.ts`, `shop_sign_in_test.ts`, `sign_in_people_test.ts`, and `setup_test.ts` onto real migrated Drizzle SQLite databases and dual SQLite/Postgres setup assertions.
