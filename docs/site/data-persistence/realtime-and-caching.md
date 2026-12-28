---
layout: layouts/base.vto
title: Drizzle Realtime and SDK caching
description: PostgreSQL logical WAL DbCdcPort, embedded realtime, ack-gated fan-out, Garnet LSN cache invalidation, and Durable Streams CDC proxies.
templateEngine: [vento, md]
order: 5
---

# Drizzle Realtime and SDK caching

NetScript streams committed PostgreSQL changes directly from logical WAL replication into durable
sinks, SDK server cache invalidation, and revocable SSE streams without dual-writes in application
handlers.

## Logical WAL CDC (`DbCdcPort`) and durable fan-out

`@netscript/database/ports` defines `DbCdcPort`, implemented for PostgreSQL in
`@netscript/database-drizzle-postgres/realtime`:

- **`verifyCdcPrerequisites`:** Checks `wal_level = logical`, `max_replication_slots >= 1`,
  `max_wal_senders >= 1`, publication existence and table membership, `REPLICA IDENTITY` coverage of
  the tenant column on tenant-scoped tables, `pg_catalog.has_table_privilege(c.oid, 'SELECT')` and
  `pg_catalog.row_security_active(c.oid)` on each subscribed table when `initialSnapshot` is `true`
  (rejecting missing `SELECT` with `DbError('db.policy.denied')` and active RLS with
  `DbError('db.rls.snapshot_filtered')`), and a live logical replication `IDENTIFY_SYSTEM` handshake
  on the supplied connection before starting replication.
- **`defineCdcStreamProjection`:** Declares which tables, primary-key columns (including composite
  multi-tenant keys such as `['tenant_id', 'id']`), projected fields, and routing keys cross the
  CDC boundary.
- **`createPostgresCdcPort`:** Consumes the PostgreSQL logical replication slot, executes
  `SET LOCAL row_security = off` during exported-snapshot backfills so RLS-filtered reads fail
  closed with `DbError('db.rls.snapshot_filtered')`, attempts to drop incomplete backfill slots
  before failing or stopping (emitting an `onWarning` if cleanup cannot reach PostgreSQL or if a
  restart without `after` resumes an existing slot), attaches deterministic `(event.pk, lsn)`
  idempotency keys via `makeRealtimeIdempotencyKey`, and advances `confirmed_flush_lsn` strictly
  after every downstream sink acknowledges durable delivery.
- **`createCdcFanoutDeliverer`:** Composes multiple `CdcDurableSink` targets (cache invalidation,
  materialized view refresh, Durable Streams publishing, worker enqueue, or trigger dispatch) into
  one all-or-nothing delivery boundary.

```ts
import {
  createCdcFanoutDeliverer,
  createPostgresCdcPort,
  defineCdcStreamProjection,
} from '@netscript/database-drizzle-postgres/realtime';
import {
  type CdcStreamPublisherOptions,
  createCdcStreamPublisher,
} from '@netscript/plugin-streams-core/cdc';

export const membersProjection = defineCdcStreamProjection({
  space: 'app',
  name: 'members_live',
  tables: [
    {
      table: 'members',
      pkColumns: ['tenant_id', 'id'],
      tenantColumn: 'tenant_id',
    },
  ],
  fields: ['id', 'tenant_id', 'status'],
  routingKey: (row) => `tenant:${String(row.tenant_id ?? '')}:members`,
});

export async function startCdcRuntime(
  connection: string,
  resolveProducer: CdcStreamPublisherOptions['resolveProducer'],
) {
  const publisher = createCdcStreamPublisher({
    projection: membersProjection,
    resolveProducer,
  });

  const deliverer = createCdcFanoutDeliverer({
    target: 'main',
    sinks: [
      {
        name: 'durable-streams',
        deliver: (commit) => publisher.deliver(commit),
      },
    ],
  });

  const cdc = createPostgresCdcPort({
    target: 'main',
    connection,
    projections: [membersProjection],
  });

  return await cdc.start(
    {
      target: 'main',
      subscriptionId: membersProjection.slotName,
      spaceIds: ['app'],
    },
    deliverer,
  );
}
```

## Embedded realtime and single-PK limits

For single-process reactive reads over single-column primary-key tables,
`@netscript/database-drizzle-postgres/realtime` exports `defineRealtimeQueries` and
`createEmbeddedRealtime` backed by `drizzle-pulse/embedded`.

- **No HTTP polling surface:** `createEmbeddedRealtime` runs strictly in embedded mode
  (`pull: false`) and bridges database changes inside the server process. During `start()`, it checks
  `pg_catalog.has_table_privilege(c.oid, 'SELECT')` and `pg_catalog.row_security_active(c.oid)` on
  every configured table, rejecting missing `SELECT` with `DbError('db.policy.denied')` and
  RLS-active roles with `DbError('db.rls.snapshot_filtered')`.
- **Composite primary keys refused:** `defineRealtimeQueries` enforces single-column primary-key
  tables and throws `DbError('db.capability.unsupported')` on composite primary keys. Multi-tenant
  tables with composite keys (`['tenant_id', 'id']`) must use `defineCdcStreamProjection` and
  `createPostgresCdcPort`.

## SDK server cache invalidation (`@netscript/sdk/cache/db-invalidation`)

`@netscript/sdk/cache/db-invalidation` pairs committed WAL LSN watermarks with Garnet/Redis
generation counters so cached server reads advance to a new generation after a commit:

