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

- **`verifyCdcPrerequisites`:** Checks `wal_level = logical`, replication slot/sender headroom,
  publication readiness, and `replication_reader` login privileges before starting replication.
- **`defineCdcStreamProjection`:** Declares which tables, primary-key columns (including composite
  multi-tenant keys such as `['tenant_id', 'id']`), projected fields, and routing keys cross the
  CDC boundary.
- **`createPostgresCdcPort`:** Consumes the PostgreSQL logical replication slot, attaches
  deterministic `(event.pk, lsn)` idempotency keys via `makeRealtimeIdempotencyKey`, and advances
  `confirmed_flush_lsn` strictly after every downstream sink acknowledges durable delivery.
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
  name: 'members-live',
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
  (`pull: false`) and bridges database changes inside the server process.
- **Composite primary keys refused:** `defineRealtimeQueries` enforces single-column primary-key
  tables and throws `DbError('db.capability.unsupported')` on composite primary keys. Multi-tenant
  tables with composite keys (`['tenant_id', 'id']`) must use `defineCdcStreamProjection` and
  `createPostgresCdcPort`.

## SDK server cache invalidation (`@netscript/sdk/cache/db-invalidation`)

`@netscript/sdk/cache/db-invalidation` pairs committed WAL LSN watermarks with Garnet/Redis
generation counters and a durable `Deno.openKv` pending journal so cached server reads never serve
stale rows after a commit:

| Symbol | Purpose |
| --- | --- |
| `defineDbCacheRegistry` | Maps database spaces and entities to `tenant`, `public`, or `cross-tenant` cache scopes. |
| `createRedisDbCacheGenerationStore` | Runs an atomic Garnet/Redis Lua script that advances the generation counter only when the incoming LSN watermark is strictly monotonic (`encodeMonotonicWatermark`, `compareWatermarks`). |
| `createMemoryDbCacheGenerationStore` | In-memory generation store for unit tests and single-process local development. |
| `createDbCacheCoordinator` | Records committed changes in a durable `Deno.openKv` pending journal before updating Garnet, replays pending entries after transient cache outages, and derives versioned cache keys (`buildDbCachePrefix`, `buildDbCacheQueryKey`). |

Combine the versioned cache key with `@netscript/kv/singleflight` so concurrent readers during an
invalidation coalesce onto one authorized database query while keeping tenant scopes isolated.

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
or cookie credentials, maps the verified principal to its tenant routing key, and re-checks
authorization grants so revoked sessions terminate immediately instead of draining another tenant's
events.

## Guarantees, failure behavior, defaults, cost, and alternatives

- **Delivery guarantees:** Every registered sink in `createCdcFanoutDeliverer` must return
  `{ status: 'delivered' }` before `createPostgresCdcPort` acknowledges the WAL LSN. Any
  `'rejected'`, `'cancelled'`, `'delivery-unknown'` response or thrown error leaves
  `confirmed_flush_lsn` unchanged so PostgreSQL redelivers the commit on reconnect.
- **Idempotency:** Downstream sinks deduplicate replayed commits with
  `makeRealtimeIdempotencyKey` (`(event.pk, lsn)`), guaranteeing zero duplicate durable side effects
  across crashes or slot reconnects.
- **Failure behavior:** If Garnet is temporarily unreachable, `createDbCacheCoordinator` retains
  the commit watermark in `Deno.openKv`, marks the affected prefix dirty so readers bypass stale
  cache entries for live authorized reads, and drains the pending journal once Garnet recovers.
- **Limits:** `DbCdcPort` and `createEmbeddedRealtime` require PostgreSQL configured with
  `wal_level = logical` and a dedicated `replication_reader` principal. Calling CDC helpers on
  MySQL, SQL Server, SQLite, or Turso fails closed with `DbError('db.capability.unsupported')`.
- **Operation:** Run `verifyCdcPrerequisites` at startup, inspect replication slot lag in PostgreSQL
  (`pg_replication_slots`), and monitor sink latency and error counts through OpenTelemetry spans
  and `analyze_db_bottlenecks`.
- **Cost:** Logical replication holds WAL segments on disk until `confirmed_flush_lsn` advances;
  alert on prolonged slot lag so a permanently stopped consumer does not exhaust WAL disk space.
- **Alternative:** On MySQL, SQL Server, SQLite, or Turso, publish domain events through the
  transactional outbox (`@netscript/database/commands/postgres` or application outbox tables) and
  `@netscript/plugin-streams` instead of logical WAL CDC.
