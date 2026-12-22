# Plan — RFC 0019 W9a: Shipped Starters Drizzle Cutover (`Refs #2799`)

- **Branch:** `feat/drizzle-w9a-starters` (base: `origin/next` @ `079f1caba92234c9ffd8f4193798d178b3924636`)
- **PR Metadata:** `Refs #2799`, `Part of #2789` (partial sub-PR 1 of 3; `W9b` switches CLI default scaffold & deletes CLI Prisma templates; `W9c` purges Prisma from framework packages/plugins/lockfiles and carries `Closes #2799`). Milestone `37`. Labels: `type:refactor`, `area:database`, `area:cli`, `priority:p1`, `status:plan`.
- **Non-Goals for `W9a`:**
  - Do NOT change default non-starter `netscript init` driver (stays `'prisma'` until `W9b`).
  - Do NOT delete legacy CLI Prisma templates (`database/schema.prisma.template`, etc.) or `packages/prisma-adapter-mysql/` (`W9b` / `W9c`).
  - Do NOT modify `packages/auth-better-auth/`, `packages/database/`, `packages/database-drizzle-*`, or `deno.lock`.
  - Do NOT include wave codenames (`W9a`) or `RFC 0019 §` references in shipped source or JSDoc.

---

## 1. CLI & Runtime Plumbing Changes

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
  - Emit only the active engine adapter package (defaulting to `NETSCRIPT_DATABASE_DRIZZLE_POSTGRES` when `options.dbEngine` is omitted or `'postgres'`; `NETSCRIPT_DATABASE_DRIZZLE_SQLITE` for `'sqlite'`; etc.) so SQLite services never declare an unused Postgres import.

