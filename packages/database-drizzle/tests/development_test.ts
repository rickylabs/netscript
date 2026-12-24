import { assertEquals, assertFalse, assertRejects } from '@std/assert';
import type { DbSpaceDescriptor } from '../mod.ts';
import { trace } from '@opentelemetry/api';
import { eq, sql } from 'drizzle-orm';
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import * as sqliteAdapter from '@netscript/database-drizzle-sqlite';
import * as tursoAdapter from '@netscript/database-drizzle-turso';
import { developmentTelemetry } from '../src/telemetry/mod.ts';

const members = sqliteTable('app__members', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
});
const options = { schema: { members }, migrations: [], dependsOn: [] };
const engines = {
  sqlite(environment: string | undefined) {
    const app = sqliteAdapter.defineDbSpace('app', options);
    const telemetry = started(environment, app);
    const main = sqliteAdapter.sqlite({ connection: ':memory:', telemetry });
    return sqliteAdapter.defineDatabase({ targets: { main }, spaces: { main: [app] } }).connect();
  },
  turso(environment: string | undefined) {
    const app = tursoAdapter.defineDbSpace('app', options);
    const telemetry = started(environment, app);
    const main = tursoAdapter.turso({ connection: ':memory:', telemetry });
    return tursoAdapter.defineDatabase({ targets: { main }, spaces: { main: [app] } }).connect();
  },
};

function started(environment: string | undefined, space: DbSpaceDescriptor) {
  const before = Deno.env.get('NETSCRIPT_ENV');
  try {
    if (environment) Deno.env.set('NETSCRIPT_ENV', environment);
    else Deno.env.delete('NETSCRIPT_ENV');
    return developmentTelemetry({ target: 'main', spaces: [space] });
  } finally {
    if (before === undefined) Deno.env.delete('NETSCRIPT_ENV');
    else Deno.env.set('NETSCRIPT_ENV', before);
  }
}

interface Seen {
  readonly name: string;
  readonly text: unknown;
  readonly depth: unknown;
  readonly events: unknown[];
}

let spans: Seen[] = [];
// `getTracer` keeps its first tracer, so one recorder serves each test.
trace.setGlobalTracerProvider({
  getTracer: () => ({
    startSpan(name: string, options: { attributes: Record<string, unknown> }) {
      const events: unknown[] = [];
      const { 'db.query.text': text, 'netscript.db.tx_depth': depth } = options.attributes;
      spans.push({ name, text, depth, events });
      return {
        setAttribute: (key: string, value: unknown) => events.push([key, value]),
        recordException: (exception: unknown) => events.push(exception),
        setStatus: () => {},
        end: () => {},
      };
    },
  }),
} as never);

async function run(
  engine: keyof typeof engines,
  environment: string | undefined,
): Promise<readonly Seen[]> {
  spans = [];
  await using db = await engines[engine](environment);
  await db.spaces.app.execute(async (d) => {
    await d.run(sql`create table app__members (id integer primary key, name text not null)`);
    await d.insert(members).values({ id: 1, name: 'Anna' });
    await Promise.all([
      d.select().from(members).where(eq(members.name, 'Anna')),
      d.select({ id: members.id }).from(members).where(sql`name = 'Basel' /* Bern */`),
    ]);
    await d.transaction(async (tx) => {
      await tx.update(members).set({ name: 'Clara' }).where(eq(members.id, 1));
      await tx.transaction((inner) => inner.delete(members).where(sql`${members.name} = 'Dora'`));
    });
    await assertRejects(() => d.run(sql`insert into app__members (id, name) values (1, 'Emil')`));
    await d.run(sql`pragma user_version = 4711`);
  });
  return spans;
}

for (const engine of ['sqlite', 'turso'] as const) {
  Deno.test(`${engine}: a project sees its statements, in a transaction and on an error`, async () => {
    const spans = await run(engine, 'development');
    assertEquals(spans.map(({ name, text, depth }) => [name, text, depth]), [
      ['OTHER app', undefined, 0],
      ['INSERT app__members', 'insert into "app__members" ("id", "name") values (?, ?)', 0],
      [
        'SELECT app__members',
        'select "id", "name" from "app__members" where "app__members"."name" = ?',
        0,
      ],
      ['SELECT app__members', 'select "id" from "app__members" where name = ?', 0],
      [
        'UPDATE app__members',
        'update "app__members" set "name" = ? where "app__members"."id" = ?',
        0,
      ],
      ['DELETE app__members', 'delete from "app__members" where "app__members"."name" = ?', 1],
      ['INSERT app__members', 'insert into app__members (id, name) values (?, ?)', 0],
      ['OTHER app', undefined, 0],
    ]);
    assertEquals(spans[6].events.length, 2);
    for (const value of ['Anna', 'Basel', 'Bern', 'Clara', 'Dora', 'Emil', '4711']) {
      assertFalse(JSON.stringify(spans).includes(value), value);
    }
  });

  Deno.test(`${engine}: a project has no database spans outside development`, async () => {
    for (const environment of [undefined, 'production', 'staging']) {
      assertEquals(await run(engine, environment), []);
    }
  });
}