| Symbol | Purpose |
| --- | --- |
| `defineDbCacheRegistry` | Maps database spaces and entities to `tenant`, `public`, or `cross-tenant` cache scopes. |
| `createRedisDbCacheGenerationStore` | Runs an atomic Garnet/Redis Lua script that advances the generation counter only when the incoming LSN watermark is strictly monotonic (`encodeMonotonicWatermark`, `compareWatermarks`). |
| `createMemoryDbCacheGenerationStore` | In-memory generation store for unit tests and single-process local development. |
| `createDbCacheCoordinator` | Advances `generationStore` on committed changes, derives versioned cache keys (`buildDbCachePrefix`, `buildDbCacheQueryKey`), and accepts an optional caller-supplied `pendingStore` (`PendingInvalidationStorePort`, for example backed by `Deno.openKv`) to queue failed invalidations and drain them via `flushPending()`. |

Combine the versioned cache key with `@netscript/kv/singleflight` so concurrent readers during an
invalidation coalesce onto one authorized database query while keeping tenant scopes isolated.
Without a `pendingStore`, an `applyCommit` failure when advancing `generationStore` rejects
immediately so the caller can retry or hold WAL acknowledgement.

```ts
import {
  buildDbCachePrefix,
  buildDbCacheQueryKey,
  createDbCacheCoordinator,
  createMemoryDbCacheGenerationStore,
  defineDbCacheRegistry,
} from '@netscript/sdk/cache/db-invalidation';

export const cacheRegistry = defineDbCacheRegistry([
  {
    target: 'main',
    space: 'app',
    entity: 'members',
    scope: 'tenant',
  },
]);

export function createCacheRuntime() {
  const generationStore = createMemoryDbCacheGenerationStore();
  const coordinator = createDbCacheCoordinator({
    registry: cacheRegistry,
    generationStore,
  });

  const prefix = buildDbCachePrefix({
    target: 'main',
    space: 'app',
    entity: 'members',
    scope: 'tenant',
    tenantId: 'tenant-acme',
  });
  const key = buildDbCacheQueryKey({
    prefix,
    generation: 1,
    queryKey: ['members', 'list'],
  });

  return { coordinator, key };
}
```

## Revocable SSE stream proxies (`@netscript/plugin-streams-core/cdc`)

Expose CDC projections to browsers or external subscribers through `bindCdcStreamProxy` from
`@netscript/plugin-streams-core/cdc`. The proxy authenticates every subscriber request with bearer
or cookie credentials, maps the verified principal to its tenant routing key, and runs `recheck` on
post-subscribe, pre-delivery, expiry, and idle intervals. Wire a `revocationSource` to terminate
active streams immediately when a session or grant is revoked instead of waiting for the next
re-check interval.

## Guarantees, failure behavior, defaults, cost, and alternatives

- **Delivery guarantees:** Every registered sink in `createCdcFanoutDeliverer` must return
  `{ status: 'delivered' }` before `createPostgresCdcPort` acknowledges the WAL LSN. Any
  `'rejected'`, `'cancelled'`, `'delivery-unknown'` response or thrown error leaves
  `confirmed_flush_lsn` unchanged so PostgreSQL redelivers the commit on reconnect.
- **Idempotency:** Downstream sinks that persist and deduplicate on `makeRealtimeIdempotencyKey`
  (`(event.pk, lsn)`) avoid duplicate durable side effects across crashes or slot reconnects.
- **Failure behavior:** If `generationStore.advance` fails during a transient Garnet outage and a
  caller-supplied `pendingStore` is configured on `createDbCacheCoordinator`, the coordinator
  enqueues the pending watermark, marks the affected prefix dirty so reads bypass stale cache
  entries until drained, and replays queued entries when the caller invokes `flushPending()`. When
  `pendingStore` is omitted, `applyCommit` rejects directly so upstream CDC delivery retries without
  advancing WAL acknowledgement.
- **Limits:** `DbCdcPort` and `createEmbeddedRealtime` require PostgreSQL configured with
  `wal_level = logical` and a dedicated `replication_reader` principal holding `REPLICATION` (or
  `rds_replication` membership on AWS RDS) plus `SELECT` on published tables. Run
  `netscript db migrate` after creating or altering a PostgreSQL publication so
  `replication_reader` receives `SELECT` on newly published tables. Projections with
  `initialSnapshot: true` on RLS-enabled tables also require `BYPASSRLS` on `replication_reader`
  (set `initialSnapshot: false` for WAL-only streaming without an initial snapshot). After a hard
  process crash (`SIGKILL`) or failed cleanup during an initial backfill, drop the incomplete slot
  once with `SELECT pg_drop_replication_slot('ns_<space>_<name>')` before restarting so the
  snapshot runs again. Calling CDC helpers on MySQL, SQL Server, SQLite, or Turso fails closed with
  `DbError('db.capability.unsupported')`.
- **Operation:** Run `verifyCdcPrerequisites` at startup, inspect replication slot lag in PostgreSQL
  (`pg_replication_slots`), and monitor sink latency and error counts through OpenTelemetry spans
  and `analyze_db_bottlenecks`.
- **Cost:** Logical replication holds WAL segments on disk until `confirmed_flush_lsn` advances;
  alert on prolonged slot lag so a permanently stopped consumer does not exhaust WAL disk space.
- **Alternative:** On MySQL, SQL Server, SQLite, or Turso, publish domain events through an
  application-owned transactional outbox table and `@netscript/plugin-streams` instead of logical
  WAL CDC (PostgreSQL workloads can also use `@netscript/database/commands/postgres`).