### 1.3 Local SQLite/Turso `DataPath` Resolution in Drizzle CLI (`packages/cli/src/kernel/adapters/database/drizzle/control-plane-adapter.ts`)
- In `readDrizzleCliContext`:
  - Parse `DataPath?: string` and `DatabaseName?: string` on `NetScript.Databases[key]`.
  - When `connectionUrl === undefined`, `!options.requireReadOnly`, `!roleScoped`, and `(engine === 'sqlite' || (engine === 'turso' && mode !== 'External'))`:
    resolve `const localPath = entry.DataPath ?? entry.DatabaseName ?? \`${target}.sqlite\`; connectionUrl = resolve(projectRoot, localPath);` (matching Aspire's `resolveDataPath(appHostDir, sqlitePath, name)` byte-for-byte).
  - Ensure `physicalTarget` is computed from the resolved `connectionUrl`.

### 1.4 Aspire `db-cli-mode` `DataPath` Alignment (`packages/cli/src/kernel/templates/aspire/helpers/generate-db-cli-mode.ts` & `packages/cli/src/kernel/assets/generated/aspire/helpers/generate-db-cli-mode-1.ts.template`)
- Include optional `dataPath?: string` on `DbCliTarget` when `entry.DataPath` is configured.
- In `generate-db-cli-mode-1.ts.template`, resolve SQLite URL as:
  `const sqliteUrl = target.dataPath ? resolve(appHostDir, target.dataPath) : \`file:./${target.databaseName}\`;`
  (preserving legacy `file:./${target.databaseName}` whenever `DataPath` is unset, while targeting `.data/main/<project>.db` on Drizzle SQLite!).
- Update `generate-db-cli-mode_test.ts` to assert both `DataPath`-present and `DataPath`-absent cases.

### 1.5 Shared Starter App-Space Writer & Cleanup (`packages/cli/src/kernel/adapters/starters/`)
- Add `packages/cli/src/kernel/adapters/starters/shared/database-space.ts`:
  - `writeStarterAppSpace(project, engine, { schemaTs, initSql, dtoTs })`:
    - Computes `initDigest = await migrationDigest(initSql)`.
    - Derives `snapshot.json` directly from `parseExpectedCatalogFromDdl(initSql, engine)` (`{ version: 1, dialect: engine === 'postgres' ? 'postgresql' : engine, space: 'app', tables }`) so `snapshot.json` is guaranteed 100% consistent with `initSql`, `schema.ts`, and `db check --live`.
    - Writes `database/${engine}/spaces/app/{schema.ts, dto.ts, migrations.generated.ts, snapshot.json}` (keeping `space.ts`, `mod.ts`, `registry.ts`, `drizzle.config.ts`, `scripts/migrate.ts` from `DrizzleScaffolder`).
- Update `starter-project.ts`:
  - Remove `authProvider` from `starterVariables` (no longer needed); add `dbImport` / `dbEngine` as needed (`dbEngine` already exists).
- Update `shared/workspace.ts` (`examplePages`) and `shop/shop-files.ts` (`replacedFiles`):
  - Replace `adapters/prisma-${model.toLowerCase()}-repository.ts` / `services/shop/src/adapters/prisma-order-repository.ts` with `adapters/drizzle-${model.toLowerCase()}-repository.ts` / `services/shop/src/adapters/drizzle-order-repository.ts`.

---

## 2. Shared Starter Templates (`packages/cli/src/kernel/assets/starters/shared/`)

### 2.1 `service/adapters/sign-in.ts.template`
- Replace `import type { PrismaClient } from '@database'` with `import { eq } from 'drizzle-orm'` and `import { type AppDb, appSchema } from '@database'`.
- Change `SignInOptions.database` type from `PrismaClient` to `AppDb`.
- Call `createNetscriptBetterAuth({ space: database.spaces.app, secret: await key('sessions'), baseURL: ADDRESS, telemetry: { enabled: false }, betterAuthOptions: { advanced: { useSecureCookies: false, cookies: { session_token: { name: COOKIE } } }, session: { expiresIn: SESSION_DAYS * 24 * 60 * 60, disableSessionRefresh: true }, rateLimit: { enabled: false } }, plugins: [...] })`.
  - Note: Removing `modelName: 'authSession'` is intentional and required because `mergeAuthSchemas` aliases `authSessions -> session` (Better Auth's canonical Drizzle model name).
- Replace `signOut(session)`:
  ```ts
  await database.spaces.app.execute((d) =>
    d.delete(appSchema.authSessions).where(eq(appSchema.authSessions.id, session))
  );
  ```

### 2.2 `setup-steps.ts.template`
- Replace Prisma `prepareDatabase()` (`migration_lock.toml`, `db deploy`, `db init --name init`, `db generate`, `db seed`):
  - For SQLite (`'{{dbEngine}}' === 'sqlite'`):
    ```ts
    await netscript('db', 'migrate');
    await netscript('db', 'seed');
    ```
    (Runs directly against `.data/main/<project>.db` in < 2s without starting Aspire; idempotent on re-run.)
  - For PostgreSQL (`'{{dbEngine}}' === 'postgres'`):
    - If a direct URL env var (`ConnectionStrings__main`, `MAIN_URI`, `DATABASE_URL`) is set, run `await netscript('db', 'migrate'); await netscript('db', 'seed');`.
    - Otherwise run `await netscript('db', 'check');` and log that `deno task aspire:start` will start PostgreSQL, apply migrations (`AutoMigrate: on-start`), and seed sample data (`AutoSeed: on-empty`), or run `deno task netscript db seed` once Aspire is running.

### 2.3 Shared Starter DB Adapter Helper (`starters/shared/service/adapters/drizzle-db.ts.template`)
Emitted to `services/<starter>/src/adapters/drizzle-db.ts` for all three starters:
- `export type AppSpaceDb = Parameters<Parameters<AppDb['spaces']['app']['execute']>[0]>[0];`
- `export const IS_POSTGRES = '{{dbEngine}}' === 'postgres';`
- `export function isDbError(error: unknown, code: DbErrorCode): boolean` (`error instanceof DbError && error.code === code`)
- `export function containsText(column: SQLWrapper, term: string): SQL` (escapes `\`, `%`, `_`; emits `ILIKE ... ESCAPE '\'` on Postgres and `LIKE ... ESCAPE '\'` on SQLite — wait: verify `starter_test.ts` checks `IS_POSTGRES` or rendered SQL helper!).
- `export function toIsoTimestamp(value: Date | number | string): string` (handles `Date`, epoch-ms `number`, numeric string, and ISO string safely for aggregate `min(...)` results).
- `export async function inTx<T>(database: AppDb, work: (d: AppSpaceDb) => Promise<T>): Promise<T>` (runs `database.withSpaces([appSpace], async ({ app }) => ...)` while preserving non-`DbError` domain exceptions after transaction rollback).
- `export async function inSnapshotTx<T>(database: AppDb, work: (d: AppSpaceDb) => Promise<T>): Promise<T>` (runs `inTx`; when `IS_POSTGRES`, executes `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ` before `work(d)`).

---

## 3. Exact Schema Parity & Adapter Design per Starter

All three starters ship TWO Drizzle schema+DDL definitions (SQLite with `app__` table prefix, `integer({ mode: 'timestamp_ms' })`, `integer({ mode: 'boolean' })`, `integer().primaryKey({ autoIncrement: true })`; PostgreSQL with `pgSchema('app')`, `timestamp({ precision: 3, withTimezone: true })`, `boolean()`, `serial().primaryKey()`). Both dialects export identical table symbols, column property names, indexes, unique indexes, composite PKs, and foreign key cascade/restrict rules.

All three starters share the 4 Better Auth tables inside the `app` space (matching `plugins/auth/database/{sqlite,postgres}/schema.ts`):
- `authUsers` (`app__auth_users` / `app.auth_users`): `id` PK, `name`, `email` UNIQUE, `emailVerified` default false, `image`, `createdAt`, `updatedAt`.
- `authSessions` (`app__auth_sessions` / `app.auth_sessions`): `id` PK, `expiresAt`, `token` UNIQUE, `createdAt`, `updatedAt`, `ipAddress`, `userAgent`, `userId` FK -> `authUsers.id` ON DELETE CASCADE; index `(userId)`.
- `authAccounts` (`app__auth_accounts` / `app.auth_accounts`): `id` PK, `accountId`, `providerId`, `userId` FK -> `authUsers.id` ON DELETE CASCADE, `accessToken`, `refreshToken`, `idToken`, `accessTokenExpiresAt`, `refreshTokenExpiresAt`, `scope`, `password`, `createdAt`, `updatedAt`; unique `(providerId, accountId)`, index `(userId)`.
- `authVerifications` (`app__auth_verifications` / `app.auth_verifications`): `id` PK, `identifier`, `value`, `expiresAt`, `createdAt`, `updatedAt`; index `(identifier)`.

### 3.1 Shop Starter (`shop` / alias `showcase`)
- **Domain Tables (10 tables + 4 auth = 14 tables):**
  1. `sellers` (`sellers`): `id` serial/autoinc PK, `slug` UNIQUE, `name`, `currency`.
  2. `sellerMembers` (`seller_members`): composite PK `(sellerId, userId)`, `sellerId` FK -> `sellers.id` CASCADE, `userId` FK -> `authUsers.id` CASCADE; index `(userId)`.
  3. `products` (`products`): `id` serial/autoinc PK, `sellerId` FK -> `sellers.id`, `slug` UNIQUE, `name`, `description`, `category`, `image`, `version` int default 1; index `(sellerId)`.
  4. `productVariants` (`product_variants`): `id` serial/autoinc PK, `productId` FK -> `products.id` CASCADE, `sku` UNIQUE, `name`, `price`, `stock`, `position` default 0, `image`, `forSale` bool default true; index `(productId)`.
  5. `customers` (`customers`): `id` serial/autoinc PK, `email` UNIQUE, `name`, `company`, `address`, `country`.
  6. `checkouts` (`checkouts`): `id` serial/autoinc PK, `token` UNIQUE, `status` default `'open'`, `problem`, `email`, `name`, `address`, `country`, `currency`, `amount`, `method`, `payment`, `createdAt`, `updatedAt`; indexes `(status, updatedAt)`, `(createdAt)`.
  7. `checkoutLines` (`checkout_lines`): composite PK `(checkoutId, variantId)`, `checkoutId` FK -> `checkouts.id` CASCADE, `variantId` FK -> `productVariants.id`, `quantity`, `unitPrice`.
  8. `orderGroups` (`order_groups`): `id` serial/autoinc PK, `token` UNIQUE, `customerId` FK -> `customers.id`, `payment`, `currency`, `amount`, `shippingName`, `shippingAddress`, `shippingCountry`, `createdAt`; index `(customerId)`.
  9. `orders` (`orders`): `id` serial/autoinc PK, `groupId` FK -> `orderGroups.id` CASCADE, `sellerId` FK -> `sellers.id`, `reference` UNIQUE, `status` default `'pending'`, `amount`, `currency`, `createdAt`, `updatedAt`; unique `(groupId, sellerId)`, indexes `(sellerId, createdAt)`, `(sellerId, status)`.
  10. `orderLines` (`order_lines`): `id` serial/autoinc PK, `orderId` FK -> `orders.id` CASCADE, `variantId` FK -> `productVariants.id`, `sku`, `productName`, `variantName`, `quantity`, `unitPrice`; unique `(orderId, variantId)`.
- **DTO (`spaces/app/dto.ts`):** Standalone browser-safe Zod schemas (`OrderSchema`, `OrderCreateInput`, `OrderUpdateInput`, zero `drizzle-orm` imports).
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedShop`. Idempotent upserts (`onConflictDoNothing` + select by unique key) for seller, staff (`owner@example.com`), 14 customers, 8 products + variants, and chunked `inTx` bulk inserts for 482 orders + checkouts/lines. Uses `defineDatabase` lazily (zero eager `db` import), honors `mode: 'on-empty'` CI/prod/non-empty guards, and prints JSON summary on `import.meta.main`.
- **Adapters (renamed `prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-accounts.ts`: join `authUsers` + first `sellerMembers`/`sellers` ordered by `sellerId asc`.
  - `drizzle-shop-store.ts`: `customers` (exists subquery on `orderGroups`+`orders` for `sellerId`, per-seller order count via `countDistinct(orders.groupId)`), `orders` (join `orderGroups`+`customers`, sort by customer name or order column + `id`, search on reference/customer), `order`, `orderById`, `changeStatus` (`inTx`, conditional `WHERE id = ? AND status = ?`, sets `updatedAt: new Date()`), `payment`, `refund` (`inTx`, sets `status: 'refunded'`, `amount: sql\`-\${orders.amount}\``, `updatedAt: new Date()`, restores stock ordered by `variantId asc` when `from === 'paid'`).
  - `drizzle-product-store.ts`: `unlessTaken` checks `isDbError(error, 'db.constraint.unique')`; `list` (with `exists` on `productVariants.sku` for search), `find`, `withSkus`, `slugs` (`like(products.slug, \`${escapeLike(start)}%\`)` with `ESCAPE '\\'`), `create` (`inTx`), `update` (`inTx`, version guard `version + 1`, sorted variant stock delta with `GREATEST`/conditional decrement + floor at 0, append `newVariants` starting at existing variant count).
  - `drizzle-report-store.ts`: `period`, `checkouts` (`exists` on seller lines), `stoppedCheckouts`, `lowStock`, `openOrders` (`groupBy(orders.status)`, `count()`, `sum(orders.amount)`, `min(orders.createdAt)` -> `toIsoTimestamp`).
  - `drizzle-checkout-store.ts`: `variants`, `create` (idempotent on `token`, catching `db.constraint.unique`), `find`, `reserve` (`inTx` + `SoldOut` rollback preserving exact `soldOut` / `notForSale` message!), `pay`, `place` (`inTx`, upsert customer on email, create `orderGroup`, per-seller `order` + lines + `SO-${10000 + orderId}` reference update), `release` (`inTx`, restock variants in `variantId asc` order), `close`, `unfinished` (touch `updatedAt: new Date()` for stale checkouts).
  - `drizzle-storefront.ts`: `catalogue` (`newest`, `name`, `price-asc`, `price-desc` via `min(price)` grouping on `forSale` variants; distinct categories with at least one `forSale` variant), `product`, `purchase` (placed `orderGroup` or in-flight `checkout`), `purchases`.
- **`service/main.ts.template` & `README.md.template`:** Remove `await db.getClient()`, pass `db` directly to `createSignIn` and `createDrizzle*` adapters; update README references from `prisma-*.ts` / `schema.prisma` / `db generate` to `drizzle-*.ts` / `database/{{dbEngine}}/spaces/app/schema.ts` / `db migrate`.

### 3.2 Analytics Starter (`analytics`)
- **Domain Tables (10 tables + 4 auth = 14 tables):**
  1. `workspaces` (`workspaces`): `id` serial/autoinc PK, `slug` UNIQUE, `name`, `createdAt`, `updatedAt`.
  2. `workspaceMembers` (`workspace_members`): composite PK `(workspaceId, userId)`, `workspaceId` FK -> `workspaces.id` CASCADE, `userId` FK -> `authUsers.id` RESTRICT, `role` default `'member'`, `createdAt`; index `(userId)`.
  3. `workspaceInvitations` (`workspace_invitations`): `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `email`, `role` default `'member'`, `invitedById` FK -> `authUsers.id` CASCADE, `expiresAt`, `createdAt`; unique `(workspaceId, email)`, index `(email)`.
  4. `sites` (`sites`): `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `name`, `domain`, `publicKey` UNIQUE, `createdAt`, `totalsAt`; unique `(workspaceId, domain)`.
  5. `dailySalts` (`daily_salts`): `day` text PK, `salt`, `createdAt`.
  6. `analyticsEvents` (`analytics_events`): composite PK `(siteId, eventId)`, `siteId` FK -> `sites.id` CASCADE, `eventId`, `occurredAt`, `day`, `visitorHash`, `kind`, `path`, `name`, `source`, `country`, `device`, `browser`, `propertiesText`; indexes `(siteId, day, occurredAt)`, `(siteId, occurredAt)`, `(siteId, kind, occurredAt)`, `(siteId, kind, name, occurredAt)`.
  7. `changedDays` (`changed_days`): composite PK `(siteId, day)`, `siteId` int (intentionally NO FK to `sites`), `day`, `changedAt`.
  8. `dailyTotals` (`daily_totals`): composite PK `(siteId, day)`, `siteId` FK -> `sites.id` CASCADE, `day`, `visitors`, `visits`, `pageViews`, `bounces`, `visitDurationSeconds`.
  9. `hourlyTotals` (`hourly_totals`): composite PK `(siteId, day, hour)`, `siteId` FK -> `sites.id` CASCADE, `day`, `hour`, `visitors`, `visits`, `pageViews`.
  10. `dailyBreakdowns` (`daily_breakdowns`): composite PK `(siteId, day, dimension, value)`, `siteId` FK -> `sites.id` CASCADE, `day`, `dimension`, `value`, `count`, `visitors`; index `(siteId, dimension, day)`.
  11. `funnels` (`funnels`): `id` serial/autoinc PK, `workspaceId` FK -> `workspaces.id` CASCADE, `siteId` FK -> `sites.id` CASCADE, `name`, `createdAt`, `updatedAt`; index `(workspaceId, siteId)`.
  12. `funnelSteps` (`funnel_steps`): composite PK `(funnelId, position)`, `funnelId` FK -> `funnels.id` CASCADE, `position`, `kind`, `match`, `label`.
  *(12 domain tables + 4 auth tables = 16 tables total — exact 1-to-1 match with `analytics.prisma.template`.)*
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedAnalytics`. Lazy `defineDatabase`, idempotent upserts for 3 users, 2 workspaces (`acme`, `harbor-studio`), 4 memberships, 1 invitation, 3 sites, 2 funnels + steps, and chunked (`250`) inserts for 180 days of events + precomputed daily/hourly/breakdown totals.
- **Adapters (renamed `prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-accounts.ts`: `authUsers` lookup by `id`.
  - `drizzle-workspaces.ts`: `listForUser`, `memberRole`, `findWorkspace`, `createWorkspace` (`inTx`), `renameWorkspace` (`inTx`, explicit `updatedAt: new Date()`), `listMembers`, `changeMembers` (`inTx`, locks `workspaces` row via `update(workspaces).set({ updatedAt: new Date() })`, preserves `AnalyticsForbiddenError`/`AnalyticsValidationError` thrown by `work(...)`!), `listInvitations`, `invitationsFor`, `revokeInvitation`, `acceptInvitation` (`inTx`, lock workspace, re-read + conditional delete + upsert member).
  - `drizzle-sites.ts`: `findByPublicKey`, `list`, `create` (catch `db.constraint.unique` -> `duplicate-domain`), `update` (`inTx`, catch `db.constraint.unique` -> `duplicate-domain`), `remove`.
  - `drizzle-events.ts`:
    - `createDrizzleSaltStore`: `getOrCreate` (`onConflictDoNothing` + select by `day`), `deleteBefore` (`lt(dailySalts.day, day)` returning deleted count).
    - `createDrizzleEventStore`: `store` — fast pre-check, then `inTx`: check site exists (return `false` if deleted), upsert `changedDays` (`onConflictDoUpdate`), insert `analyticsEvents` with `onConflictDoNothing().returning({ eventId })` (if inserted count is 0, return `false`; if FK error `db.constraint.foreign_key` from concurrent site delete, roll back `changedDays` and return `false`!). Wait: if `analyticsEvents` already existed, do NOT leave a spurious `changedDays` mark! Check `analyticsEvents` existence inside `inTx` BEFORE upserting `changedDays` (or delete/avoid upsert when duplicate), ensuring `test('a late delivery does not change the day, and an event without a site does nothing')` keeps `changedDays` count = 0!
  - `drizzle-totals.ts`: `changedDays`, `rebuild` (`inTx`: update `sites.totalsAt` first to lock site, delete `changedDays` returning count — if either 0 return `false` — read all events for `(siteId, day)`, `summarizeDay`, delete old daily/hourly/breakdowns, insert new totals/hourly/breakdowns guarding non-empty arrays).
  - `drizzle-reports.ts`: `siteExists`, `siteTotals`, `periodTotals` (uses `inSnapshotTx` so PG runs `REPEATABLE READ` and SQLite runs `BEGIN IMMEDIATE` across all 3 reads!), `dayEvents`, `eventsSince`, `findFunnel`, `listCustomEvents` (keyset cursor `(occurredAt, eventId)` + distinct non-null event names), plus `createDrizzleFunnelStore` (`list`, `create`, `update` in `inTx` replacing steps + updating `updatedAt`, `remove`).
- **E2E Concurrency Suite (`packages/cli/e2e/src/application/gates/scaffold/showcase/analytics-database_test.ts.template`):**
  - Import `{ appSchema, appSpace, db }` from `@database` and `createDrizzle*` from `./adapters/drizzle-*.ts`.
  - Replace all `database.<model>.*` test helpers/assertions with Drizzle queries on `db.spaces.app.execute(...)` (preserving every single test name, round count, concurrency pattern, and assertion verbatim!).

### 3.3 Assistant Starter (`assistant`)
- **Domain Tables (6 tables + 4 auth = 10 tables):**
  1. `threads` (`threads`): `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `title`, `busyTurnId`, `createdAt`, `updatedAt`; index `(userId, updatedAt, id)`.
  2. `turns` (`turns`): `id` text PK, `threadId` FK -> `threads.id` CASCADE, `userId` FK -> `authUsers.id` CASCADE, `kind` default `'user'`, `status`, `model`, `userMessage`, `partsText` default `'[]'`, `errorReason`, `attempt` int default 0, `finishedAttempt`, `stopRequested` bool default false, `claimedAt`, `claimExpiresAt`, `tokensIn` default 0, `tokensOut` default 0, `durationMs` default 0, `day`, `taskId`, `scheduledFor`, `createdAt`, `finishedAt`; unique `(taskId, scheduledFor)`, indexes `(threadId, createdAt)`, `(userId, day)`, `(status, claimExpiresAt)`.
  3. `actions` (`actions`): `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `threadId` FK -> `threads.id` CASCADE, `turnId` FK -> `turns.id` CASCADE, `toolCallId`, `toolName`, `title`, `inputText`, `status` default `'pending'`, `resultText`, `targetId`, `expiresAt`, `decidedAt`, `createdAt`; unique `(turnId, toolCallId)`, indexes `(userId, status, expiresAt)`, `(threadId, createdAt)`, `(threadId, decidedAt)`, `(turnId)`.
  4. `tokenUses` (`token_uses`): `turnId` text PK (intentionally NO FK to `turns` so deleting a thread preserves usage & daily limits), `userId`, `day`, `model`, `tokensIn`, `tokensOut`; index `(userId, day)`.
  5. `notes` (`notes`): `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `title`, `body`, `version` int default 1, `createdAt`, `updatedAt`; index `(userId, updatedAt, id)`.
  6. `tasks` (`tasks`): `id` text PK, `userId` FK -> `authUsers.id` CASCADE, `threadId` FK -> `threads.id` RESTRICT, `title`, `message`, `model`, `scheduleKind`, `timeOfDay`, `dayOfWeek`, `runDate`, `timezone`, `paused` bool default false, `nextRunAt`, `lastRunAt`, `createdAt`, `updatedAt`; indexes `(userId, createdAt)`, `(paused, nextRunAt)`, `(threadId)`.
- **Seed (`database/seed.ts.template`):** Exports `SeedRunOptions`, `SeedRunResult`, `runSeed`, `seedAssistant`. Lazy `defineDatabase`, idempotent seed for `owner@example.com` and `sam@example.com`, 11 notes, 15 threads (8 launch + 6 digests + 1 Sam), 190 turns + `tokenUses`, 4 actions, 4 tasks (chunked inserts).
- **Adapters (renamed `prisma-*.ts` -> `drizzle-*.ts`):**
  - `drizzle-mappers.ts`: identical contract mappers (`toThreadSummary`, `toTurn`, `toAction`, `toNoteSummary`, `toNote`, `scheduleFromRow`, `scheduleToColumns`, `toTask`), removing `isPrismaError`.
  - `drizzle-accounts.ts`: `authUsers` lookup by `id`.
  - `drizzle-threads.ts`: `list` (keyset cursor `(updatedAt, id)`, `exists` subquery on `turns` matching `userMessage` or `partsText` via `containsText`), `get` (thread + turns + actions ordered by `createdAt asc, id asc`), `rename` (`inTx`), `remove` (`inTx`, checks `tasks` count, deletes thread where `busyTurnId IS NULL`, catches `db.constraint.foreign_key` -> `used-by-task`).
  - `drizzle-turns.ts`: `get`, `createTurn` (`inTx`, sums `tokenUses` via `Number(...)`, locks idle thread via conditional `UPDATE ... WHERE busy_turn_id IS NULL RETURNING`), `failUnstarted` (`inTx`), `findForRetry`, `stop` (`inTx`), `claim` (`inTx`, lock thread -> conditional `UPDATE turns SET status='running', attempt=attempt+1` -> fetch 30 newest completed turns + their actions + `recentDecisions` outside history), `renew` (`inTx`), `finish` (`inTx`, conditional update + insert `tokenUses` + clear `busyTurnId`, idempotent on `finishedAttempt === input.attempt`), `expire` (find expired candidates, per-candidate `inTx` lock thread -> fail turn -> clear `busyTurnId`).
  - `drizzle-actions.ts`: `listPending`, `propose` (`inTx`, conditional `UPDATE turns SET attempt = attempt WHERE id=? AND status='running' AND attempt=? AND claim_expires_at > ?` first to serialize with expire/finish, idempotent on `(turnId, toolCallId)` including catching `db.constraint.unique`, checks note `version` for `save_note`/`delete_note` and thread+schedule for `plan_task`), `decide` (`inTx` with `RollbackDecision` preserved via `inTx`!, atomic `UPDATE actions WHERE status='pending' AND expires_at > ?`, applies `save_note`/`delete_note`/`plan_task`, updates `targetId`/`resultText`).
  - `drizzle-notes.ts`: `list` (keyset cursor + `containsText`), `get`, `save` (create or `inTx` optimistic-lock version increment), `remove`, `searchForTurn`, `readForTurn`.
  - `drizzle-tasks.ts`: `list`, `get`, `create` (`inTx`), `update` (`inTx`), `remove`, `listForTurn`, `listDueIds`, `claimDueTask` (`inTx` with `SkipDueRun` preserved via `inTx`!, locks thread, checks daily `tokenUses`, conditional task advance on `(nextRunAt, updatedAt)`, creates task turn, catches `db.constraint.unique` -> `skipped`).
  - `drizzle-usage.ts`: `usageRows` on `tokenUses` (`gte(day, fromDay)` and `lte(day, toDay)`).
- **E2E Concurrency Suite (`packages/cli/e2e/src/application/gates/scaffold/showcase/assistant-database_test.ts.template`):**
  - Import `{ appSchema, appSpace, db }` from `@database` and `createDrizzle*` from `./adapters/drizzle-*.ts`.
  - Preserve ALL concurrency tests (including Forced Order 1 using `db.withSpaces([appSpace], ...)` holding the serialized SQLite transaction for 60ms while `actionStore.propose` queues behind it!), all 20-round race loops, and all seeded-data assertions verbatim!

---

## 4. Assets Manifest, Barrel, and Tests

1. Update `packages/cli/src/kernel/assets/manifest.ts`:
   - Add `starterDrizzleDb`, `shopSchemaSqlite`, `shopSchemaPostgres`, `analyticsSchemaSqlite`, `analyticsSchemaPostgres`, `assistantSchemaSqlite`, `assistantSchemaPostgres` (or programmatic schema/DDL modules under `packages/cli/src/kernel/adapters/starters/{shop,analytics,assistant}/schema.ts` — wait: using checked-in TypeScript schema/DDL modules in `adapters/starters/<starter>/schema.ts` is even cleaner because TypeScript validates them directly, zero template-escaping bugs, and `manifest.ts` only swaps `prisma-*.ts.template` -> `drizzle-*.ts.template` and removes `*.prisma.template`!).
   - Decision: Put the typed `{ schemaTs, initSql, dtoTs }` builders for `shop`, `analytics`, and `assistant` in `packages/cli/src/kernel/adapters/starters/{shop,analytics,assistant}/database-schema.ts` (parallel to `generate-drizzle-workspace.ts`) AND swap all `prisma-*.ts.template` files in `packages/cli/src/kernel/assets/starters/` to `drizzle-*.ts.template`, adding `starters/shared/service/adapters/drizzle-db.ts.template`, removing the 3 `*.prisma.template` files!
2. Regenerate `packages/cli/src/kernel/assets/embedded.generated.ts` via `deno task generate:assets-barrel`.
3. Update `packages/cli/src/public/features/init/starter_test.ts`:
   - Verify `applyStarter` enforces `databaseDriver: 'drizzle'` and rejects `--database-driver prisma`.
   - Verify generated `database/<engine>/spaces/app/{schema.ts, migrations.generated.ts, snapshot.json, dto.ts}` tables & columns for all 3 starters on BOTH `sqlite` and `postgres`.
   - Verify offline `netscript db check` exits 0 with 0 findings on ALL 6 starter × engine combinations!
   - Verify `sign-in.ts` uses `space: database.spaces.app` (zero `prisma:` or `provider:`), `drizzle-db.ts` uses `IS_POSTGRES = true` on postgres vs `false` on sqlite, and zero `prisma-*.ts` or `schema.prisma` files exist in any scaffolded starter!
   - Verify `deno task --cwd services/<starter> test` passes on all 3 starters!
   - Add unit test in `packages/cli/tests/drizzle-w6-cli_test.ts` proving `readDrizzleCliContext` resolves `DataPath` for local SQLite/Turso when no env URL is set, and rejects `requireReadOnly: true` without a dedicated read-only URL.

---

## 5. Verification Gates (All Must Pass Locally Before Final PR `IMPL-EVAL`)

1. `deno task generate:assets-barrel && deno task check:assets-barrel`
2. `deno fmt --config .llm/tools/quality/cli-quality.deno.json <modified cli files...>` & `deno task quality:cli`
3. Targeted CLI tests:
   - `deno test -A --unstable-kv packages/cli/src/public/features/init/starter_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/public/features/init/init-command_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/service/generators_test.ts`
   - `deno test -A --unstable-kv packages/cli/src/kernel/templates/aspire/helpers/tests/generate-db-cli-mode_test.ts`
   - `deno test -A --unstable-kv packages/cli/tests/drizzle-w6-cli_test.ts`
4. Full live E2E starter suites (real Aspire + SQLite + migrations + seeds + Fresh build + concurrency `probe-database.ts` + HTTP/UI walkthrough + cleanup):
   - `deno task e2e:cli run scaffold.showcase --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.analytics --cleanup --format pretty`
   - `deno task e2e:cli run scaffold.assistant --cleanup --format pretty`
5. Live PostgreSQL 18 proof for all 3 starters: scaffold `--from shop|analytics|assistant --db postgres`, verify `deno task check` (workspace typecheck with Postgres Drizzle types!) AND run `db migrate` + `db seed` + `db check --live` against a real PostgreSQL 18 container (or verify via `NETSCRIPT_TEST_POSTGRES_URL`) so PostgreSQL starter SQL + types + adapters are 100% live-verified, not just SQLite!
6. Repo hygiene gates:
   - `deno task docs:tagline:check`
   - `deno task check:aspire-version-parity`
   - `deno task check:publish-assets`
   - `deno task check:mcp-export-corpus`
   - `deno task check:agent-docs-prose`
   - `deno task arch:check`
   - `deno task check`
   - `deno task lint`
   - `deno task check:review-threads`
