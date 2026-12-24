import { assertEquals, assertRejects } from '@std/assert';
import type { DbInstrumentation, DbQueryScope } from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { int, mysqlTable, varchar } from 'drizzle-orm/mysql-core';
import { createGuardedMysqlDatabase } from '../src/adapters/guarded-connection.ts';

const members = mysqlTable('app__members', {
  id: int('id').primaryKey(),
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
  txDepth: 1,
  signal: new AbortController().signal,
  assertActive: () => {},
  runNested: () => Promise.reject(new Error('unused')),
};
const client = {
  rawConnection: {
    query: () => Promise.resolve([[], []]),
    execute: () => Promise.resolve([[], []]),
  },
  destroy: () => Promise.resolve(),
} as unknown as Parameters<typeof createGuardedMysqlDatabase>[0];
const statement = 'select `id` from `app__members` where `app__members`.`name` = ?';
const scope = { rlsActive: false, txDepth: 1, statement, dialect: 'mysql' } as const;

Deno.test('the adapter hands the statement and its dialect to the telemetry', async () => {
  const { seen, value } = telemetry(true);
  const db = createGuardedMysqlDatabase(client, { ...guard, telemetry: value });
  await db.select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  await db.execute(sql`call refresh()`);
  assertEquals(seen, [
    ['app/SELECT/app__members', scope],
    ['app/OTHER/app', { ...scope, statement: 'call refresh()' }],
  ]);
});

Deno.test('a query without a name has a span only when the telemetry can name it', async () => {
  const query = (options: object) =>
    createGuardedMysqlDatabase(client, { ...guard, ...options })
      .select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  const { seen, value } = telemetry(false);
  await query({});
  await query({ telemetry: value });
  assertEquals(seen, []);
  await query({ telemetry: value, operationName: 'members.read' });
  assertEquals(seen, [['members.read', scope]]);
  // Telemetry that names a query itself does not know the names of the project.
  const own = telemetry(true);
  await query({ telemetry: own.value, operationName: 'members.read' });
  assertEquals(own.seen.map(([name]) => name), ['app/SELECT/app__members']);
});

Deno.test('the telemetry gets the error code that the caller gets', async () => {
  const codes: unknown[] = [];
  const observe = (_: string, __: DbQueryScope, work: () => PromiseLike<unknown>) =>
    Promise.resolve(work()).catch((error) => {
      codes.push([error.code, error.message.includes('mk7f3a')]);
      throw error;
    });
  const telemetry = { operation: () => 'read', observe } as unknown as DbInstrumentation;
  for (
    const [driverError, code] of [
      [{ code: 'ER_DUP_ENTRY', errno: 1062 }, 'db.constraint.unique'],
      [{ code: 'ER_LOCK_DEADLOCK', errno: 1213 }, 'db.tx.deadlock_detected'],
    ] as const
  ) {
    const fail = () => Promise.reject(Object.assign(new Error("near 'mk7f3a'"), driverError));
    const failing = {
      rawConnection: { query: fail, execute: fail },
      destroy: () => Promise.resolve(),
    } as unknown as typeof client;
    const db = createGuardedMysqlDatabase(failing, { ...guard, telemetry });
    await assertRejects(async () => await db.select().from(members));
    assertEquals(codes.splice(0), [[code, false]]);
  }
});
