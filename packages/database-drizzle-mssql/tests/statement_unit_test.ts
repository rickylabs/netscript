import { assertEquals } from '@std/assert';
import type { DbInstrumentation, DbQueryScope } from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { int, mssqlSchema, varchar } from 'drizzle-orm/mssql-core';
import { createGuardedMssqlDatabase } from '../src/adapters/guarded-connection.ts';

const members = mssqlSchema('app').table('members', {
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
const request = {
  input: () => request,
  cancel: () => {},
  query: () => Promise.resolve({ recordset: [], rowsAffected: [0] }),
};
const client = { request: () => request } as unknown as Parameters<
  typeof createGuardedMssqlDatabase
>[0];
const statement = 'select [id] from [app].[members] where [app].[members].[name] = @par0';
const scope = { rlsActive: false, txDepth: 1, statement, dialect: 'mssql' } as const;

Deno.test('the adapter hands the statement and its dialect to the telemetry', async () => {
  const { seen, value } = telemetry(true);
  const db = createGuardedMssqlDatabase(client, { ...guard, telemetry: value });
  await db.select({ id: members.id }).from(members).where(eq(members.name, 'Anna'));
  await db.execute(sql`exec refresh`);
  assertEquals(seen, [
    ['app/SELECT/members', scope],
    ['app/OTHER/app', { ...scope, statement: 'exec refresh' }],
  ]);
});

Deno.test('a query without a name has a span only when the telemetry can name it', async () => {
  const query = (options: object) =>
    createGuardedMssqlDatabase(client, { ...guard, ...options })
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
  assertEquals(own.seen.map(([name]) => name), ['app/SELECT/members']);
});
