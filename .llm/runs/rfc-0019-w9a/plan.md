# Plan — RFC 0019 W9a: Shipped Starters Drizzle Cutover (`Refs #2799`)

- **Branch:** `feat/drizzle-w9a-starters` (base: `origin/next` @ `079f1caba92234c9ffd8f4193798d178b3924636`)
- **PR Metadata:** `Refs #2799`, `Part of #2789` (partial sub-PR 1 of 3; `W9b` switches CLI default scaffold & deletes CLI Prisma templates; `W9c` purges Prisma from framework packages/plugins/lockfiles and carries `Closes #2799`). Milestone `37`. Labels: `type:refactor`, `area:database`, `area:cli`, `priority:p1`, `status:plan`.
- **Non-Goals for `W9a`:**
  - Do NOT change default non-starter `netscript init` driver (stays `'prisma'` until `W9b`).
  - Do NOT delete legacy CLI Prisma templates (`database/schema.prisma.template`, etc.) or `packages/prisma-adapter-mysql/` (`W9b` / `W9c`).
  - Do NOT modify `packages/database/` or `deno.lock`. *(Implementation amendment — see `drift.md` D5–D9: targeted Drizzle v1 proxy `codecs` fixes were added to `packages/database-drizzle-sqlite`, `packages/database-drizzle-turso`, and `packages/auth-better-auth` after live SQLite testing uncovered raw epoch/boolean hydration on `drizzle-orm/sqlite-proxy`.)*
  - Do NOT include wave codenames (`W9a`) or `RFC 0019 §` references in shipped source or JSDoc.

---

## 1. CLI, Control-Plane, & Aspire Plumbing Changes

### 1.1 Starter Driver Enforcement (`packages/cli/src/kernel/domain/scaffold/starters.ts`)
- Update `Starter.service` JSDoc (`domain model` instead of `Prisma model`).
- In `applyStarter(starter, options)`:
  - If `options.databaseDriver && options.databaseDriver !== 'drizzle'`, throw `ScaffoldValidationError`:
    `The starter "${starter.id}" uses Drizzle. Remove --database-driver ${options.databaseDriver}.`
  - Return `databaseDriver: 'drizzle'` alongside `dbEngine: options.dbEngine ?? databases[0]`.

### 1.2 Service `deno.json` Engine Isolation (`packages/cli/src/kernel/templates/service/generate-service-deno-json.ts` & `packages/cli/src/kernel/adapters/service/scaffolder.ts`)
- Add optional `readonly dbEngine?: DbEngine;` to `ServiceDenoJsonOptions` and pass `dbEngine: isDbEngine(options.dbEngine) ? options.dbEngine : undefined` from `ServiceScaffolder`.
- When `options.hasDatabase && options.databaseDriver === 'drizzle'`:
  - Emit `'drizzle-orm': \`npm:drizzle-orm@${SCAFFOLD_APP_CATALOG.DRIZZLE_ORM}\``
  - Emit `[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS]: resolvedImports[SCAFFOLD_PACKAGES.NETSCRIPT_DATABASE_CONTRACTS]`
  - Emit only the active engine adapter package (defaulting to `NETSCRIPT_DATABASE_DRIZZLE_POSTGRES` when `options.dbEngine` is omitted or `'postgres'`; `NETSCRIPT_DATABASE_DRIZZLE_SQLITE` for `'sqlite'`; matching mysql/mssql/turso) so SQLite services never declare an unused Postgres import.

