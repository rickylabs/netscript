# RFC 0019 W3 Plan — `@netscript/database-drizzle-postgres` (#2793)

Read [research.md](research.md), [drift.md](drift.md), and [W2 plan](../rfc-0019-w2/plan.md).
Target branch: `next` (base `7a89af14dd91ec2e97dd82f285d0a269f181963d`), feature branch `feat/drizzle-w3-postgres`.
Archetype: **Archetype 2 (Integration)** per `docs/architecture/doctrine/06-archetypes.md`.
Review routing: all external non-Google subscriptions (`codex`, `claudeAgent`, `antigravity/claude-*`, `copilot`) returned quota-exhausted errors on 2026-12-21 (recorded in [drift.md](drift.md)); independent Plan-Gate and Impl-Eval reviews run in fresh read-only `antigravity` / `gemini-helium` (`thought_level: "high"`) sessions per the lane directive.

## Package Manifest & Public Surface Contract

Create `packages/database-drizzle-postgres/` with:
- `name`: `"@netscript/database-drizzle-postgres"`
- `version`: `"0.0.12"` (aligned with root workspace `deno.json`; no publishing in W3)
- `license`: `"Apache-2.0"`
- `description`: `<= 250` characters; `README.md` intro paragraph `<= 250` bytes (`docs:tagline:check`)
- `compilerOptions`: inherits root `strict: true`, `noImplicitAny: true`, `noImplicitReturns: true`, `isolatedDeclarations: true` (no local overrides)
- `imports`:
  - `"@netscript/database": "jsr:@netscript/database@0.0.12"`
  - `"@netscript/database-drizzle": "jsr:@netscript/database-drizzle@0.0.12"`
  - `"@netscript/telemetry": "jsr:@netscript/telemetry@0.0.12"`
  - `"@effect/sql-pg": "catalog:"` (`4.2.0` in root `deno.json` catalog)
  - `"@opentelemetry/api": "catalog:"` (`^1.10.0`)
  - `"drizzle-orm": "catalog:"` (`1.0.0-rc.6`)
  - `"effect": "catalog:"` (`4.2.0` in root `deno.json` catalog)
  - `"zod": "catalog:"` (`^4.6.7`)
- `exports` (6 public subpaths; every barrel has `<= 20` explicitly named exports, zero `default` exports, complete `@module`, JSDoc, and working `@example` blocks):
  - `.` -> `./mod.ts`
  - `./migrations` -> `./src/migrations/mod.ts`
  - `./extensions` -> `./src/extensions/mod.ts`
  - `./rls` -> `./src/rls/mod.ts`
  - `./effect` -> `./src/effect/mod.ts`
  - `./testing` -> `./src/testing/mod.ts`
- `tasks.check`: `"deno check --unstable-kv ./mod.ts ./src/migrations/mod.ts ./src/extensions/mod.ts ./src/rls/mod.ts ./src/effect/mod.ts ./src/testing/mod.ts"`
- `publish.include`: `["README.md", "deno.json", "mod.ts", "src/**/*.ts"]`
- `publish.exclude`: `["tests/**", "**/*_test.ts", "**/*.test.ts"]` — **intentionally keeps `src/testing/**/*.ts` published** because `./testing` is a public exported subpath (unlike W2 where `src/testing/` held private test doubles).
- `docs/architecture.md`: present (matching `/Archetype\s*[:#-]\s*2/` for `check-doctrine.ts` when public symbols > 25), kept outside `publish.include`.

### Exact Named Export Inventory (`<= 20` per barrel)

| Subpath | File | Count | Exact Named Exports (Values + Types) |
| --- | --- | ---: | --- |
| `.` | `./mod.ts` | 20 | Values (10): `postgres`, `fromAspire`, `defineDatabase`, `defineAppDatabase`, `unwrapDrizzle`, `defineDbSpace`, `createSystemDbCapability`, `createPostgresAuditSink`, `postgresCapabilities`, `mapPostgresError`. Types (10): `PostgresTargetOptions`, `PostgresTargetConfig`, `PostgresDatabaseDefinition`, `PostgresDatabaseHandle`, `PostgresAppDatabaseConfig`, `PostgresSpaceHandle`, `SystemDbCapability`, `SystemDbAuditEntry`, `SystemDbAuditSink`, `SystemDbRunOptions`. |
| `./migrations` | `./src/migrations/mod.ts` | 3 | Values (2): `createPostgresMigrationStore`, `createPostgresMigrationPort`. Types (1): `PostgresMigrationStoreOptions`. |
| `./extensions` | `./src/extensions/mod.ts` | 15 | Values (12): `pgVectorExtension`, `postgisExtension`, `citextExtension`, `citext`, `cosineSimilarity`, `l2Similarity`, `stSrid`, `stX`, `stY`, `stIntersects`, `stDWithin`, `stMakeEnvelope`. Types (3): `PgExtensionConfig`, `GeoPoint`, `GeoEnvelope`. |
| `./rls` | `./src/rls/mod.ts` | 11 | Values (6): `TENANT_ROLE_NAME`, `TENANT_SETTING_KEY`, `tenantColumn`, `tenantIsolation`, `buildPrincipalProvisioningSql`, `verifyRlsPrincipals`. Types (5): `TenantColumnOptions`, `TenantIsolationOptions`, `PrincipalProvisioningOptions`, `RlsVerificationOptions`, `RlsVerificationReport`. |
| `./effect` | `./src/effect/mod.ts` | 10 | Values (5): `EFFECT_TX_PROBE_NAME`, `DbExecutionContextService`, `NetScriptEffectDb`, `makeNetScriptEffectDbLayer`, `withEffectDbExecutionContext`. Types (5): `EffectDbConfig`, `EffectDbClient`, `EffectDbTransaction`, `EffectDbSpaceSelection`, `EffectDbQueryOptions`. |
| `./testing` | `./src/testing/mod.ts` | 8 | Values (4): `createTestDatabase`, `withRollback`, `withDbExecutionContext`, `provisionTestPrincipals`. Types (4): `TestDatabaseOptions`, `TestDatabaseHandle`, `TestPrincipalsOptions`, `TestPrincipalsHandle`. |

