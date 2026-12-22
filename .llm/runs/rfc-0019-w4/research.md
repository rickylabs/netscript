# RFC 0019 W4 Research — PostgreSQL Realtime, `DbCdcPort`, Views & `@netscript/sdk` Server Caching

- **Baseline:** `origin/next` at `87f2edfc643d09834833e0d8110ced200f04eef6` (W3 PR `#3204` merged, `#2793` closed `status:shipped`)
- **Tracking Issue:** `#2794` (`Part of #2789`, Milestone `37` — `Drizzle v1 Database Architecture`)
- **Branch:** `feat/drizzle-w4-realtime`

## 1. Upstream Runtime Verification (`drizzle-orm@1.0.0-rc.6` & `drizzle-pulse@0.5.0`)

Verified directly against the cached npm packages and W0 empirical probe (`.llm/runs/rfc-0019-w0/fixtures/upstreams/wal.ts`):

1. **`drizzle-orm@1.0.0-rc.6/postgres/cdc` (`postgres/client/dist/cdc.d.ts`, `replication.d.ts`):**
   - Exports `replicate(opts: ReplicateOptions): ReplicateHandle` with durable slots (`{ name }`), temporary slots (`'temporary'` / `{ temporary: true, prefix }`), `publications`, `shapes`, `signal`, `backfill({ snapshot, streamStartLsn, isReconnect, signal })`, `backfillTimeoutMs`, `maxTransactionEvents`, `onTransaction(batch: TransactionBatch)`, `retryDelayMs`, `onWarning`, `onFatalError`, `onSlotBusy: 'error' | 'evict'`, `onSlotInvalidated: 'error' | 'recreate'`, `onResume({ confirmedFlush, restartLsn, isReconnect })`, `binary`, `hydrateToast`, `idleAck`, `statusIntervalMs`, `receiveTimeoutMs`.
   - **`TransactionBatch`:** `done: true` chunks carry `commitLsn`, `endLsn`, `commitTime`, `commitTimeUs`, and ordered `events[]` (`relation`, `insert`, `update`, `delete`, `truncate`, `message`). `onTransaction` is **acked strictly after its returned promise resolves** — throwing rejects the batch without advancing `confirmed_flush_lsn` and triggers in-place retry/reconnect replay.
   - **Exported-snapshot backfill:** `backfill` runs strictly between `CREATE_REPLICATION_SLOT ... EXPORT_SNAPSHOT` and `START_REPLICATION`; adopting `SET TRANSACTION SNAPSHOT '<snapshot>'` on a separate connection inside `BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ` yields a gapless baseline pinned to `streamStartLsn`.
   - **Terminal guard:** `SlotInvalidatedError` with `cause === 'system-changed'` stays terminal under both `'error'` and `'recreate'`.
   - **Composite PK / `REPLICA IDENTITY`:** Native pgoutput decoding handles arbitrary composite primary keys `(tenant_id, id)`, `REPLICA IDENTITY USING INDEX`, and `REPLICA IDENTITY FULL` (`oldKind: 'key' | 'full'`).

2. **`drizzle-pulse@0.5.0` (`drizzle-pulse`, `drizzle-pulse/embedded`):**
   - Cached at `0.5.0` with peer `@drizzle-team/minipg@0.4.4` (also cached), `drizzle-orm@^1.0.0-rc.5` (satisfied by `1.0.0-rc.6`), `zod@^4.0.0` (`4.6.7`), and direct dependency `superjson@^2.2.6`.
   - `createRuntime({ databaseUrl, sourceDb, queries, wal, logLevel, telemetry })` runs embedded-only (`pull: false`, zero HTTP polling routes, zero events-table storage) over PostgreSQL logical WAL and returns `{ client, events, start, stop, provision, onFatalError }`.
   - **Two verified upstream caveats to encapsulate at the adapter boundary:**
     1. `PulseRegistry.resolve` (`dist/server/pulse-registry.js:43`) invokes `registryQuery.argsSchema.parse(rawArgs)` rather than `StandardSchemaV1['~standard'].validate`. Our adapter wraps any `StandardSchemaV1` schema in a synchronous `.parse()` shim (rejecting async/thenable results fail-closed and throwing on `issues`).
     2. `getPulsePkColumn` (`dist/pulse-table.d.ts:7-12`) requires a single primary-key column and rejects composite PKs. Therefore:
        - `defineRealtimeQueries` / `createEmbeddedRealtime` wraps `drizzle-pulse/embedded` for single-PK tables (normalizing `old_row` -> `oldRow`, attaching `lsn` and `idempotencyKey = ${pk}:${lsn}`, pruning unselected columns, never exposing HTTP polling routes), and refuses composite-PK tables with typed `DbError('db.capability.unsupported')` pointing to `defineCdcStreamProjection`.
        - `defineCdcStreamProjection` + `createPostgresCdcPort` (`DbCdcPort`) runs directly over `drizzle-orm/postgres/cdc` (`replicate()`) to deliver full composite-PK `(tenant_id, id)` & `REPLICA IDENTITY` enforcement, tenant-move paired retract+upsert, exported-snapshot `REPEATABLE READ` backfill, and multi-sink ack gating.

## 2. Existing NetScript Seams Audited

1. **`@netscript/database` (`packages/database/src/ports/{kernel,operations}.ts`):**
   - `DbCdcPort.start(spec: CdcSubscriptionSpec, handlers: CdcDeliveryHandlers): Promise<CdcRunnerHandle>` where `CdcCommit = { checkpoint: string, changes: readonly { space, eventId, payload }[] }` and `CdcDeliveryHandlers.deliver(commit)` resolves only when every durable destination has accepted the commit.
