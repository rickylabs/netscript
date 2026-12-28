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
import { createTestDatabase } from '../src/testing/mod.ts';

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
