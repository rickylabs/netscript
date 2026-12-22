# Drift Log — RFC 0019 W9a (`Refs #2799`)

## Recorded Architecture & Scope Decisions

### D1. Three-PR Topological Decomposition for W9 (`#2799`)
- **Context:** Hosted CI (`e2e-cli.yml` `scaffold-runtime` / `scaffold-runtime-sqlite` and `command-postgres.yml`) validates the three shipped starters (`shop`, `analytics`, `assistant`), default scaffolds, and Postgres command conformance on every PR.
- **Decision:** Land `#2799` as three sequential, self-contained green sub-PRs into `next`:
  1. `W9a` (`feat/drizzle-w9a-starters`, `Refs #2799`): Shipped starters Drizzle cutover + showcase E2E suites.
  2. `W9b` (`feat/drizzle-w9b-cli-default`, `Refs #2799`): CLI default scaffold switch to Drizzle + CLI legacy Prisma template/scanner removal + core E2E suite cutover.
  3. `W9c` (`feat/drizzle-w9c-prisma-purge`, `Closes #2799`): Core/plugin Prisma deletion (`packages/prisma-adapter-mysql`, `packages/database` AP-3/AP-17 closure, `auth-better-auth`, `plugin*`, `plugins/*`, `service`, `telemetry`, `command-postgres` conformance, `deno.json` & lockfile cleanup).
- **Rationale:** Every sub-PR stays small enough for rigorous audit, leaves `next` 100% green at every step, and proves the 3 real-world starter apps live on Drizzle before deleting any Prisma code.

### D2. Local SQLite/Turso `DataPath` Fallback in `readDrizzleCliContext` & `db-cli-mode`
- **Context:** Drizzle SQLite scaffolds emit `DataPath: ".data/main/<project>.db"` in `appsettings.json`. Running `netscript db migrate` / `netscript db seed` during `deno task setup` (before Aspire boots) previously had no env URL fallback and failed with `db.connection.unavailable`; meanwhile Aspire's `db-cli-mode` hardcoded `file:./${target.databaseName}`.
- **Decision:** Resolve local `DataPath` from `appsettings.json` in both `readDrizzleCliContext` (when no env URL is supplied and not `requireReadOnly`/`roleScoped`) and `generate-db-cli-mode` (preserving legacy `file:./${target.databaseName}` when `DataPath` is unset).
- **Impact:** Zero breaking changes for Prisma SQLite; Drizzle SQLite `setup` and Aspire runtime share the exact same `.data/main/<project>.db` file.

### D3. Domain Exception Preservation Across `database.withSpaces` Transactions
- **Context:** `database-drizzle-sqlite` and `database-drizzle-postgres` map unknown errors thrown inside `space.execute` / `withSpaces` to `DbError('db.connection.unavailable')` to prevent leaking raw SQL driver internals. Starter domain workflows (`SoldOut`, `AnalyticsForbiddenError`, `AnalyticsValidationError`, `RollbackDecision`, `SkipDueRun`) intentionally abort transactions with domain errors.
- **Decision:** Keep the fail-closed driver error sanitization in `@netscript/database-drizzle-*` untouched; add a focused `inTx` helper in `starters/shared/service/adapters/drizzle-db.ts.template` that captures non-`DbError` application errors inside the transaction callback, lets the transaction roll back, and rethrows the original domain error outside the boundary.
