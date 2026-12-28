/**
 * Live PostgreSQL proof that an adopted space works with the names an application gave its tables:
 * upper case, spaces and quotes in reads, writes, views, query hooks and spans.
 *
 * Active whenever `DRIZZLE_POSTGRES_URL` or `NETSCRIPT_TEST_POSTGRES_URL` is set.
 */
import { trace } from '@opentelemetry/api';
import { assert, assertEquals } from '@std/assert';
import { defineView } from '@netscript/database-drizzle';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { databaseTelemetry } from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { integer, pgTable, pgView, text } from 'drizzle-orm/pg-core';
import type { PostgresDatabase } from 'drizzle-orm/postgres';
import { defineDatabase, defineDbSpace, postgres, unwrapDrizzle } from '../mod.ts';
import { createNativePostgresPool } from '../src/adapters/postgres-pool.ts';
import type { PostgresClientPort } from '../src/ports/pool.ts';
import { runExportedSnapshotBackfill } from '../src/realtime/cdc-snapshot.ts';
import {
  type CdcProjectedChange,
  createMaterializedViewRefresher,
  defineCdcStreamProjection,
  ensureMaterializedViewWatermarkTable,
} from '../src/realtime/mod.ts';
import { verifyRlsPrincipals } from '../src/rls/mod.ts';
import { createTestDatabase, provisionTestPrincipals } from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';

const customer = pgTable('Customer', {
  id: integer('customerId').primaryKey(),
  name: text('Full Name').notNull(),
});
const quoted = pgTable('order "lines"', {
  id: integer().primaryKey(),
  customerId: integer('customerId').notNull().references(() => customer.id),
});
const named = pgView('Named Customer', { name: text('Full Name') }).existing();
const space = defineDbSpace('public', {
  schema: { customer, quoted, named },
  adoptPublic: true,
  views: [
    defineView(named, {
      dto: {},
      scope: 'public',
      existing: true,
      securityInvoker: true,
      sources: [{ space: 'public', table: 'Customer' }],
    }),
  ],
});

Deno.test({
  name: 'an adopted space reads and writes tables with any name, and hooks and spans show it',
  ignore: !adminUrl,
  async fn() {
    const spans: string[] = [];
    trace.setGlobalTracerProvider(
      {
        getTracer: () => ({
          startSpan(_name: string, options: { attributes: Record<string, unknown> }) {
            const { attributes } = options;
            spans.push(`${attributes['db.operation.name']} ${attributes['db.collection.name']}`);
            return {
              setAttribute() {},
              setAttributes() {},
              recordException() {},
              setStatus() {},
              end() {},
              addEvent() {},
              isRecording: () => true,
              spanContext: () => ({
                traceId: '1'.repeat(32),
                spanId: '1'.repeat(16),
                traceFlags: 1,
              }),
            };
          },
        }),
      } as unknown as Parameters<typeof trace.setGlobalTracerProvider>[0],
    );
    const seen: string[] = [];
    const hooks = createDbHooks([{
      name: 'names',
      query: {
        beforeQuery({ operation, collection, adopted }) {
          assertEquals(adopted, true);
          seen.push(`${operation} ${collection}`);
        },
      },
    }]);
    const testDb = await createTestDatabase({ adminUrl });
    const db = await defineDatabase({
      targets: {
        main: postgres({
          connection: testDb.url,
          max: 2,
          hooks,
          telemetry: databaseTelemetry({ target: 'main', spaces: [space] }),
        }),
      },
      spaces: { main: [space] },
    }).connect();
    const handle = db.spaces.public;
    const each = async (work: (d: PostgresDatabase) => Promise<unknown>) => {
      await handle.execute(work);
      await db.transaction((tx) => work(unwrapDrizzle(db, space, tx)));
      await handle.parallel(work);
    };
    try {
      await handle.execute(async (d) => {
        await d.execute(sql`CREATE TABLE ${customer} (
          "customerId" integer PRIMARY KEY, "Full Name" text NOT NULL)`);
        await d.execute(sql`CREATE TABLE ${quoted} (
          "id" integer PRIMARY KEY, "customerId" integer NOT NULL REFERENCES ${customer})`);
        await d.execute(
          sql`CREATE VIEW ${named} WITH (security_invoker = true)
              AS SELECT "Full Name" FROM ${customer}`,
        );
      });
      seen.length = 0;
      spans.length = 0;

      let id = 0;
      await each(async (d) => {
        id++;
        await d.insert(customer).values({ id, name: 'Ada' });
        await d.insert(quoted).values({ id, customerId: id });
        await d.update(customer).set({ name: `Ada ${id}` }).where(eq(customer.id, id));
        const rows = await d.select().from(quoted)
          .innerJoin(customer, eq(customer.id, quoted.customerId)).where(eq(quoted.id, id));
        assertEquals(rows[0]?.Customer.name, `Ada ${id}`);
        assertEquals((await d.select().from(named)).length, id);
        await d.delete(quoted).where(eq(quoted.id, id));
      });
      const once = [
        'INSERT Customer',
        'INSERT order "lines"',
        'UPDATE Customer',
        'SELECT order "lines"',
        'SELECT Named Customer',
        'DELETE order "lines"',
      ];
      assertEquals(seen, [...once, ...once, ...once]);
      assertEquals(spans, seen);

      seen.length = 0;
      const prepared = handle.prepare((d) =>
        d.select().from(customer).where(eq(customer.id, sql.placeholder('id'))).prepare('one')
      );
      assertEquals((await prepared.execute({ id: 2 })).length, 1);
      assert(seen.includes('SELECT Customer'));
    } finally {
      await db.close();
      await testDb.drop();
      trace.disable();
    }
  },
});

