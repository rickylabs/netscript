---
layout: layouts/base.vto
title: Extensions and views
description: PostgreSQL extension descriptors (pgvector, PostGIS, citext), custom SQLWrapper helpers, and cross-dialect Drizzle views.
templateEngine: [vento, md]
order: 4
---

# Extensions and views

NetScript declares PostgreSQL extensions and cross-dialect SQL views as typed descriptors so
migration validation, query helpers, and DTO schemas stay aligned without leaking DDL privileges
into runtime connections.

## PostgreSQL extension descriptors

`@netscript/database-drizzle` exports `pgExtension` for declaring custom PostgreSQL extensions, and
`@netscript/database-drizzle-postgres/extensions` ships pre-built descriptors and typed SQL
operators for `pgvector`, PostGIS, and `citext`:

| Descriptor | Import | Columns | Typed helpers | DTO codecs |
| --- | --- | --- | --- | --- |
| `pgVectorExtension(config)` | `@netscript/database-drizzle-postgres/extensions` | `vector`, `halfvec`, `sparsevec`, `bit` | `l2Distance`, `l1Distance`, `innerProduct`, `cosineDistance`, `hammingDistance`, `jaccardDistance`, `cosineSimilarity`, `l2Similarity` | `vector`, `sparsevec`, `bit` |
| `postgisExtension(config)` | `@netscript/database-drizzle-postgres/extensions` | `geometry` | `stSrid`, `stX`, `stY`, `stIntersects`, `stDWithin`, `stMakeEnvelope` | `point` |
| `citextExtension(config)` | `@netscript/database-drizzle-postgres/extensions` | `citext` | `eqIgnoreCase` | `text` |
| `pgExtension(name, options)` | `@netscript/database-drizzle` | Custom Drizzle columns | Custom `SQLWrapper` / `sql` helpers | Optional Zod schemas |

```ts
import { desc, sql } from 'drizzle-orm';
import { pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { pgExtension } from '@netscript/database-drizzle';
import {
  cosineSimilarity,
  pgVectorExtension,
} from '@netscript/database-drizzle-postgres/extensions';
import { z } from 'zod';

const vectorExt = pgVectorExtension({ schema: 'public' });

export const documents = pgTable('documents', {
  id: uuid('id').defaultRandom().primaryKey(),
  title: text('title').notNull(),
  embedding: vectorExt.columns.vector('embedding', { dimensions: 3 }),
});

export function similarityScore(queryVector: readonly number[]) {
  return cosineSimilarity(documents.embedding, queryVector);
}

export const trigramExt = pgExtension('pg_trgm', {
  schema: 'public',
  columns: {},
  helpers: {
    similarity: (column: { getSQL(): ReturnType<typeof sql> }, term: string) =>
      sql<number>`similarity(${column}, ${term})`,
  },
  dto: z.number(),
  kitFilter: ['pg_trgm'],
});

export const orderBySimilarity = (queryVector: readonly number[]) =>
  desc(similarityScore(queryVector));
```

- **No silent DDL (`generatesCreateExtension: false`):** Extension descriptors never emit automatic
  `CREATE EXTENSION` statements from application queries or unapproved migrations. Database
  administrators or approved `migration_owner` migrations install extensions explicitly, and
  `MigrationPort` verifies declared `ExtensionRequirement` entries before applying dependent
  migrations.
- **Failure behavior:** Applying a migration that declares an unapproved or missing extension fails
  closed before executing table DDL, returning a structured `DbError` pointing to the missing
  extension name and target schema.
- **Limits:** Extension descriptors are PostgreSQL-only. Attaching a PostgreSQL extension to a
  MySQL, SQL Server, SQLite, or Turso space fails validation with
  `DbError('db.capability.unsupported')`.

## Cross-dialect views

Wrap upstream Drizzle view builders (`pgView` and `pgMaterializedView` from `drizzle-orm/pg-core`,
`mysqlView` from `drizzle-orm/mysql-core`, `sqliteView` from `drizzle-orm/sqlite-core`, and
`mssqlView` from `drizzle-orm/mssql-core`) in `defineView` from `@netscript/database-drizzle` so
NetScript tracks view ownership, dependency ordering, and cache invalidation boundaries alongside
tables.

