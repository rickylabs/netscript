# RFC 0019 W7 Drift Log (`#2797`)

Tracked divergences from the RFC 0019 W7 specification, recorded explicitly per Operating Rule #5:

1. **PGlite adapter (`@netscript/database-drizzle-pglite`) remains gated (not created in W7) (`B1`):**
   - RFC 0019 W7 specifies creating `packages/database-drizzle-pglite/` *conditionally* ("Enable RQBv2 and PGlite only with passing capability probes").
   - Re-verified empirically in `.llm/runs/rfc-0019-w7/probes/b1-pglite.json`: using `createPool(pg)` from `drizzle-orm@1.0.0-rc.6/postgres/client/pglite`, `SELECT`, transactions, savepoint rollback, and `SET LOCAL ROLE` all work (`execProtocolRawStream` was fixed upstream; Pass 1's initial note mistakenly passed raw `PGlite` as `client:`).
   - **Verified gating reasons:** `@electric-sql/pglite@0.4.3` runs **PostgreSQL 17.5** (`server_version_num = 170005 < 180000`, `SELECT uuidv7()` fails, `wal_level = replica`), while `@electric-sql/pglite@0.6.1` ships **unreleased PostgreSQL 19.0** (`190000`, `wal_level = replica`) inside a single-process WASM VM incompatible with PG 18 logical WAL CDC and zero-WASM `deno compile`.
   - PGlite therefore remains gated and fails closed with `DbError('db.capability.unsupported')`.

2. **MSSQL `RQBv2` remains gated (not enabled in W7):**
   - `drizzle-orm@1.0.0` GA is not yet published on npm (`rc: 1.0.0-rc.6`).
   - Per RFC 0019 §9 and W7's falsifiable threshold, MSSQL `RQBv2` (`db.query.*`) remains refused with `DbError('db.capability.unsupported')` (fallback `QB/joins`), while QB/joins, migrations, seeding, `mssqlView`, custom Drizzle QB Better Auth, and all 4 plugins (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`) are first-class and live-verified against SQL Server 2022.

3. **MySQL non-transactional DDL journal protocol (`B4`):**
   - MySQL DDL statements trigger implicit commits, so a multi-statement migration step cannot roll back atomically on mid-step failure.
   - `createMysqlMigrationStore` (under `GET_LOCK`) records a `status = 'pending'` row in `${space}__ns_migrations` before executing step statements, flips it to `'applied'` upon success, and on mid-step failure leaves the `'pending'` marker, throws `DbError('db.tx.unknown_commit_outcome')`, and causes subsequent `inspect()`/`plan()`/`apply()` calls to fail closed until explicit operator recovery (`db reset` in dev or manual reconcile). Documented in `packages/database-drizzle/src/ports/migration-store.ts` and proved by a live mid-step failure test.

4. **SQLite async runtime & Better Auth bridge via `drizzle-orm/sqlite-proxy` (`B5`):**
   - Direct `drizzle-orm/node-sqlite` is synchronous; bridging it through async `space.execute(...)` returns `[undefined]` and loses rollback semantics on thrown async callbacks.
   - Both `@netscript/database-drizzle-sqlite` and `@netscript/auth-better-auth`'s SQLite/Turso bridge wrap `node:sqlite` (`DatabaseSync`) behind `drizzle-orm/sqlite-proxy` (`SqliteRemoteDatabase`) + a per-connection serialized promise queue managing `BEGIN IMMEDIATE`/`COMMIT`/`ROLLBACK` under `--deny-ffi` (archived in `probes/b5-sqlite-proxy.json`).

5. **Turso Local `experimental: ['multiprocess_wal']` + `Sync` protocol server (`B9`, `B10`, `N4`):**
   - Default `@tursodatabase/database@0.8.4` locks out a second OS process (`File is locked by another process`). File-backed Turso `Local` targets default to `{ experimental: ['multiprocess_wal'] }` + `PRAGMA busy_timeout = 5000` (verified 80/80 across 2 OS processes with 0 errors/retries in `probes/b10-turso-multiprocess.json`), while `db doctor` still emits the RFC 0019 §9 multi-writer Local advisory warning.
   - `@tursodatabase/sync@0.8.4` exposes `pull()` / `push()` / `stats()` (no `sync()` method) and speaks Turso Sync Engine v2 (`/pull-updates`, `/push-updates`), served locally by pinned `tursodb 0.8.4 --sync-server` (`SHA-256: 8d30a4eb...`), while `@tursodatabase/serverless@1.4.1` speaks Hrana v2 (`/v2/pipeline`), served locally by pinned `ghcr.io/tursodatabase/libsql-server@sha256:3254717c...` (both live-verified in `probes/b9-turso-sync-external.json`).
   - `drizzle-orm@1.0.0-rc.6/tursodatabase/database` exports `drizzle(...)` (not `drizzle-orm/tursodatabase`), and `@tursodatabase/database@0.8.4` requires explicit `await db.connect()`.

6. **`drizzle-seed` omitted from new adapter runtime dependencies:**
   - On npm, `drizzle-seed` has no `1.0.0-rc.6` release (`rc` tag is `1.0.0-rc.5` vs pinned `drizzle-orm@1.0.0-rc.6`). Consistent with W3 and W6, the 4 new dialect packages avoid pulling a mismatched `drizzle-seed` RC into runtime closures and use deterministic transactional `__ns_seeds` seeding.

7. **`drizzle-kit/cli` SDK `tablesFilter` is a single glob string (`'<space>__*'`), not `string[]`:**
   - Verified in `drizzle-kit@1.0.0-rc.6/cli.d.ts` (`PullOptions`/`PushOptions` lines 122 & 155): the programmatic SDK `pull`/`push` boundary accepts `tablesFilter?: string` (matching `schemaFilter?: string`) and rejects array inputs. `stage.ts` passes `tablesFilter: `${input.space}__*`` for prefixed dialects (`mysql`, `sqlite`, `turso`) and `schemaFilter: input.space` for schema-scoped dialects (`postgresql`, `mssql`). Also, offline Turso Kit operations return `dialect: 'sqlite'` from Kit's shared SQLite engine, which `stage.ts` accepts specifically when `expected === 'turso'`.
