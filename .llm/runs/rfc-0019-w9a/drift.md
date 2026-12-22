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