/** Give a new database with the tables of an application to a test. */
async function withTables(
  work: (url: string, client: PostgresClientPort) => Promise<void>,
): Promise<void> {
  await using database = await createTestDatabase({ adminUrl });
  const pool = createNativePostgresPool({ target: 'main', url: database.url, max: 1 });
  try {
    await pool.outsideTransaction(async (client) => {
      for (
        const statement of [
          `CREATE TABLE "User" ("userId" int, "tenantId" text, "Full ""Name""" text,
                                PRIMARY KEY ("tenantId", "userId"))`,
          `INSERT INTO "User" VALUES (2, 'a', 'Bo'), (1, 'a', 'Ada')`,
          `CREATE MATERIALIZED VIEW "Total" AS
            SELECT "tenantId", count(*)::int AS "userCount" FROM "User" GROUP BY 1`,
          `CREATE UNIQUE INDEX "Total key" ON "Total" ("tenantId")`,
        ]
      ) await client.query(statement);
      await work(database.url, client);
    });
  } finally {
    await pool.end();
  }
}

Deno.test({
  name: 'a projection reads the first rows of an adopted table with any name',
  ignore: !adminUrl,
  fn: () =>
    withTables(async (url, client) => {
      const projection = defineCdcStreamProjection({
        space: 'public',
        name: 'users',
        tables: [{ table: 'User', pkColumns: ['tenantId', 'userId'], tenantColumn: 'tenantId' }],
        fields: ['userId', 'Full "Name"'],
        routingKey: (row) => `tenant:${row.tenantId}`,
      });
      const changes: CdcProjectedChange[] = [];
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const { rows: [{ snapshot }] } = await client.query<{ snapshot: string }>(
        'SELECT pg_export_snapshot() AS snapshot',
      );
      await runExportedSnapshotBackfill({
        url,
        target: 'main',
        snapshot,
        streamStartLsn: '0/1',
        sourceGenerationId: 'first',
        projection,
        signal: new AbortController().signal,
        handlers: {
          deliver(commit) {
            changes.push(...commit.changes.map(({ payload }) => payload as CdcProjectedChange));
            return Promise.resolve();
          },
        } as Parameters<typeof runExportedSnapshotBackfill>[0]['handlers'],
      });
      await client.query('ROLLBACK');
      assertEquals(changes.map(({ streamKey, pk, row }) => [streamKey, pk, row]), [
        ['tenant:a', 'a:1', { userId: 1, 'Full "Name"': 'Ada' }],
        ['tenant:a', 'a:2', { userId: 2, 'Full "Name"': 'Bo' }],
      ]);
    }),
});

Deno.test({
  name: 'a refresher updates an adopted materialized view with any name',
  ignore: !adminUrl,
  fn: () =>
    withTables(async (url, client) => {
      const options = { target: 'main', space: 'public', connection: url };
      await ensureMaterializedViewWatermarkTable(options);
      await using refresher = createMaterializedViewRefresher({
        ...options,
        view: 'Total',
        descriptor: { scope: 'cross-tenant', materialized: { uniqueIndex: 'Total key' } },
        debounceMs: 60_000,
      });
      await client.query(`INSERT INTO "User" VALUES (3, 'a', 'Cy')`);
      await refresher.markDirty('0/1');
      assertEquals((await refresher.refreshNow()).refreshed, true);
      const { rows } = await client.query('SELECT "userCount" FROM "Total"');
      assertEquals(rows, [{ userCount: 3 }]);
    }),
});

Deno.test({
  name: 'the check of the row security accepts adopted tables and views with any name',
  ignore: !adminUrl,
  fn: () =>
    withTables(async (url, client) => {
      const schema = 'public';
      await client.query(`CREATE VIEW "Named User" AS SELECT "Full ""Name""" FROM "User"`);
      await using principals = await provisionTestPrincipals({
        adminUrl: url,
        schemas: [schema],
        rlsTables: [{ schema, table: 'User' }],
        tableGrants: [{ schema, table: 'User', privileges: ['SELECT'] }],
      });
      const { tenantRuntimeRole, tenantRole } = principals;
      await client.query(`GRANT SELECT ON "Total" TO "${tenantRole}"`);
      const { violations } = await verifyRlsPrincipals(client, {
        target: 'main',
        tenantRuntimeRole,
        rlsTables: [{ schema, table: 'User' }],
        views: [{ schema, view: 'Named User' }],
        crossTenantMaterializedViews: [{ schema, view: 'Total' }],
        throwOnFailure: false,
      });
      assertEquals(violations, [
        'rls_table:public.User:missing_tenant_policy',
        'view:public.Named User:missing_security_invoker',
        'matview:public.Total:tenant_select_granted',
      ]);
    }),
});