2. **`@netscript/database-drizzle` (`packages/database-drizzle/src/domain/view.ts`):**
   - `ViewDescriptor<V, D>` carries `{ binding, dto, sources: readonly { space, table }[], existing?, securityInvoker?, scope: 'tenant' | 'public' | 'cross-tenant', tenantRead?, materialized?: { uniqueIndex: string } }`.
3. **`@netscript/database-drizzle-postgres` (W3 shipped):**
   - Currently exports 6 subpaths (`.`, `./migrations`, `./extensions`, `./rls`, `./effect`, `./testing`), each `<= 20` symbols, strict `isolatedDeclarations: true`, `doc:lint` 0 errors, `graph_test.ts` isolating `./effect` and `./testing` and enforcing Doctrine 05 layering.
   - `./realtime` was explicitly reserved for W4.
4. **`@netscript/kv/singleflight` (`packages/kv/singleflight.ts`, `packages/kv/src/singleflight.ts`):**
   - Already published and pure TypeScript (zero `ioredis` / Node deps). Exports `createSingleflight`, `SingleflightGroup` (`do`, `execute`, `forget`, `clear`, `inFlightCount`, `cachedCount`), `SingleflightOptions`, `SingleflightCallOptions`, `SingleflightResult<T>`.
   - With `softTtlMs: 0, staleWhileRevalidateMs: 0`, `forget(key)` detaches an active in-flight key and suppresses any cache write while letting existing waiters settle.
5. **`@netscript/sdk/cache` (`packages/sdk/src/cache/{mod,cache-query,kv-cache-store}.ts`):**
   - `CacheQuery` already provides `invalidate(queryKey)`, `invalidateQueries(queryKeyPrefix)`, `getCachedData`, `setCachedData`.
   - Debt record `sdk-in-process-transport-type-closure-451` / `sdk-stream-source-placement-2100` (`.llm/harness/debt/arch-debt.md:171-186`) forbids adding new immediate directories under `packages/sdk/src/` and advises against bloating over-cap barrels (`packages/sdk/src/cache/mod.ts` already has 35 exports).
   - Placing W4 cache invalidation at `packages/sdk/src/cache/db-invalidation.ts` exported on dedicated subpath `@netscript/sdk/cache/db-invalidation` (`<= 20` exports) respects BOTH constraints with zero debt growth.
   - Keeping `ioredis` out of the static import graph via a structural `RedisEvalPort` (`eval(script, numkeys, ...args)` + `get(key)` / `mget(...keys)`) keeps `@netscript/sdk` browser-clean while integrating natively with `ioredis` / Garnet in server runtimes and tests.
6. **`@netscript/plugin-streams-core` & `@netscript/plugin-streams`:**
   - `packages/plugin-streams-core/proxy.ts` exports `bindStreamProxy(endpoint, options)` (RFC 0009 revocable SSE proxy with `authorize`, `recheck`, `revocationSource`, `resolvePath`, `clientAuth`, `ReadableStream` SSE framing).
   - `packages/plugin-streams-core/src/sse/tcp-sse.ts` exports opt-in HTTP/1.1 `Deno.TcpConn` SSE (`createTcpSseFanoutHub`, `canUseTcpConnSseTransport`).
   - `packages/plugin-streams-core/src/domain/producer-contract-v1.ts` defines `StreamWriteOutcomeV1` (`'delivered' | 'rejected' | 'cancelled' | 'delivery-unknown'`) and `StreamWriteReceiptV1`.
   - `packages/plugin-streams-core/mod.ts` (64 exports) and `proxy.ts` (40 exports) are existing over-cap barrels. Exporting `bindCdcStreamProxy`, `createCdcStreamPublisher`, `CdcStreamDeliveryError`, and structural projection contracts on dedicated subpath `@netscript/plugin-streams-core/cdc` (`packages/plugin-streams-core/cdc.ts`, `<= 15` exports) avoids inflating any over-cap barrel and prevents circular dependencies onto `@netscript/database-drizzle-postgres`.
7. **`@netscript/plugin-workers-core` & `@netscript/plugin-triggers-core`:**
   - Existing enqueue/idempotency ports: `SchedulerPort.enqueue(message)` + `WorkerIdempotencyPort` (`packages/plugin-workers-core/src/ports/`) and `TriggerIngressPort` / `TriggerProcessorPort` + `TriggerIdempotencyPort` (`packages/plugin-triggers-core/src/ports/`).
   - W4 proves reactive trigger & worker dispatch through these existing ports keyed idempotently on `(event.pk, lsn)` within each projection; W5 attaches PostgreSQL `ns_workers` / `ns_triggers` stores.
8. **Census & Catalog Inventories:**
   - Adding `"@drizzle-team/minipg": "0.4.4"` and `"drizzle-pulse": "0.5.0"` to root `deno.json` `catalog` requires mirroring those 2 entries in `resources/examples/expo-streams/deno.json`, `packages/fresh/tests/type-fixtures/streamdb-consumer-deno.json`, and `packages/plugin-streams-core/tests/type-fixtures/producer-consumer-deno.json`, updating `expectedCatalogCount` (`57 → 59`) in `.llm/tools/docs/snippet-compiler_test.ts`, refreshing `deno.lock` + `packages/fresh-ui/deno.lock`, updating `docs/site/reference/{database-drizzle-postgres,sdk,plugin-streams-core}/index.md`, and regenerating carriers.
   - Workspace member count stays unchanged (`50` publishable members, `51` Doctrine paths).