```ts
import { eq, sql } from 'drizzle-orm';
import { pgMaterializedView, pgTable, pgView, text, uuid } from 'drizzle-orm/pg-core';
import { defineView } from '@netscript/database-drizzle';
import { z } from 'zod';

export const members = pgTable('members', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: text('tenant_id').notNull(),
  status: text('status').notNull(),
});

const activeMembersQuery = pgView('active_members_v').as((qb) =>
  qb
    .select({ id: members.id, tenantId: members.tenantId })
    .from(members)
    .where(eq(members.status, 'active'))
);

const activeMemberDto = z.object({ id: z.string().uuid(), tenantId: z.string() });

export const activeMembersView = defineView(activeMembersQuery, {
  dto: activeMemberDto,
  sources: [{ space: 'app', table: 'members' }],
  scope: 'tenant',
  securityInvoker: true,
  tenantRead: true,
});

const tenantCountsQuery = pgMaterializedView('tenant_member_counts_mv').as((qb) =>
  qb
    .select({
      tenantId: members.tenantId,
      total: sql<number>`count(*)::int`.as('total'),
    })
    .from(members)
    .groupBy(members.tenantId)
);

const tenantCountDto = z.object({ tenantId: z.string(), total: z.number().int() });

export const tenantCountsView = defineView(tenantCountsQuery, {
  dto: tenantCountDto,
  sources: [{ space: 'app', table: 'members' }],
  scope: 'cross-tenant',
  materialized: { uniqueIndex: 'tenant_member_counts_mv_tenant_uidx' },
});
```

> [!WARNING]
> PostgreSQL does not enforce Row-Level Security on materialized views. Materialized views spanning
> multiple tenants must declare `scope: 'cross-tenant'` (never `tenantRead: true`), revoke `SELECT`
> from `tenant_runtime` and `netscript_app_tenant` (verified by `verifyRlsPrincipals`), and be read
> only through privileged `SystemDbCapability` or audited administrative paths.

## Materialized view refresh guarantees

On PostgreSQL, `@netscript/database-drizzle-postgres/realtime` exports
`ensureMaterializedViewWatermarkTable` and `createMaterializedViewRefresher` to keep materialized
views fresh without overlapping concurrent refreshes:

- **Coalesced concurrent refresh:** `createMaterializedViewRefresher` serializes
  `REFRESH MATERIALIZED VIEW CONCURRENTLY` per view name and coalesces burst triggers while a
  refresh is already in flight so slow refreshes never pile up duplicate full scans.
- **Watermark tracking:** Each completed refresh updates the watermark ledger initialized by
  `ensureMaterializedViewWatermarkTable`, allowing `@netscript/sdk/cache/db-invalidation` to fence
  stale cached reads until the refreshed view catches up to the committed LSN.
- **Defaults and requirements:** `REFRESH MATERIALIZED VIEW CONCURRENTLY` requires a `UNIQUE` index
  on the materialized view. Without one, PostgreSQL rejects the concurrent refresh and the
  refresher surfaces a typed failure rather than falling back to a table-locking refresh.
- **Failure behavior:** A failed refresh leaves the previous materialized view contents readable,
  keeps the watermark at the last completed LSN, and reports the error through the refresher's
  `onRefreshError` callback.
- **Operation and cost:** Attach `onRefreshStart`, `onPublished`, and `onRefreshError` callbacks on
  `createMaterializedViewRefresher` to record refresh duration and failures in your service
  telemetry, and check target wiring with `netscript db doctor`. Materialized views require extra
  disk storage and periodic refresh CPU proportional to view row count, and regular views add no
  storage while computing projections at query time.
- **Alternative:** For sub-second reactive client feeds or cross-service event fan-out, pair base
  tables with [Drizzle Realtime and SDK caching](/data-persistence/realtime-and-caching/) instead of
  polling a materialized view.
