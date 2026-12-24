import { assertEquals } from '@std/assert';
import type { DbInstrumentation, DbQueryScope } from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { integer, pgSchema, varchar } from 'drizzle-orm/pg-core';
import { createGuardedDrizzleDatabase } from '../src/adapters/guarded-connection.ts';

const members = pgSchema('app').table('members', {
  id: integer('id').primaryKey(),
  name: varchar('name', { length: 64 }).notNull(),
});

/** Telemetry that keeps what the adapter hands over. */
function telemetry(names: boolean) {
  const seen: Array<readonly [name: string, scope: DbQueryScope]> = [];
  const value = {
    observe(name: string, scope: DbQueryScope, work: () => PromiseLike<unknown>) {
      seen.push([name, scope]);
      return work();
    },
    ...(names && {
      operation: (space: string, command: string, collection: string) =>
        [space, command, collection].join('/'),
    }),
  } as unknown as DbInstrumentation;
  return { seen, value };
}

const guard = {
  target: 'main',
  space: 'app',
  rlsActive: true,
  txDepth: 1,
  signal: new AbortController().signal,
  assertActive: () => {},
  runNested: () => Promise.reject(new Error('unused')),
};
const answer = () => Promise.resolve({ rows: [], fields: [], rowCount: 0, command: 'SELECT' });
const bound: Array<readonly [name: string, scope: DbQueryScope]> = [];
const client = {
  rawConnection: { query: answer, bulkInsert: answer, bulkUpdate: answer },
  runInstrumented(name: string, scope: DbQueryScope, work: () => Promise<unknown>) {
    bound.push([name, scope]);
    return work();
  },
} as unknown as Parameters<typeof createGuardedDrizzleDatabase>[0];
const statement = 'select "id" from "app"."members" where "app"."members"."name" = $1';
const scope = { rlsActive: true, txDepth: 1, statement, dialect: 'postgres' } as const;

Deno.test('the adapter hands the statement and its dialect to the telemetry', async () => {
  const { seen, value } = telemetry(true);
  const db = createGuardedDrizzleDatabase(client, { ...guard, telemetry: value });
  await db.select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  await db.execute(sql`call refresh()`);
  assertEquals(seen, [
    ['app/SELECT/members', scope],
    ['app/OTHER/app', { ...scope, statement: 'call refresh()' }],
  ]);
});

Deno.test('a query without a name has a span only when the telemetry can name it', async () => {
  const query = (options: object) =>
    createGuardedDrizzleDatabase(client, { ...guard, ...options })
      .select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  const { seen, value } = telemetry(false);
  await query({});
  await query({ telemetry: value });
  assertEquals(seen, []);
  await query({ telemetry: value, operationName: 'members.read' });
  assertEquals(seen, []);
  assertEquals(bound, [['members.read', scope]]);
  // Telemetry that names a query itself does not know the names of the project.
  const own = telemetry(true);
  await query({ telemetry: own.value, operationName: 'members.read' });
  assertEquals(own.seen, [['app/SELECT/members', scope]]);
  assertEquals(bound.length, 1);
});

Deno.test('several queries at once each have a span', async () => {
  const { seen, value } = telemetry(true);
  const db = createGuardedDrizzleDatabase(client, { ...guard, telemetry: value });
  const read = () => db.select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  await Promise.all([read(), read(), read()]);
  assertEquals(seen.length, 3);
});

Deno.test('a bulk call has a span without a statement', async () => {
  const { seen, value } = telemetry(true);
  const db = createGuardedDrizzleDatabase(client, { ...guard, telemetry: value });
  const { bulkInsert } = Reflect.get(db, '$client') as Record<
    'bulkInsert',
    (table: string, columns: object, rows: readonly unknown[]) => Promise<unknown>
  >;
  await bulkInsert('members', { name: 'text' }, [['Anna']]);
  assertEquals(seen, [['app/INSERT/members', { ...scope, statement: undefined }]]);
});