*(Total exports across all 6 subpaths: 20 + 3 + 15 + 11 + 10 + 8 = 67 symbols, every barrel `<= 20`.)*

## Layering & Subpath Folder Justification (Doctrine 05)

`src/{domain,ports,application,adapters}` implement the canonical Doctrine 05 layers. The five additional folders `src/{migrations,extensions,rls,effect,testing}` mirror the five public subpaths 1:1 (matching W2's `src/{dto,hooks,telemetry,migrations,control-plane}` pattern): each subpath barrel (`mod.ts`) only re-exports named symbols so consumers import one concern without loading unrelated dependencies.

Internal dependency rules (enforced by `tests/graph_test.ts` via `deno info --json --frozen` over every entrypoint):
1. `src/domain/`: imports ONLY `src/domain/`, `@netscript/database/contracts`, and `@netscript/database/connection-strings/postgres` — ZERO `drizzle-orm`, ZERO `effect`, ZERO `@effect/*`, ZERO `node:*`, ZERO `adapters/`.
2. `src/ports/`: imports ONLY `src/domain/`, `src/ports/`, `@netscript/database/contracts`, `@netscript/database/ports`, `@netscript/database-drizzle`, `@netscript/database-drizzle/migrations`.
3. `src/application/`: imports ONLY `src/domain/`, `src/ports/`, `@netscript/database/*`, `@netscript/database-drizzle/*` — ZERO `src/adapters/`, ZERO `npm:*`.
4. `src/adapters/`: implements `src/ports/` and W2 `MigrationStore`; imports `src/domain/`, `src/ports/`, `drizzle-orm/postgres`, `@netscript/database/*`, `@netscript/database-drizzle/*` — NEVER imports `src/application/` or `effect`.
5. `src/extensions/`: imports ONLY `src/domain/`, `@netscript/database-drizzle`, `drizzle-orm`, `drizzle-orm/pg-core`, `zod` — ZERO `drizzle-orm/postgres`, ZERO `effect`, ZERO `node:*`.
6. `src/rls/`: imports ONLY `src/domain/`, `src/ports/`, `@netscript/database/contracts`, `drizzle-orm`, `drizzle-orm/pg-core` — ZERO `effect`, ZERO `drizzle-orm/postgres` pool.
7. `src/effect/`: ONLY subtree permitted to import `effect`, `@effect/sql-pg`, or `drizzle-orm/effect-postgres`.
8. `src/testing/`: NEVER imported by `.`, `./migrations`, `./extensions`, `./rls`, or `./effect`.
9. Zero `drizzle-kit` anywhere in any entrypoint's transitive dependency graph; zero `effect` or `@effect/*` in `.`, `./migrations`, `./extensions`, `./rls`, or `./testing`.

## Core Technical Contracts

### 1. Closed `mapPostgresError` Table (Aligned with W2 `sanitize.ts`)

`mapPostgresError(error, names?, options?)` unwraps `DrizzleQueryError` (`cause`), `PgError`, `EffectDrizzleQueryError`, `SqlError`, `DOMException('AbortError')`, and `DbError` passthrough without ever copying raw SQL, `PgError.detail`, `PgError.hint`, parameter literals, or connection URIs into `DbError.message` or properties:

| Condition / SQLSTATE | Mapped `DbErrorCode` |
| --- | --- |
| Already `DbError` | Pass through unchanged |
| `isConnectionLost(err)` during `COMMIT` (when `commitPhase: true`) | `db.tx.unknown_commit_outcome` |
| `isConnectionLost(err)` outside `COMMIT`, or `08000`/`08001`/`08003`/`08006`/`08007`/`57P01`/`57P02`/`57P03` | `db.connection.unavailable` |
| `QUERY_TIMEOUT`, `57014` (`query_canceled`), `AbortError`, or driver timeout message | `db.connection.timeout` |
| `23505` (`unique_violation`) | `db.constraint.unique` |
| `23503` (`foreign_key_violation`) | `db.constraint.foreign_key` |
| `23514` (`check_violation`) / `23502` (`not_null_violation`) | `db.constraint.check` |
| `40001` (`serialization_failure`) | `db.tx.serialization_failure` |
| `40P01` (`deadlock_detected`) | `db.tx.deadlock_detected` |
| `42501` (`insufficient_privilege`) with `rlsContext: true` AND PG RLS policy diagnostic (`row-level security policy` in internal server message, never copied to `DbError`) | `db.rls.denied` |
| Bare `42501` without RLS policy evidence (aligned with W2 `sanitize.ts`) | `db.policy.denied` |
| Unrecognized / unknown driver error | `db.connection.unavailable` (never leaks raw message) |

### 2. Connection Resolution (`fromAspire`), Per-Connection Telemetry, Transaction Fencing & Physical Retirement

- **`fromAspire(target)`**: validates target identifier, reads `ConnectionStrings__<target>` from `Deno.env`, normalizes ADO.NET or URI via `@netscript/database/connection-strings/postgres` (`normalizePostgresConnectionString`), and throws sanitized `DbError('db.connection.unavailable', { target })` on missing or malformed values without echoing any raw env string or credentials.
- **Per-connection sanitized telemetry**: complies with W2 `drift.md` (never installs one shared plugin across a pool). When telemetry (`DbInstrumentation` from `@netscript/database-drizzle/telemetry`) is configured, the pool adapter creates one dedicated `InstrumentedConnection` per physical connection (`new WeakMap<Connection, InstrumentedConnection>()`), binds its plugin at connection open, captures caller `context.active()` before dispatch, wraps each physical query in `instrumented.run(operationName, { rlsActive, txDepth, parent }, ...)`, records pool metrics, and calls `await telemetry.shutdown()` (`MeterPort.forceFlush()`) once on `db.close()`.
- **Transaction scope & bidirectional Promise ↔ Effect refusal**:
  - `EFFECT_TX_PROBE_NAME = '@netscript/database-drizzle-postgres.effect-transaction'`.
  - Both native `db.transaction(...)` and standalone RLS auto-transaction wrapper inspect `globalThis[Symbol.for('@netscript/async-context/active-store-probes')]` before checkout: if any registered probe with `name === EFFECT_TX_PROBE_NAME` reports `isActive() === true`, throw `DbError('db.tx.context_mismatch', { target })` immediately (zero bytes sent, zero `effect` import in default graph).
  - Symmetrically, `NetScriptEffectDb` inspects the same global probe registry for W1's `@netscript/database.transaction` probe: if `isActive() === true`, fail immediately with `DbError('db.tx.context_mismatch', { target })`.
- **Checked-out connection discipline & physical retirement**:
  - Acquires `conn = await pool.acquire()`, runs `hooks.observe('onConnect', ...)` on newly observed connections, enters W1 `scope.run(conn, spaceIds, ...)`, executes `BEGIN` (or `SAVEPOINT ns_sp_<depth>` on nested same-target compatible-tenant transactions), and when any selected space has `rls.enabled === true`: requires `currentDbExecutionContext()?.tenantId` BEFORE checkout (throwing `DbError('db.rls.denied')` on absence), then issues `SET LOCAL ROLE netscript_app_tenant` and `SELECT set_config('netscript.tenant_id', $1, true)`.
  - `unwrapDrizzle(db, space, tx)` returns a `PostgresDatabase` backed by a guarded `Connection` proxy (`paramsInErrors: false`) that before EVERY `query`/`bulkInsert`/`bulkUpdate`/`transaction`: calls `scope.assertActive(tx, conn, space.id)`, attaches `{ signal: tx.signal }`, invokes synchronous `DbHooks.query('beforeQuery'|'afterQuery'|'onError')`, wraps in per-connection telemetry, and maps errors through `mapPostgresError`.
  - Root `pipeline()` and `parallel()` refuse calls when `scope.current()` is active (`db.tx.context_mismatch`) or when targeting an RLS-enabled space (`db.capability.unsupported`), sending zero bytes.
  - On `AbortSignal` fired, timeout, failed `ROLLBACK`, `isConnectionLost`, or uncertain `COMMIT` (`commitPhase: true` -> `db.tx.unknown_commit_outcome`), the adapter calls `await conn.end().catch(() => {})` BEFORE `pool.release(conn)`, guaranteeing `Pool.reclaim` drops the closed backend and refills a fresh connection with a distinct `backendKey`/`pg_backend_pid()`.
  - `DbTransactionObserver.afterCommit` runs only after acknowledged `COMMIT`; `afterRollback` runs only after confirmed `ROLLBACK`.

### 3. Three-Principal Fail-Closed RLS & `security_invoker` Views (`./rls`)

- `TENANT_ROLE_NAME = 'netscript_app_tenant'`, `TENANT_SETTING_KEY = 'netscript.tenant_id'`.
- `tenantColumn(options?)`: defines `tenant_id` (`uuid` default or `text`) with `NOT NULL DEFAULT current_setting('netscript.tenant_id', true)::uuid` (or text cast).
- `tenantIsolation(table, options?)`: emits Drizzle `pgPolicy` scoped `to: netscriptAppTenantRole` enforcing `tenant_id = current_setting('netscript.tenant_id', true)::uuid` (or text) for both `using` and `withCheck`.
- `buildPrincipalProvisioningSql(options)`: validates all identifiers via strict PG identifier grammar and quotes via `quoteIdent`; emits idempotent DDL for `NOLOGIN` `netscript_app_tenant`, `tenant_runtime` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS`, `GRANT netscript_app_tenant TO tenant_runtime WITH SET TRUE`), `replication_reader` (`NOSUPERUSER NOBYPASSRLS REPLICATION`), explicit schema `USAGE` + table/sequence grants, and `ALTER TABLE ... ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY`.
- `verifyRlsPrincipals(client, options)` runs live `pg_catalog` checks and fails closed (`DbError('db.rls.denied')`) unless ALL hold:
  1. `tenant_runtime` exists with `rolsuper = false AND rolbypassrls = false` AND `pg_auth_members` grants membership in `netscript_app_tenant` with `set_option = true` (PG 16–18 `SET` membership check).
  2. Every listed RLS table has `relrowsecurity = true AND relforcerowsecurity = true` in `pg_class` AND at least one `pg_policy` row whose `polroles` includes `netscript_app_tenant`'s OID (or `0` = PUBLIC when explicitly permitted? No — require `netscript_app_tenant` OID explicitly!).
  3. Every listed regular `pgView` (`relkind = 'v'`) has `reloptions IS NOT NULL` containing `'security_invoker=true'` (explicitly rejecting `NULL`, absent, or `security_invoker=false`!).
  4. Every listed `cross-tenant` materialized view (`relkind = 'm'`) has `has_table_privilege(tenantRuntime, oid, 'SELECT') = false` AND `has_table_privilege('netscript_app_tenant', oid, 'SELECT') = false`.

### 4. Live `PostgresMigrationStore` (`./migrations`)

Implements W2's `MigrationStore` (`@netscript/database-drizzle/migrations`) against real PostgreSQL 18:
- **`withLock(work, signal)`**:
  - Checks `signal?.aborted` before acquiring.
  - Acquires ONE dedicated session connection via `pool.acquire()`.
  - Computes deterministic pair of signed int32 keys `(key1, key2)` from SHA-256 of `'netscript:migration:' + target`.
  - Acquires session advisory lock `SELECT pg_advisory_lock($1::int4, $2::int4)` with `{ signal }`.
  - Runs `work(session)` bound exclusively to that connection.
  - In `finally`: attempts `SELECT pg_advisory_unlock($1::int4, $2::int4)` ONLY if connection is healthy and not aborted; if aborted, connection lost, `inTransaction`, or unlock fails, calls `await conn.end().catch(() => {})` BEFORE `pool.release(conn)` so PostgreSQL immediately terminates the session and releases the advisory lock without ever returning a locked/tainted backend to the pool!
- **`inspect(namespace)`** (strictly non-mutating — creates NO schemas or tables):
  - Queries `pg_namespace` to check if `namespace` exists. If absent: returns `{ catalogDigest: sha256('missing:' + namespace), matchesSchema: false, journal: [] }`.
  - Queries ordered catalog metadata for `namespace` (tables, columns, types, nullability, constraints, indexes, views, matviews) to compute deterministic SHA-256 `catalogDigest` (plus `matchesSchema` via optional caller catalog comparator or schema-presence + journal consistency).
  - Checks `to_regclass(format('%I.__ns_migrations', $1)) IS NOT NULL`; only if the table exists does it `SELECT id, digest, applied_at::text FROM <quoted>.__ns_migrations ORDER BY seq ASC, applied_at ASC, id ASC`.
- **`extension(req)`**:
  - Checks `pg_extension` joined with `pg_namespace` for installed state (`extversion`, `nspname`).
  - If installed: checks `permitted` via `pg_has_role(current_user, 'pg_read_all_data', 'USAGE')`? No — checks `has_schema_privilege(current_user, nspname, 'USAGE')` (so usage permission is real!).
  - If not installed: checks `pg_available_extensions` (and `pg_available_extension_versions` when `req.version` is pinned) and computes `permitted` from `rolsuper` (or trusted extension install privileges + `has_schema_privilege(current_user, targetSchema, 'CREATE')` when target schema exists or `has_database_privilege(current_database(), 'CREATE')` when creating schema). Returns `undefined` when extension/version is unavailable on the server.
- **`install(ext, signal)`**:
  - Validates identifiers (`ext.name`, `ext.schema`, `ext.version`), runs in an atomic transaction with `SET LOCAL search_path = pg_catalog`, `CREATE SCHEMA IF NOT EXISTS <quotedSchema>` (unless `'public'`), `CREATE EXTENSION IF NOT EXISTS <quotedName> WITH SCHEMA <quotedSchema> VERSION <quotedLiteral>`.
- **`commit(step, signal)`**:
  - Runs in a single explicit transaction on the lock-holding session connection:
    1. `BEGIN`
    2. `SET LOCAL search_path = pg_catalog, <quotedNamespace>`
    3. `CREATE SCHEMA IF NOT EXISTS <quotedNamespace>`
    4. `CREATE TABLE IF NOT EXISTS <quotedNamespace>.__ns_migrations (seq bigserial PRIMARY KEY, id text NOT NULL UNIQUE, digest text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`
    5. Execute every statement in `step.statements` sequentially with `{ signal }`
    6. `INSERT INTO <quotedNamespace>.__ns_migrations (id, digest) VALUES ($1, $2)`
    7. `COMMIT` (with `commitPhase = true`: if `isConnectionLost(err)` or socket breaks during/after `COMMIT`, physically retire `conn.end()` and throw `DbError('db.tx.unknown_commit_outcome', { target })` with zero retry; pre-COMMIT errors issue `ROLLBACK` — retiring `conn` if rollback fails — and throw `mapPostgresError(err, { target })`).

### 5. `SystemDbCapability` with Durable Audit

- Created via `createSystemDbCapability({ target, pool, allowedOperations, auditSink })`.
- Validates `allowedOperations` identifiers using W2's dotted identifier grammar (`/^[a-z][a-z0-9_.-]{0,95}$/`).
- `run({ operation, actor, reason?, signal? }, fn)`:
  1. Validates `operation` is in `allowedOperations` and `actor` is non-empty without NUL; otherwise throws `DbError('db.policy.denied', { target })` before touching the pool or audit sink.
  2. Writes an initial `'started'` durable audit entry via `auditSink.record(...)` BEFORE executing `fn`. If `auditSink.record` rejects, throws `DbError('db.policy.denied', { target })` and NEVER executes `fn`.
  3. Runs `fn` on a dedicated transaction connection (with `signal`), then writes terminal `'committed'` or `'failed'` durable audit entry via `auditSink.record(...)`.
- `createPostgresAuditSink({ pool, schema, table })`: writes audit rows via `pool.outsideTransaction(...)` on a separate connection so audit rows commit durably even when the privileged callback rolls back!

### 6. Optional Effect 4.2.0 Subpath (`./effect`)

- Uses `effect@4.2.0`, `@effect/sql-pg@4.2.0`, and `drizzle-orm/effect-postgres` (`makeWithDefaults`).
- `DbExecutionContextService` (`Context.Service` tag) carries `DbExecutionContext` strictly in Effect service context — never reads ambient ALS.
- `NetScriptEffectDb` exposes `query`, `execute`, and `transaction` with typed `DbError` error channel.
- Registers an `AsyncLocalStorage<boolean>` probe under `EFFECT_TX_PROBE_NAME` on `Symbol.for('@netscript/async-context/active-store-probes')` while inside an Effect transaction (so native Promise DB calls invoked inside an Effect tx fail closed with `db.tx.context_mismatch`), and checks W1's `@netscript/database.transaction` probe on entry (so Effect DB calls invoked inside a Promise tx fail closed with `db.tx.context_mismatch`).
- Enforces RLS on RLS-enabled spaces: reads `DbExecutionContextService`, fails with `DbError('db.rls.denied')` when `tenantId` is missing before checking out a connection, and runs `SET LOCAL ROLE netscript_app_tenant` + `SELECT set_config('netscript.tenant_id', $1, true)` inside the Effect transaction.
- Enforces escaped child fiber refusal: each transaction allocates a live scope token (`{ live: true }`) flipped to `false` inside `Effect.ensuring`; every query on the Effect `tx` handle checks `token.live` before dispatching and fails with `DbError('db.tx.context_mismatch')` if an escaped `Effect.fork` fiber touches `tx` after scope exit.
- Clean `Fiber.interrupt` rollback with `poolStats.used === 0` and zero leaked tenant GUC.

### 7. Real-Engine Testing Kit (`./testing`)

- `createTestDatabase({ adminUrl, template?, prefix? })`: connects to `adminUrl`, creates a unique database (`CREATE DATABASE <ident> [TEMPLATE <template>]`), returns `{ url, databaseName, drop, [Symbol.asyncDispose] }` where `drop()` terminates test connections (`pg_terminate_backend`) and executes `DROP DATABASE IF EXISTS <ident>`.
- `withRollback(db, spaces, fn)`: runs `fn` inside a real `db.transaction(spaces, ...)` and triggers an internal rollback sentinel after capturing `fn`'s return value so the transaction ALWAYS rolls back cleanly while resolving with `fn`'s return value!
- `withDbExecutionContext`: re-exported from `@netscript/database/runtime`.
- `provisionTestPrincipals(adminUrl, options)`: creates isolated per-run roles (`migration_owner`, `tenant_runtime`, `replication_reader`) with random UUID passwords, applies `buildPrincipalProvisioningSql`, returns role URLs and `cleanup()` / `[Symbol.asyncDispose]()`.

## Ordered Commit Slices

1. **Slice 1 — Package scaffold, catalog/locks, Doctrine 06/10, census & domain/ports:**
   - Files: `deno.json` (add `@effect/sql-pg: "4.2.0"`, `effect: "4.2.0"`), `deno.lock`, standalone catalogs/locks (`resources/examples/expo-streams/deno.{json,lock}`, `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`, `packages/cli/e2e/fixtures/desktop-native/deno.lock`, `packages/fresh-ui/deno.lock`), `docs/architecture/doctrine/{06-archetypes,10-codebase-verdict-and-handoff}.md` (50 -> 51 + update `"exactly the 51 paths in the verdict table above"`), `.llm/tools/fitness/check-doctrine{,-docs}_test.ts` (50 -> 51), `.llm/tools/quality/check-root-coverage_test.ts` (52/51/49 -> 53/52/50), `.llm/tools/docs/jsdoc-example-compiler_test.ts` (49 -> 50), `.llm/tools/docs/snippet-compiler_test.ts` (52 -> 53, catalog 55 -> 57), `packages/database-drizzle-postgres/{deno.json,README.md,docs/architecture.md}`, `src/domain/{identifiers,errors,capabilities,principals,audit,probes}.ts`, `src/ports/{pool,audit}.ts`.
   - Gate: `deno task deps:check`, `deno test --allow-all .llm/tools/fitness/check-doctrine_test.ts .llm/tools/fitness/check-doctrine-docs_test.ts .llm/tools/quality/check-root-coverage_test.ts .llm/tools/docs/jsdoc-example-compiler_test.ts .llm/tools/docs/snippet-compiler_test.ts`.
2. **Slice 2 — Core adapter, transaction coordinator, hooks/telemetry, SystemDbCapability, RLS, extensions & `PostgresMigrationStore`:**
   - Files: `packages/database-drizzle-postgres/mod.ts`, `src/application/{database,transaction,system-db}.ts`, `src/adapters/{postgres-pool,guarded-connection,migration-store,audit-sink}.ts`, `src/migrations/mod.ts`, `src/extensions/{mod,pgvector,postgis,citext,operators}.ts`, `src/rls/{mod,policy,verify}.ts`.
   - Gate: `deno check --unstable-kv` on `.`, `./migrations`, `./extensions`, `./rls`; unit tests pass.
3. **Slice 3 — Optional `/effect` subpath & `/testing` kit:**
   - Files: `packages/database-drizzle-postgres/src/effect/{mod,runtime}.ts`, `src/testing/{mod,database,principals}.ts`.
   - Gate: `deno task --cwd packages/database-drizzle-postgres check` passes all 6 entrypoints under strict `isolatedDeclarations: true`.
4. **Slice 4 — Full Unit, Live PG 18.7, Live Effect 4.2.0 & `deno compile` Proof Suites:**
   - Files: `packages/database-drizzle-postgres/tests/{manifest,graph,declarations,postgres_unit,postgres_live,effect_live}_test.ts` and `tests/verify-compiled.ts`.
   - Falsifiable test cases & negative controls:
     - `manifest_test.ts`: 6 exports, `tasks.check`, `publish.include`/`exclude` (confirming `src/testing` ships and `tests/` is excluded), description `<= 250` chars, README tagline `<= 250` bytes, `materializeCatalogImports` exact expansion.
     - `graph_test.ts`: `deno info --json --frozen` verifying all 6 entrypoints, Doctrine 05 layering edges, zero `drizzle-kit`, zero `effect`/`@effect/*` outside `./effect`, zero `src/testing/` in non-testing subpaths.
     - `declarations_test.ts`: positive isolated-declarations compile + negative control failing with `TS9010` on deliberately leaked inferred Drizzle/Effect type + combined `deno doc --json --frozen` checking `@module`, `1..20` symbols, zero `default` exports.
     - `postgres_unit_test.ts`: closed `mapPostgresError` matrix (including bare `42501` -> `db.policy.denied` vs RLS evidence -> `db.rls.denied`, zero sentinel leaks), `fromAspire` ADO.NET + malformed refusal without credential echo, `pipeline()`/`parallel()` refusal in active tx & RLS spaces, `SystemDbCapability` allowlist/actor/audit-failure refusals, SQL identifier quoting & injection refusal, extension descriptors & custom `SQLWrapper` SQL fragment generation.
     - `postgres_live_test.ts` (live PG 18.7 `sha256:4d36ff5a8711...` on `netscript-dind`, 0 skips):
       1. PG major version `=== 18`.
       2. 3-principal provisioning (`migration_owner`, `tenant_runtime` `NOSUPERUSER NOBYPASSRLS`, `replication_reader`), `verifyRlsPrincipals` PASS + negative controls: non-`FORCE` table rejected, `security_invoker` omitted (`reloptions IS NULL`) view rejected, `cross-tenant` MV granted to `tenant_runtime` or `netscript_app_tenant` rejected.
       3. Multi-space `db.transaction([a, b], ...)` + L3 `unwrapDrizzle`: atomic commit, rollback, nested `SAVEPOINT`, cross-target/tenant switch refusal, escaped handle post-return refusal (`db.tx.context_mismatch`), root `pipeline()`/`parallel()` zero-byte refusal.
       4. Pool-of-1 (`max: 1`) two-tenant in-flight cancellation (`AbortController` + timeout during observed `pg_stat_activity` `PgSleep`): asserts **distinct `pg_backend_pid()`** after abort/timeout (proving physical retirement, not rollback reuse), empty `current_setting('netscript.tenant_id', true)`, 0 visible rows, 0 active tx/sleep.
       5. `pgView` (`security_invoker = true`) tenant A/B isolation.
       6. `pgvector` (`vector`, `halfvec`, `sparsevec`, `bit`, 6 built-in distances, custom `cosineSimilarity` & `l2Similarity` with both array and `TypedQueryBuilder` subquery), `PostGIS` (`geometry` SRID 4326, GIST, `stSrid`/`stX`/`stY`/`stIntersects`/`stDWithin`/`stMakeEnvelope`), `citext`.
       7. Live `PostgresMigrationStore` + `createMigrationPort`: concurrent `pg_advisory_lock` serialization, lock release on abort/error (physical connection termination), non-mutating `inspect` on missing schema, approved extension install (`citext`, `vector`, `postgis`) + unapproved/unpermitted refusal, real `<space>.__ns_migrations` journal + SHA-256 tamper refusal + stale plan refusal, shipped `plugins/sagas/database/command-outbox.migration.sql` dollar-quoted `DO` block execution, and post-COMMIT lost-socket -> `db.tx.unknown_commit_outcome` with zero auto-retry.
       8. `SystemDbCapability` + `createPostgresAuditSink`: (a) unregistered op denied pre-DB, (b) blank actor denied pre-DB, (c) failing audit sink blocks privileged work with zero side effects, (d) callback rollback still leaves durable audit row committed with failure outcome.
       9. Sanitized OTel telemetry + hooks on live PG 18: 1:1 plugin-to-connection binding across concurrent queries, sentinel zero-leak matrix (unique sentinels in SQL params, `PgError.detail`, URI password, tenant ID, actor ID checked absent from `DbError`, spans, exception events, span status, metric labels, hooks, logs), and `MeterPort.forceFlush()` on `close()`.
       10. Testing kit (`createTestDatabase` with `TEMPLATE`, `withRollback` leaving 0 committed rows, `provisionTestPrincipals`).
       11. Standalone RLS auto-transaction measurement (records wire round-trips and p50/p95 vs explicit tx in worklog, no brittle micro-timing assertions).
     - `effect_live_test.ts` (live PG 18.7, 0 skips):
       1. Two interleaved tenants on `maxConnections: 1` pool via `DbExecutionContextService`.
       2. Missing tenant -> `db.rls.denied` before checkout.
       3. Deferred execution (`Effect.delay` / `Effect.fork`) preserving Effect context independent of ALS.
       4. Escaped child fiber touching `tx` after scope exit -> `db.tx.context_mismatch`.
       5. Observed `pg_sleep` + `Fiber.interrupt` after insert -> interrupted exit, rolled-back insert, empty tenant GUC, 0 visible rows, `poolStats.used === 0`, 0 active tx.
       6. **Bidirectional** mixed Promise ↔ Effect ambient transaction refusal: Promise tx calling Effect DB AND Effect tx calling Promise DB both throw `db.tx.context_mismatch` with zero writes.
     - `verify-compiled.ts`: compiles a minimal consumer importing published `@netscript/database-drizzle-postgres`, `/extensions`, and `/rls` via `deno compile --frozen --cached-only --allow-net=127.0.0.1:<port> --allow-env=VERIFY_PG_DSN,DRIZZLE_POSTGRES_CODEGEN_DEBUG,VERCEL,VERCEL_ENV`, runs it against live PG 18.7, asserts PG version 18 + extensions + RLS query + clean exit 0, and logs exact binary size in bytes.
5. **Slice 5 — Reference Docs, Explorer, Generated Carriers, Quality/Publish/Runtime Gates & IMPL-EVAL:**
   - Files: `docs/site/reference/database-drizzle-postgres/index.md`, links in `docs/site/reference/{database,database-drizzle}/index.md`, `.llm/tools/docs/check-exports-drift.ts` (`mode: 'complete'`), `apps/docs/content/explorer-graph.ts`, `tools/fresh-ui-browser/docs-tests/explorer.spec.ts` (49 -> 50 + verify `database-drizzle-postgres` link), regenerated carriers (`gen:assets-barrel`, `gen:agent-docs-prose`, `gen:mcp-export-corpus`, `gen:publish-assets`, `aspire-surface-manifest.ts`).

## Gate Set Selected (Archetype 2 — Integration)

Mapping from `.llm/harness/gates/archetype-gate-matrix.md`:
- **Static & Fitness (F-1..F-4, F-8, F-10..F-12, F-14..F-18):** `deno task quality:gate` (`quality:scan` + `arch:check`), `docs/architecture.md` present with `Archetype 2` marker, domain files `<= 300` LOC, application files `<= 500` LOC, `<= 20` exports per barrel, zero `any`, zero forbidden generic folders. **F-13 (`n/a`)**: CLI shape gate inapplicable to Archetype 2 integration.
- **Public Surface & JSR (F-5..F-7):** `deno task doc:lint --root packages/database-drizzle-postgres` (0 diagnostics), `deno task publish:dry-run --member packages/database-drizzle-postgres`, `deno task publish:dry-run`, `tests/manifest_test.ts` (`materializeCatalogImports`), `tests/declarations_test.ts` (`isolatedDeclarations: true` + `TS9010` negative control).
- **Documentation & Copy (F-9, F-21):** `deno task docs:copy packages/database-drizzle-postgres/README.md docs/site/reference/database-drizzle-postgres/index.md docs/site/reference/database/index.md docs/site/reference/database-drizzle/index.md`, repo `deno task docs:copy`, `deno task docs:readme:check`, `deno task docs:tagline:check`, `deno task docs:links`, `deno task docs:exports-drift`, `deno task docs:accuracy`.
- **Scoped Package Checks & Tests (F-19):** `deno task --cwd packages/database-drizzle-postgres check`, `deno test --allow-all --unstable-kv packages/database-drizzle-postgres/tests/`, `deno run --allow-all packages/database-drizzle-postgres/tests/verify-compiled.ts`, `.llm/tools/run-deno-lint.ts --root packages/database-drizzle-postgres --ext ts,tsx`, `.llm/tools/run-deno-fmt.ts --root packages/database-drizzle-postgres --ext ts,tsx`, `deno task deps:check`, `deno task check:agent-docs-prose`, `deno task check:assets-barrel`, `deno task check:mcp-export-corpus`, `deno task check:publish-assets`, `deno task check:aspire-version-parity`.
- **Runtime Merge Gate:** `deno task e2e:cli run scaffold.runtime --cleanup --format pretty` before marking PR ready, plus full hosted CI and `deno task check:review-threads`.

## JSR Readiness Rubric (`jsr-audit`)

- Apache-2.0 license, version `0.0.12`, description `<= 250` chars, README tagline `<= 250` bytes.
- Explicit `jsr:@netscript/*@0.0.12` siblings and npm-only `catalog:` entries verified via `materializeCatalogImports`.
- Explicit `publish.include` and `publish.exclude` keeping `src/testing/**/*.ts` published while excluding `tests/**`, `**/*_test.ts`, `**/*.test.ts`, and `docs/architecture.md`.
- Strict `isolatedDeclarations: true` with explicit named types at all 6 entrypoints, zero slow types, zero private-type doc references, zero `default` exports, working `@example` blocks checked by `deno task docs:jsdoc-examples`.
- Documented minimal permissions per subpath (including compiled binary env/net requirements). No actual JSR publish in W3.

## Open-Decision Sweep

**Resolved now (locked for W3):**
- 6 public subpaths (`.`, `./migrations`, `./extensions`, `./rls`, `./effect`, `./testing`), each `<= 20` exports.
- Bidirectional Promise ↔ Effect ambient transaction refusal via global active-store probes (`@netscript/database.transaction` and `@netscript/database-drizzle-postgres.effect-transaction`).
- Exact `pg_catalog` predicates for `verifyRlsPrincipals` (rejecting `reloptions IS NULL`, verifying `SET` membership, `FORCE ROW LEVEL SECURITY`, `netscript_app_tenant` policy target, and zero MV `SELECT` grant to both `tenant_runtime` and `netscript_app_tenant`).
- Closed `mapPostgresError` SQLSTATE table aligned with W2 `sanitize.ts`.
- `PostgresMigrationStore` dedicated advisory-lock session connection, non-mutating `inspect`, extension privilege checks, atomic DDL+journal commit, and physical connection destruction on abort/lost-socket/unknown-commit.
- `./testing` published in `publish.include` (not excluded).

**Explicitly deferred (out of W3 scope):**
- **W4 (`#2794`):** `@netscript/database-drizzle-postgres/realtime` (`drizzle-pulse/embedded` + PG WAL `DbCdcPort`), materialized-view debounced refresh, and `@netscript/sdk` server cache invalidation.
- **W5 (`#2795`, `#3057`):** First-party plugin spaces (`ns_auth`, `ns_sagas`, `ns_workers`, `ns_triggers`), Better Auth Drizzle adapter, `@netscript/service` `dbExecutionContext` oRPC pipeline wiring, and concurrent request SQL tracing proof.
- **W6 (`#2796`):** CLI `db` verbs, Aspire 17 `apphost.mts` three-principal wiring, `AutoMigrate`/`AutoSeed`, and PG 18 `scaffold.runtime` cutover.
- **W7 (`#2797`):** Non-PostgreSQL adapters (`mysql`, `mssql`, `turso`, `sqlite`, gated `pglite`).
- **W8–W10 (`#2798`–`#2800`):** Governed MCP DB tools, Prisma decommissioning & AP-17/AP-3 closure, release candidate publishing, and guarded runtime benchmarks.

## Risk Register

| Risk | Mitigation |
| --- | --- |
| `DrizzleQueryError` or `SqlError` leaks SQL, params, or `PgError.detail` | Set `paramsInErrors: false`, unwrap and map every error via `mapPostgresError`, prove with unique-sentinel zero-leak tests across every sink |
| Cancelled/timed-out pooled connection retains `SET LOCAL ROLE`, tenant GUC, or session advisory lock | Always call `await conn.end().catch(() => {})` before `pool.release(conn)` on abort/timeout/rollback failure/lost socket; assert distinct `pg_backend_pid()` on `max: 1` pool |
| Mixed Promise/Effect transactions corrupt isolation across two pools | Mutual check on `Symbol.for('@netscript/async-context/active-store-probes')`; prove refusal in both directions |
| `effect` or `drizzle-kit` leaks into default runtime graph | Confine `effect`/`@effect/sql-pg`/`drizzle-orm/effect-postgres` strictly to `src/effect/`; prove with `deno info --json --frozen` in `tests/graph_test.ts` |
| `publish.exclude` accidentally strips `./testing` | Keep `src/testing/**/*.ts` in `publish.include`, exclude only `tests/**` and `*_test.ts`; prove via `manifest_test.ts` and `publish:dry-run` |
| Default `pgView` (`reloptions IS NULL`) silently runs as `security_definer` | `verifyRlsPrincipals` requires explicit `security_invoker=true` in `pg_class.reloptions`; proved by negative control |
| Sibling lanes move `next` during W3 | Sync via `take-next.sh`, coordinate via `lanes.md`, preserve sibling catalog pins and locks |