### 1.3 Local SQLite/Turso `DataPath` Resolution in Drizzle CLI (`packages/cli/src/kernel/adapters/database/drizzle/control-plane-adapter.ts`)
- In `readDrizzleCliContext`:
  - Parse `DataPath?: string` and `DatabaseName?: string` on `NetScript.Databases[key]`.
  - When `connectionUrl === undefined`, `!options.requireReadOnly`, `!roleScoped`, and `(engine === 'sqlite' || (engine === 'turso' && mode !== 'External'))`:
    resolve `const localPath = entry.DataPath ?? entry.DatabaseName ?? \`${target}.sqlite\`; connectionUrl = resolve(projectRoot, localPath);` (matching Aspire's `resolveDataPath(appHostDir, sqlitePath, name)` byte-for-byte).
  - Compute `physicalTarget` from the resolved `connectionUrl`.

### 1.4 Repair `netscript db generate` End-to-End (`control-plane-adapter.ts`, `generate-drizzle-scripts.ts`, `generate-drizzle-non-pg-scripts.ts`)
Addresses Pass-1 blocking finding `B4` so starter users can edit `schema.ts` and run `netscript db generate` -> `netscript db migrate` -> `netscript db check` cleanly:
1. **Valid Kit `name` normalization (`control-plane-adapter.ts:868-879`, `generate-drizzle-scripts.ts:278`, `generate-drizzle-non-pg-scripts.ts:595`):**
   - `database-drizzle/src/control-plane/request.ts:7,46` enforces `/^[a-z][a-z0-9_]{0,62}$/` (must start with a lowercase letter; Drizzle Kit already adds its own timestamp prefix to the generated folder).
   - Normalize `options.name ?? 'generated'` to lowercase `[a-z0-9_]`, trim leading/trailing `_`, and prefix `m_` ONLY if the first character is not `[a-z]`, slicing to 63 chars. Never prefix with leading digits (`0002_`).
2. **Stage complete on-disk `migrations/` history (`control-plane-adapter.ts:865-867`):**
   - Before calling `runKit({ operation: 'generate', ... })`, scan `<spaceDir>/migrations/` recursively and stage ALL existing migration files (`*/migration.sql` AND Drizzle Kit's `*/snapshot.json` files!). Only fall back to synthesizing `migration.sql` from `migrations.generated.ts` for entries that have no folder under `<spaceDir>/migrations/`.
3. **PostgreSQL `CREATE SCHEMA IF NOT EXISTS` idempotency:**
   - Because `createPostgresMigrationPort.commit()` executes `CREATE SCHEMA IF NOT EXISTS "<ns>"` before running migration statements (`packages/database-drizzle-postgres/src/adapters/migration-store.ts:323`), normalize any bare `CREATE SCHEMA "<ns>";` emitted by Drizzle Kit into `CREATE SCHEMA IF NOT EXISTS "<ns>";` before computing `migrationDigest` and writing SQL files.
4. **Refresh fast-path `<spaceDir>/snapshot.json` after generation:**
   - Immediately after updating `<spaceDir>/migrations.generated.ts` in `runDrizzleGenerate` (and in `migrate.ts --generate`), rebuild `<spaceDir>/snapshot.json` from `parseExpectedCatalogFromDdl(updated.map((m) => m.sql).join('\n'), engine)` so offline `netscript db check` and `netscript db check --live` pass with 0 findings immediately after `db generate` + `db migrate`.

### 1.5 Aspire `db-cli-mode` & `render-ts-apphost` `DataPath` Alignment
- **`packages/cli/src/kernel/templates/aspire/helpers/generate-db-cli-mode.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-db-cli-mode-1.ts.template` (fixes `B1`):**
  - Include optional `dataPath?: string` on `DbCliTarget` when `entry.DataPath` is configured.
  - Add a single helper `resolveSqliteTargetUrl(appHostDir: string, target: DbCliTarget): string`:
    `return target.dataPath ? resolve(appHostDir, target.dataPath) : \`file:./${target.databaseName}\`;`
  - Call `resolveSqliteTargetUrl(appHostDir, target)` in **BOTH**:
    1. Resource registration (`withEnvironment` at lines ~130-136), AND
    2. The command handler (`let databaseUrl = resolveSqliteTargetUrl(appHostDir, target)` at line ~194, before `executeDbTool(...)`).
  - Update `generate-db-cli-mode_test.ts` to assert BOTH resource registration and command handler resolve `DataPath` when present and preserve `file:./${target.databaseName}` when absent.
- **`packages/cli/src/kernel/application/scaffold/render-ts-apphost.ts` (addresses `N7`):**
  - Replace the duplicated engine `switch` block (lines 103-160) with `buildDatabaseBlock(options.dbEngine, options.name, options.databaseDriver ?? 'prisma')` from `generate-appsettings.ts` so `aspire/apphost.mts` and `.helpers/*.mts` emitted during `netscript init` match `appsettings.json` (`key: 'main'`, `DataPath: '.data/main/<project>.db'`, `AutoMigrate: 'on-start'`, `AutoSeed: 'on-empty'`) immediately without needing a follow-up `generate aspire`.

### 1.6 Shared Starter App-Space Writer & Cleanup (`packages/cli/src/kernel/adapters/starters/`)
- Add `packages/cli/src/kernel/adapters/starters/shared/database-space.ts`:
  - `writeStarterAppSpace(project, engine, { schemaTs, initSql, kitSnapshotJson, dtoTs })`:
    - Computes `initDigest = await migrationDigest(initSql)`.
    - Derives top-level fast-path `spaces/app/snapshot.json` from `parseExpectedCatalogFromDdl(initSql, engine)` (`{ version: 1, dialect: engine === 'postgres' ? 'postgresql' : engine, space: 'app', tables }`).
    - Writes:
      - `database/${engine}/spaces/app/schema.ts`
      - `database/${engine}/spaces/app/dto.ts`
      - `database/${engine}/spaces/app/migrations.generated.ts`
      - `database/${engine}/spaces/app/snapshot.json`
      - `database/${engine}/spaces/app/migrations/0001_init/migration.sql` (exact `initSql`)
      - `database/${engine}/spaces/app/migrations/0001_init/snapshot.json` (authentic Drizzle Kit v1 snapshot generated directly from `schema.ts` so incremental `netscript db generate` works from day one and returns `no_changes` on unmodified `schema.ts`!).
- Update `starter-project.ts`:
  - Remove `authProvider` from `starterVariables`.
  - Remove unused `searchMode` and `snapshotIsolation` variables from `scaffold-shop.ts`, `scaffold-analytics.ts`, and `scaffold-assistant.ts` (`N10`).
- Update `shared/workspace.ts` (`examplePages`) and `shop/shop-files.ts` (`replacedFiles`):
  - Replace `adapters/prisma-${model.toLowerCase()}-repository.ts` / `services/shop/src/adapters/prisma-order-repository.ts` with `adapters/drizzle-${model.toLowerCase()}-repository.ts` / `services/shop/src/adapters/drizzle-order-repository.ts`.

---

## 2. Shared Starter Templates (`packages/cli/src/kernel/assets/starters/shared/`)

### 2.1 `service/adapters/sign-in.ts.template`
- Replace `import type { PrismaClient } from '@database'` with `import { eq } from 'drizzle-orm'` and `import { type AppDb, appSchema } from '@database'`.
- Change `SignInOptions.database` type from `PrismaClient` to `AppDb`.
- Call `createNetscriptBetterAuth({ space: database.spaces.app, secret: await key('sessions'), baseURL: ADDRESS, telemetry: { enabled: false }, betterAuthOptions: { advanced: { useSecureCookies: false, cookies: { session_token: { name: COOKIE } } }, session: { expiresIn: SESSION_DAYS * 24 * 60 * 60, disableSessionRefresh: true }, rateLimit: { enabled: false } }, plugins: [...] })`.
  - Removing `modelName: 'authSession'` is required because `mergeAuthSchemas` aliases `authSessions -> session`.
- Replace `signOut(session)` with:
  ```ts
  await database.spaces.app.execute((d) =>
    d.delete(appSchema.authSessions).where(eq(appSchema.authSessions.id, session))
  );
  ```

### 2.2 Engine-Specific `setup-steps.ts` Templates (fixes `B2` & `N8`)
Avoid any `'sqlite' === 'postgres'` literal comparison in emitted TypeScript (which fails `deno check` with TS2367). Render the engine-appropriate template (`starterSetupStepsSqlite` / `starterSetupStepsPostgres`, or inject a clean engine-specific `prepareDatabase` body via `starter-project.ts` with zero literal engine comparisons):
- **SQLite `prepareDatabase()`:**
  ```ts
  export async function prepareDatabase(): Promise<void> {
    await netscript('db', 'migrate');
    await netscript('db', 'seed');
  }
  ```
- **PostgreSQL `prepareDatabase()`:**
  ```ts
  export async function prepareDatabase(): Promise<void> {
    const hasUrl = Boolean(
      Deno.env.get('ConnectionStrings__main') ||
        Deno.env.get('MAIN_URI') ||
        Deno.env.get('DATABASE_URL'),
    );
    if (hasUrl) {
      await netscript('db', 'migrate');
      await netscript('db', 'seed');
      return;
    }
    await netscript('db', 'check');
    console.log(
      '\nPostgreSQL starts with deno task aspire:start, which runs migrations automatically and ' +
        'seeds sample data in local development (when CI=true, run deno task netscript db seed ' +
        'after Aspire starts).',
    );
  }
  ```

### 2.3 Engine-Specific Shared DB Helper (`drizzle-db.sqlite.ts.template` & `drizzle-db.postgres.ts.template`) (fixes `B2`)
Emit `services/<starter>/src/adapters/drizzle-db.ts` from two separate dialect-specific templates selected by `options.dbEngine` (zero TS2367 literal comparisons and zero TS2339 `d.execute` on `SqliteRemoteDatabase`):
- **Common exports in both templates:**
  - `export type AppSpaceDb = Parameters<Parameters<AppDb['spaces']['app']['execute']>[0]>[0];`
  - `export function isDbError(error: unknown, code: DbErrorCode): boolean` (`error instanceof DbError && error.code === code`)
  - `export function escapeLike(value: string): string` (escapes `\`, `%`, `_`)
  - `export function toIsoTimestamp(value: Date | number | string): string` (safely converts `Date`, epoch-ms `number`, numeric string, or ISO string returned from `min()`/`max()` aggregates)
  - `export async function inTx<T>(database: AppDb, work: (d: AppSpaceDb) => Promise<T>): Promise<T>` (runs `database.withSpaces([appSpace], async ({ app }) => ...)` while capturing any non-`DbError` domain error thrown by `work`, allowing the transaction to roll back, and rethrowing the original domain error outside the catch boundary).
- **SQLite template (`starters/shared/service/adapters/drizzle-db.sqlite.ts.template`):**
  - `containsText(column: SQLWrapper, term: string): SQL` -> `sql\`\${column} LIKE \${\`%\${escapeLike(term)}%\`} ESCAPE '\\'\``
  - `startsWithText(column: SQLWrapper, prefix: string): SQL` -> `sql\`\${column} LIKE \${\`\${escapeLike(prefix)}%\`} ESCAPE '\\'\``
  - `inSnapshotTx(database: AppDb, work: (d: AppSpaceDb) => Promise<T>): Promise<T>` -> delegates directly to `inTx(database, work)` (SQLite `BEGIN IMMEDIATE` already provides a single snapshot; zero `d.execute` calls).
- **PostgreSQL template (`starters/shared/service/adapters/drizzle-db.postgres.ts.template`):**
  - `containsText(column: SQLWrapper, term: string): SQL` -> `sql\`\${column} ILIKE \${\`%\${escapeLike(term)}%\`} ESCAPE '\\'\``
  - `startsWithText(column: SQLWrapper, prefix: string): SQL` -> `sql\`\${column} LIKE \${\`\${escapeLike(prefix)}%\`} ESCAPE '\\'\`` (preserves case-sensitive slug prefix matching!)
  - `inSnapshotTx(database: AppDb, work: (d: AppSpaceDb) => Promise<T>): Promise<T>` -> runs `inTx(database, async (d) => { await d.execute(sql.raw('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')); return await work(d); })`.

---

## 3. Exact Schema Parity, Adapter Rules, and E2E Concurrency Suites per Starter

### Cross-Cutting Schema & Query Rules (all 3 starters, addressing `N2`–`N6`)
1. **Timestamp defaults & updates (`N2`):**
   - Every `createdAt` column has `.$defaultFn(() => new Date())` on SQLite (including all 4 Auth tables!) and `.defaultNow()` on PostgreSQL.
   - Every `updatedAt` column has `.$defaultFn(() => new Date()).$onUpdate(() => new Date())` on SQLite and `.defaultNow().$onUpdate(() => new Date())` on PostgreSQL, AND every `.update().set(...)` on tables with `updatedAt` explicitly sets `updatedAt: now` (or `new Date()`), including Shop's `reserve`, `pay`, `place`, `release`, `close`, `unfinished`, `changeStatus`, and `refund`.
2. **Constraint errors caught OUTSIDE `inTx` (`N4`):**
   - Never catch a SQL constraint error (`db.constraint.unique`, `db.constraint.foreign_key`) inside an active PostgreSQL transaction and issue another query on the same transaction (PostgreSQL aborts the transaction on any SQL error). Always catch `DbError` OUTSIDE `inTx(...)` (or use `onConflictDoNothing` when idempotency without rollback is desired).
3. **Portable SQLite/PostgreSQL queries (`N5`):**
   - Never use `GREATEST` (does not exist in SQLite); use conditional updates (`WHERE stock >= -stockChange` else set `stock = 0`) or `CASE WHEN ... END`.
   - Never interpolate raw `Date` values into `sql\`...\`` templates; ALWAYS use typed Drizzle comparison operators (`eq`, `lt`, `lte`, `gt`, `gte`) against typed timestamp columns so Drizzle applies `mapToDriverValue` consistently on both SQLite (`epoch ms`) and PostgreSQL (`timestamptz`).
   - Guard all `.insert(table).values(rows)` against empty arrays (`if (rows.length > 0)`), coerce all `sum()`/`count()` results with `Number(val ?? 0)`, and use `toIsoTimestamp(...)` for `min()`/`max()` timestamp aggregates.
4. **DDL & parser hygiene (`N6`):**
   - Write explicit `NOT NULL` on every composite primary key column in SQL DDL.
   - Keep zero apostrophes (`'`) inside comments inside Drizzle `schema.ts` table definitions.
   - Generate each starter's `0001_init` SQL + Drizzle Kit `snapshot.json` directly from the authoritative `schema.ts` (checked in under `packages/cli/src/kernel/adapters/starters/<starter>/database-schema.ts`), with PG `CREATE SCHEMA "app";` normalized to `CREATE SCHEMA IF NOT EXISTS "app";`.

All three starters share the 4 Better Auth tables inside the `app` space (matching `plugins/auth/database/{sqlite,postgres}/schema.ts` plus `$defaultFn(() => new Date())` / `$onUpdate(() => new Date())` on SQLite timestamps):
- `authUsers` (`app__auth_users` / `app.auth_users`): `id` PK, `name`, `email` UNIQUE, `emailVerified` default false, `image`, `createdAt`, `updatedAt`.
- `authSessions` (`app__auth_sessions` / `app.auth_sessions`): `id` PK, `expiresAt`, `token` UNIQUE, `createdAt`, `updatedAt`, `ipAddress`, `userAgent`, `userId` FK -> `authUsers.id` ON DELETE CASCADE; index `(userId)`.
- `authAccounts` (`app__auth_accounts` / `app.auth_accounts`): `id` PK, `accountId`, `providerId`, `userId` FK -> `authUsers.id` ON DELETE CASCADE, `accessToken`, `refreshToken`, `idToken`, `accessTokenExpiresAt`, `refreshTokenExpiresAt`, `scope`, `password`, `createdAt`, `updatedAt`; unique `(providerId, accountId)`, index `(userId)`.
- `authVerifications` (`app__auth_verifications` / `app.auth_verifications`): `id` PK, `identifier`, `value`, `expiresAt`, `createdAt`, `updatedAt`; index `(identifier)`.

### 3.1 Shop Starter (`shop` / alias `showcase`)
- **Tables (10 domain + 4 auth = 14 tables):**
  1. `sellers`: `id` serial/autoinc PK, `slug` UNIQUE, `name`, `currency`.
  2. `sellerMembers`: composite PK `(sellerId, userId)`, `sellerId` FK -> `sellers.id` CASCADE, `userId` FK -> `authUsers.id` CASCADE; index `(userId)`.
  3. `products`: `id` serial/autoinc PK, `sellerId` FK -> `sellers.id`, `slug` UNIQUE, `name`, `description`, `category`, `image`, `version` int default 1; index `(sellerId)`.
  4. `productVariants`: `id` serial/autoinc PK, `productId` FK -> `products.id` CASCADE, `sku` UNIQUE, `name`, `price`, `stock`, `position` default 0, `image`, `forSale` bool default true; index `(productId)`.
  5. `customers`: `id` serial/autoinc PK, `email` UNIQUE, `name`, `company`, `address`, `country`.
  6. `checkouts`: `id` serial/autoinc PK, `token` UNIQUE, `status` default `'open'`, `problem`, `email`, `name`, `address`, `country`, `currency`, `amount`, `method`, `payment`, `createdAt`, `updatedAt`; indexes `(status, updatedAt)`, `(createdAt)`.
  7. `checkoutLines`: composite PK `(checkoutId, variantId)`, `checkoutId` FK -> `checkouts.id` CASCADE, `variantId` FK -> `productVariants.id`, `quantity`, `unitPrice`.
  8. `orderGroups`: `id` serial/autoinc PK, `token` UNIQUE, `customerId` FK -> `customers.id`, `payment`, `currency`, `amount`, `shippingName`, `shippingAddress`, `shippingCountry`, `createdAt`; index `(customerId)`.
  9. `orders`: `id` serial/autoinc PK, `groupId` FK -> `orderGroups.id` CASCADE, `sellerId` FK -> `sellers.id`, `reference` UNIQUE, `status` default `'pending'`, `amount`, `currency`, `createdAt`, `updatedAt`; unique `(groupId, sellerId)`, indexes `(sellerId, createdAt)`, `(sellerId, status)`.
  10. `orderLines`: `id` serial/autoinc PK, `orderId` FK -> `orders.id` CASCADE, `variantId` FK -> `productVariants.id`, `sku`, `productName`, `variantName`, `quantity`, `unitPrice`; unique `(orderId, variantId)`.
- **DTO (`spaces/app/dto.ts`):** Browser-safe Zod schemas (`OrderSchema`, `OrderCreateInput`, `OrderUpdateInput`, zero `drizzle-orm` imports).
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedShop`. Connects lazily via `defineDatabase` (no eager `@database` import), honors `mode: 'on-empty'` CI/production/non-empty guards, uses idempotent `onConflictDoNothing` + lookup for seller, staff, 14 customers, 8 products + variants, and chunked (`250`) transactional bulk inserts for 482 orders + checkouts/lines. Prints final JSON line on `import.meta.main`.
- **Adapters (`prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-accounts.ts`, `drizzle-shop-store.ts`, `drizzle-product-store.ts`, `drizzle-report-store.ts`, `drizzle-checkout-store.ts`, `drizzle-storefront.ts`.
  - `place` customer handling (`N3`): `insert(customers).values({ email, name, address, country }).onConflictDoNothing({ target: customers.email })` followed by `select().from(customers).where(eq(customers.email, email))` so existing customers are never overwritten.
  - `products.update`: catch `db.constraint.unique` OUTSIDE `inTx`; conditional stock delta (`WHERE id = ? AND stock >= -stockChange` else `set({ stock: 0 })`, zero `GREATEST`).
  - `reserve`: `SoldOut` rolls back partial line decrements cleanly via `inTx`.
  - `refund`, `changeStatus`, `reserve`, `pay`, `place`, `release`, `close`, `unfinished`: all explicitly set `updatedAt: new Date()`.
- **`service/main.ts.template` & `README.md.template`:** Pass `db` directly; update README table and migration instructions to `drizzle-*.ts`, `database/{{dbEngine}}/spaces/app/schema.ts`, and `deno task netscript db generate` followed by `deno task netscript db migrate`.

### 3.2 Analytics Starter (`analytics`)
- **Tables (12 domain + 4 auth = 16 tables):**
  1. `workspaces`: `id` serial/autoinc PK, `slug` UNIQUE, `name`, `createdAt`, `updatedAt`.
  2. `workspaceMembers`: composite PK `(workspaceId, userId)`, `workspaceId` FK -> `workspaces.id` CASCADE, `userId` FK -> `authUsers.id` RESTRICT, `role` default `'member'`, `createdAt`; index `(userId)`.
  3. `workspaceInvitations`: `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `email`, `role` default `'member'`, `invitedById` FK -> `authUsers.id` CASCADE, `expiresAt`, `createdAt`; unique `(workspaceId, email)`, index `(email)`.
  4. `sites`: `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `name`, `domain`, `publicKey` UNIQUE, `createdAt`, `totalsAt`; unique `(workspaceId, domain)`.
  5. `dailySalts`: `day` text PK, `salt`, `createdAt`.
  6. `analyticsEvents`: composite PK `(siteId, eventId)`, `siteId` FK -> `sites.id` CASCADE, `eventId`, `occurredAt`, `day`, `visitorHash`, `kind`, `path`, `name`, `source`, `country`, `device`, `browser`, `propertiesText`; indexes `(siteId, day, occurredAt)`, `(siteId, occurredAt)`, `(siteId, kind, occurredAt)`, `(siteId, kind, name, occurredAt)`.
  7. `changedDays`: composite PK `(siteId, day)`, `siteId` int (intentionally NO FK to `sites`), `day`, `changedAt`.
  8. `dailyTotals`: composite PK `(siteId, day)`, `siteId` FK -> `sites.id` CASCADE, `day`, `visitors`, `visits`, `pageViews`, `bounces`, `visitDurationSeconds`.
  9. `hourlyTotals`: composite PK `(siteId, day, hour)`, `siteId` FK -> `sites.id` CASCADE, `day`, `hour`, `visitors`, `visits`, `pageViews`.
  10. `dailyBreakdowns`: composite PK `(siteId, day, dimension, value)`, `siteId` FK -> `sites.id` CASCADE, `day`, `dimension`, `value`, `count`, `visitors`; index `(siteId, dimension, day)`.
  11. `funnels`: `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `siteId` FK -> `sites.id` CASCADE, `name`, `createdAt`, `updatedAt`; index `(workspaceId, siteId)`.
  12. `funnelSteps`: composite PK `(funnelId, position)`, `funnelId` FK -> `funnels.id` CASCADE, `position`, `kind`, `match`, `label`.
- **DTO (`spaces/app/dto.ts`):** Browser-safe Zod schemas (`SiteSchema`, `SiteCreateInput`, `SiteUpdateInput`, zero `drizzle-orm` imports).
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedAnalytics`. Lazy `defineDatabase`, idempotent upserts, chunked (`250`) event/total inserts, JSON final line on `import.meta.main`.
- **Adapters (`prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-accounts.ts`, `drizzle-workspaces.ts`, `drizzle-sites.ts`, `drizzle-events.ts`, `drizzle-totals.ts`, `drizzle-reports.ts`.
  - `events.store` (`N4`): fast pre-check, then inside `inTx`: upsert `changedDays` -> check duplicate `analyticsEvents` (if already present, abort/roll back via sentinel error so NO spurious `changedDays` mark is committed!) -> insert `analyticsEvents`. Catch sentinel (`return false`) and `db.constraint.foreign_key` / `db.constraint.unique` (`return false`, with `changedDays` rolled back cleanly!) **OUTSIDE** `inTx`!
    *(Note: upserting `changedDays` first in `inTx` preserves the exact serialization lock order with `totals.rebuild`, while aborting via rollback sentinel on duplicate or FK violation guarantees zero orphan `changedDays` marks on BOTH SQLite and PostgreSQL!)*
  - `reports.periodTotals`: uses `inSnapshotTx` (PostgreSQL `REPEATABLE READ`; SQLite `BEGIN IMMEDIATE`).
  - `sites.create` / `sites.update`: catch `db.constraint.unique` OUTSIDE `inTx`.
- **`service/main.ts.template` & `README.md.template`:** Pass `db` directly; update README table and migration instructions to `drizzle-*.ts`, `database/{{dbEngine}}/spaces/app/schema.ts`, and `deno task netscript db generate` -> `deno task netscript db migrate`.

### 3.3 Assistant Starter (`assistant`)
- **Tables (6 domain + 4 auth = 10 tables):**
  1. `threads`: `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `title`, `busyTurnId`, `createdAt`, `updatedAt`; index `(userId, updatedAt, id)`.
  2. `turns`: `id` text PK, `threadId` FK -> `threads.id` CASCADE, `userId` FK -> `authUsers.id` CASCADE, `kind` default `'user'`, `status`, `model`, `userMessage`, `partsText` default `'[]'`, `errorReason`, `attempt` int default 0, `finishedAttempt`, `stopRequested` bool default false, `claimedAt`, `claimExpiresAt`, `tokensIn` default 0, `tokensOut` default 0, `durationMs` default 0, `day`, `taskId`, `scheduledFor`, `createdAt`, `finishedAt`; unique `(taskId, scheduledFor)`, indexes `(threadId, createdAt)`, `(userId, day)`, `(status, claimExpiresAt)`.
  3. `actions`: `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `threadId` FK -> `threads.id` CASCADE, `turnId` FK -> `turns.id` CASCADE, `toolCallId`, `toolName`, `title`, `inputText`, `status` default `'pending'`, `resultText`, `targetId`, `expiresAt`, `decidedAt`, `createdAt`; unique `(turnId, toolCallId)`, indexes `(userId, status, expiresAt)`, `(threadId, createdAt)`, `(threadId, decidedAt)`, `(turnId)`.
  4. `tokenUses`: `turnId` text PK (intentionally NO FK to `turns`), `userId`, `day`, `model`, `tokensIn`, `tokensOut`; index `(userId, day)`.
  5. `notes`: `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `title`, `body`, `version` int default 1, `createdAt`, `updatedAt`; index `(userId, updatedAt, id)`.
  6. `tasks`: `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `threadId` FK -> `threads.id` RESTRICT, `title`, `message`, `model`, `scheduleKind`, `timeOfDay`, `dayOfWeek`, `runDate`, `timezone`, `paused` bool default false, `nextRunAt`, `lastRunAt`, `createdAt`, `updatedAt`; indexes `(userId, createdAt)`, `(paused, nextRunAt)`, `(threadId)`.
- **DTO (`spaces/app/dto.ts`):** Browser-safe Zod schemas (`ThreadSchema`, `ThreadCreateInput`, `ThreadUpdateInput`, zero `drizzle-orm` imports).
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedAssistant`. Lazy `defineDatabase`, idempotent seed, chunked (`250`) inserts, JSON final line on `import.meta.main`.
- **Adapters (`prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-mappers.ts`, `drizzle-accounts.ts`, `drizzle-threads.ts`, `drizzle-turns.ts`, `drizzle-actions.ts`, `drizzle-notes.ts`, `drizzle-tasks.ts`, `drizzle-usage.ts`.
  - All `DbError` constraint catches (`db.constraint.foreign_key` in `threads.remove`, `db.constraint.unique` in `actions.propose` & `tasks.claimDueTask`) execute OUTSIDE `inTx` (`N4`).
  - `actions.decide` (`RollbackDecision`) and `tasks.claimDueTask` (`SkipDueRun`) preserve domain rollback sentinels via `inTx`.
- **`service/main.ts.template` & `README.md.template`:** Pass `db` directly; update README table and migration instructions to `drizzle-*.ts`, `database/{{dbEngine}}/spaces/app/schema.ts`, and `deno task netscript db generate` -> `deno task netscript db migrate`.

### 3.4 Showcase E2E Concurrency & Database Probe Files (`packages/cli/e2e/src/application/gates/scaffold/showcase/`) (addresses `N1` & `B5`)
- **`probe-database.ts` (`N1`):**
  - Discover the SQLite `.db` file under `${projectRoot}/.data/main` (falling back to `${projectRoot}/database/sqlite`).
  - Pass `env: { ConnectionStrings__main: \`file:${copy}\`, MAIN_URI: \`file:${copy}\`, DATABASE_URL: \`file:${copy}\` }` to `deno test` so `fromAspire('main')` resolves the copied DB cleanly.
- **`analytics-database_test.ts.template`:**
  - Migrate to `{ appSchema, appSpace, db }` from `@database` and `createDrizzle*` from `./adapters/drizzle-*.ts`.
  - Keep 100% of existing concurrency tests, round counts, and assertions intact and compatible with BOTH SQLite and PostgreSQL 18 (using `close()` cleanup or `sanitizeOps: false, sanitizeResources: false`).
- **`assistant-database_test.ts.template`:**
  - Migrate to `{ appSchema, appSpace, db }` from `@database` and `createDrizzle*` from `./adapters/drizzle-*.ts`.
  - Keep 100% of existing concurrency tests (including Forced Order 1 using `db.withSpaces([appSpace], ...)` updating `threads` + `turns` before `markLocked()` so BOTH SQLite FIFO locking and PostgreSQL row-level locking serialize `actionStore.propose`!), all 20-round loops, and all seeded-data assertions intact and compatible with BOTH SQLite and PostgreSQL 18.
- **Add `shop-database_test.ts.template` (`B5`):**
  - Exercise Shop's Drizzle stores directly against a real migrated & seeded database (runs on BOTH SQLite and PostgreSQL 18): `reserve` (including multi-line partial stock `SoldOut` rollback!), `pay`, `place` (customer idempotency without mutating existing customer fields + order reference creation), `refund` (negative amount + `paid` stock restoration), `release` (stock restoration), `unfinished` (`updatedAt` touch), `products.update` (optimistic version lock + stock delta floor at 0 + duplicate SKU -> `null`), `reports.openOrders` (`sum`/`min` timestamp conversion), and `storefront.catalogue` (`price-asc`/`price-desc` + search).

---

## 4. Assets Manifest, Barrel, and Tests

1. Update `packages/cli/src/kernel/assets/manifest.ts`:
   - Remove `shopSchema`, `analyticsSchema`, `assistantSchema` (`.prisma.template` files) and delete those 3 files.
   - Rename all `prisma-*.ts.template` starter asset files -> `drizzle-*.ts.template` and update their paths in `manifest.ts`.
   - Add `starterDrizzleDbSqlite` (`starters/shared/service/adapters/drizzle-db.sqlite.ts.template`), `starterDrizzleDbPostgres` (`starters/shared/service/adapters/drizzle-db.postgres.ts.template`), `starterSetupStepsSqlite` (`starters/shared/setup-steps.sqlite.ts.template`), `starterSetupStepsPostgres` (`starters/shared/setup-steps.postgres.ts.template`).
   - Place typed `{ schemaTs, initSql, kitSnapshotJson, dtoTs }` builders in `packages/cli/src/kernel/adapters/starters/{shop,analytics,assistant}/database-schema.ts`.
2. Regenerate `packages/cli/src/kernel/assets/embedded.generated.ts` via `deno task generate:assets-barrel`.
3. Update `packages/cli/src/public/features/init/starter_test.ts`:
   - Verify `applyStarter` enforces `databaseDriver: 'drizzle'` and rejects `--database-driver prisma`.
   - Verify all 6 starter × engine combinations emit zero `prisma-*.ts` or `schema.prisma` files, emit `sign-in.ts` with `space: database.spaces.app`, emit engine-specific `drizzle-db.ts` (`ILIKE` + `REPEATABLE READ` on Postgres vs `LIKE` without `d.execute` on SQLite), and pass `netscript db check` (exit 0, 0 findings).
   - **Schema Parity Test (`B3`):** Across all 6 combinations, inspect Drizzle `getTableConfig` on every exported table in `spaces/app/schema.ts` and assert exact parity of tables, columns, types, `notNull`, defaults, single/composite primary keys, unique constraints/indexes, non-unique indexes, and foreign keys + `onDelete` actions against the real migrated SQLite database (and against PostgreSQL 18 in the live PG test!) PLUS verify `runKit({ operation: 'generate', ... })` returns `{ status: 'no_changes' }` on unmodified `schema.ts`.
   - **Incremental Migration Workflow Test (`B4`):** Edit a generated starter's `spaces/app/schema.ts` to add a column, run real `netscript db generate --name add_note`, run real `netscript db migrate`, and verify `netscript db check` + `netscript db check --live` both exit 0 with 0 findings and the new column exists in the database.
   - Update `packages/cli/tests/drizzle-w6-cli_test.ts` to verify `readDrizzleCliContext` local `DataPath` resolution and `requireReadOnly` refusal.

---

## 5. Verification Gates (All Mandatory Before Final PR `IMPL-EVAL`)

1. `deno task generate:assets-barrel && deno task check:assets-barrel`
2. `deno fmt --config .llm/tools/quality/cli-quality.deno.json <modified cli files...>` & `deno task quality:cli`
3. Targeted CLI & Aspire tests (`N9`):
   - `deno test -A --unstable-kv packages/cli/src/public/features/init/starter_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/public/features/init/init-command_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/service/generators_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/aspire/helpers/tests/generate-db-cli-mode_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/aspire/helpers/tests/generators-tools-db-index_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/aspire/helpers/tests/generated-helpers-compile_test.ts`
   - `deno test -A --unstable-kv packages/cli/tests/drizzle-w6-cli_test.ts`
   - `deno test -A --unstable-kv packages/cli/tests/drizzle-w7-cli_test.ts`
4. Full live E2E starter suites on SQLite (real Aspire + migrations + seeds + Fresh build + `probe-database.ts` concurrency suites + HTTP/UI walkthrough + cleanup):
   - `deno task e2e:cli run scaffold.showcase --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.analytics --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.assistant --cleanup --format pretty`
5. **Mandatory live PostgreSQL 18 verification (`B3`, `B4`, `B5`):** Against a real Docker PostgreSQL 18 container, scaffold all 3 starters with `--db postgres` and verify for EVERY starter (`shop`, `analytics`, `assistant`):
   - `deno task check` (full generated workspace typecheck with PostgreSQL Drizzle types)
   - `netscript db migrate`, `netscript db seed`, `netscript db check --live`
   - `getTableConfig` vs live `pg_catalog` full schema/constraint/index/FK parity
   - Incremental `edit schema.ts -> netscript db generate --name add_note -> netscript db migrate -> netscript db check --live`
   - Live execution of `shop-database_test.ts`, `analytics-database_test.ts`, and `assistant-database_test.ts` directly against the migrated & seeded PostgreSQL 18 databases (proving `REPEATABLE READ`, FK/unique races, `ILIKE ... ESCAPE`, `sum()` coercion, `SoldOut`/`RollbackDecision`/`SkipDueRun` rollbacks, and Better Auth sign-in/OTP/session round-trip on PG 18!)
6. Repo hygiene & workspace gates (`N9`):
   - `deno task docs:tagline:check`
   - `deno task check:aspire-version-parity`
   - `deno task check:publish-assets`
   - `deno task check:mcp-export-corpus`
   - `deno task check:agent-docs-prose`
   - `deno task arch:check`
   - `deno task check`
   - `deno task lint`
   - `deno task test`
   - `deno task check:review-threads`
