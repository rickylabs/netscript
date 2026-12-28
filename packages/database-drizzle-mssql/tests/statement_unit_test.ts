import { assertEquals, assertRejects } from '@std/assert';
import {
  type DbInstrumentation,
  type DbQueryScope,
  instrument,
} from '@netscript/database-drizzle/telemetry';
import { DbError } from '@netscript/database/contracts';
import { eq, sql } from 'drizzle-orm';
import { int, mssqlSchema, varchar } from 'drizzle-orm/mssql-core';
import { createGuardedMssqlDatabase } from '../src/adapters/guarded-connection.ts';
import { createMssqlErrors } from '../src/domain/errors.ts';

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
  errors: createMssqlErrors('main'),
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

Deno.test('the span of a failed query has the error code that the caller gets', async () => {
  const codes: unknown[] = [];
  const span = {
    setAttribute: (_: string, code: unknown) => codes.push(code),
    recordException: ({ message }: { message: string }) => codes.push(message),
    setStatus() {},
    end() {},
  };
  const meter = {
    createHistogram: () => ({ record() {} }),
    createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
  };
  const read = { name: 'read', space: 'app', namespace: 'app', operation: 'SELECT' } as const;
  const telemetry = instrument({
    target: 'main',
    database: 'main',
    operations: [{ ...read, collection: 'members' }],
    meter: { getMeter: () => meter, forceFlush() {} } as never,
    tracer: { startSpan: () => span },
  });
  for (
    const [details, code] of [
      [{ code: 'EREQUEST', number: 2627 }, 'db.constraint.unique'],
      [{ code: 'EREQUEST', number: 1205 }, 'db.tx.deadlock_detected'],
      [{ code: 'ESOCKET' }, 'db.connection.unavailable'],
      [{ code: 'EREQUEST', originalError: { code: 'ESOCKET' } }, 'db.connection.unavailable'],
      [{ message: 'Connection is closed: mk7f3a' }, 'db.connection.unavailable'],
      [{ code: 'EREQUEST', number: 248 }, 'db.query.invalid_input'],
      [{ code: 'EREQUEST', number: 102 }, 'db.query.failed'],
    ] as const
  ) {
    for (const throws of [true, false]) {
      const query = () => {
        const error = Object.assign(new Error("near 'mk7f3a'"), details);
        if (throws) throw error;
        return Promise.reject(error);
      };
      const failing = { request: () => ({ ...request, query }) } as unknown as typeof client;
      const db = createGuardedMssqlDatabase(failing, {
        ...guard,
        telemetry,
        operationName: 'read',
      });
      const caught = await assertRejects(async () => await db.select().from(members), DbError);
      assertEquals(caught.code, code);
      assertEquals(codes.splice(0), [code, code]);
    }
  }
});
