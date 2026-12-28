import { assertEquals, assertRejects } from '@std/assert';
import { trace } from '@opentelemetry/api';
import {
  databaseTelemetry,
  type DbInstrumentation,
  type DbQueryScope,
} from '@netscript/database-drizzle/telemetry';
import { DbError } from '@netscript/database/contracts';
import { eq, sql } from 'drizzle-orm';
import { integer, pgSchema, varchar } from 'drizzle-orm/pg-core';
import { createGuardedDrizzleDatabase } from '../src/adapters/guarded-connection.ts';
import { createPostgresErrors } from '../src/domain/errors.ts';
import { extractCollection } from '../src/domain/sql-meta.ts';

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
  errors: createPostgresErrors('main'),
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

Deno.test('the relation of a statement keeps the quoted name that an adopted table has', () => {
  const cases = [
    ['select "id" from "Customer" where "Customer"."id" = $1', 'Customer'],
    ['insert into "public"."order ""lines""" ("id") values (default)', 'order "lines"'],
    ['update "Order.Item" set "id" = $1', 'Order.Item'],
    ['delete from only_once', 'only_once'],
    ['select 1', 'app'],
  ];
  for (const [text, name] of cases) assertEquals(extractCollection(text, 'app', true), name);
  assertEquals(extractCollection('select * from "shop"."items"', 'shop'), 'items');
  assertEquals(extractCollection('select * from "shop"."order items"', 'shop'), 'order');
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

Deno.test('the span of a failed query has the error code that the caller gets', async () => {
  const codes: unknown[] = [];
  const span = {
    setAttribute: (_: string, code: unknown) => codes.push(code),
    recordException: ({ message }: { message: string }) => codes.push(message),
    setStatus() {},
    end() {},
  };
  trace.disable();
  trace.setGlobalTracerProvider({ getTracer: () => ({ startSpan: () => span }) } as never);
  const spaces = [{
    id: 'app',
    dialect: 'postgres',
    namespace: 'app',
    schema: { members },
  }] as const;
  const telemetry = databaseTelemetry({ target: 'main', spaces });
  const denied = "new row violates row-level security policy for 'mk7f3a'";
  for (
    const [error, code] of [
      [Object.assign(new Error('mk7f3a'), { code: '23505' }), 'db.constraint.unique'],
      [Object.assign(new Error(denied), { code: '42501' }), 'db.rls.denied'],
      [new Error('mk7f3a', { cause: { code: '23503' } }), 'db.constraint.foreign_key'],
      [new DOMException('mk7f3a', 'AbortError'), 'db.connection.timeout'],
      [Object.assign(new Error('mk7f3a'), { code: 'ECONNRESET' }), 'db.connection.unavailable'],
      [new Error('mk7f3a', { cause: { code: '08006' } }), 'db.connection.unavailable'],
      [new Error('Connection terminated by mk7f3a'), 'db.connection.unavailable'],
      [Object.assign(new Error('mk7f3a'), { code: '22003' }), 'db.query.invalid_input'],
      [Object.assign(new Error('mk7f3a'), { code: '22P02' }), 'db.query.invalid_input'],
      [Object.assign(new Error('mk7f3a'), { code: '42601' }), 'db.query.failed'],
      [Object.assign(new Error('mk7f3a'), { code: 'P0001' }), 'db.query.failed'],
    ] as const
  ) {
    for (const throws of [true, false]) {
      const query = () => {
        if (throws) throw error;
        return Promise.reject(error);
      };
      const failing = { ...client, rawConnection: { query } } as unknown as typeof client;
      const db = createGuardedDrizzleDatabase(failing, { ...guard, telemetry });
      const caught = await assertRejects(async () => await db.select().from(members), DbError);
      assertEquals(caught.code, code);
      assertEquals(codes.splice(0), [code, code]);
    }
  }
  trace.disable();
});
