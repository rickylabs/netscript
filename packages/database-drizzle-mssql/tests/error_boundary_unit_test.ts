import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createDbHooks, type DbHooks } from '@netscript/database-drizzle/hooks';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { int, mssqlSchema } from 'drizzle-orm/mssql-core';
import type mssqlDriver from 'mssql';
import { Readable } from 'node:stream';
import { defineDbSpace, mssql, unwrapDrizzle } from '../mod.ts';
import { createGuardedMssqlDatabase } from '../src/adapters/guarded-connection.ts';
import { adaptMssqlTransaction } from '../src/adapters/mssql-pool.ts';
import { buildMssqlDatabaseDefinition } from '../src/application/database.ts';
import { createMssqlErrors } from '../src/domain/errors.ts';

const PRIVATE_TEXT = 'private-text-of-the-server';
const items = mssqlSchema('orders').table('items', { id: int('id').primaryKey() });
const space = defineDbSpace('orders', { schema: { items } });

/** The adapter with its real transaction port on a driver that follows `script`. */
async function connect(script: (sql: string) => unknown, hooks?: DbHooks) {
  const sent: string[] = [];
  let retired = 0;
  async function send(text: string) {
    sent.push(text);
    await script(text);
    return { recordset: [{ id: 1 }], rowsAffected: [1] };
  }
  const request = () => {
    let streamed = '';
    const value = {
      stream: false,
      input: () => value,
      cancel() {},
      batch: send,
      query(text: string): Promise<unknown> {
        streamed = text;
        return value.stream ? Promise.resolve() : send(text);
      },
      toReadableStream: () =>
        Readable.from((async function* () {
          yield { id: 1 };
          await script(streamed);
        })()),
    };
    return value;
  };
  const errors = createMssqlErrors('main');
  const transaction = {
    request,
    commit: () => send('COMMIT'),
    rollback: () => send('ROLLBACK'),
    _acquiredConnection: { close: () => void retired++ },
  } as unknown as mssqlDriver.Transaction;
  const db = await buildMssqlDatabaseDefinition(
    {
      targets: {
        main: mssql({
          connection: 'Server=127.0.0.1,1433;Database=app;User ID=app;Password=app',
          hooks,
        }),
      },
      spaces: { main: [space] },
    },
    {
      createPool: () => ({
        rawPool: { request },
        closed: false,
        ensureConnected: () => Promise.resolve(),
        query: () => Promise.resolve([]),
        beginTransaction: () => Promise.resolve(adaptMssqlTransaction(transaction, 'main', errors)),
        close: () => Promise.resolve(),
      }),
      createGuardedDb: createGuardedMssqlDatabase,
    },
  ).connect();
  return { db, sent, retired: () => retired };
}

/** An error as SQL Server answers it. */
function refusal(number: number, severity = 16): Error {
  return Object.assign(new Error(PRIVATE_TEXT), {
    name: 'RequestError',
    code: 'EREQUEST',
    number,
    class: severity,
  });
}

function assertSanitized(error: unknown): asserts error is DbError {
  assert(error instanceof DbError);
  assertEquals(error.cause, undefined);
  assertEquals(error.message, error.code);
  assert(!Deno.inspect(error, { showHidden: true }).includes(PRIVATE_TEXT));
}

Deno.test('an error of the application stays the same object', async () => {
  const { db } = await connect(() => {});
  const reasons = [
    Object.assign(new Error('Connection lost: out of stock'), { number: 2627 }),
    Object.assign(new Error('Failed query: of the application'), { name: 'DrizzleQueryError' }),
    new DrizzleQueryError('select 1', [], new Error('of the application')),
    'text',
    undefined,
  ];
  const paths: Array<(reason: unknown) => Promise<unknown>> = [
    (reason) => db.transaction(() => Promise.reject(reason)),
    (reason) => db.transaction(() => db.transaction(() => Promise.reject(reason))),
    (reason) => db.spaces.orders.execute(() => Promise.reject(reason)),
    (reason) => db.spaces.orders.execute((d) => d.transaction(() => Promise.reject(reason))),
  ];
  for (const reason of reasons) {
    for (const path of paths) {
      const caught = await path(reason).then(() => 'resolved', (error) => ({ error }));
      assertStrictEquals((caught as { error: unknown }).error, reason);
    }
  }
});

Deno.test('an error that a query policy throws reaches the caller as the same object', async () => {
  const denied = new Error('no delete without a condition');
  for (const phase of ['beforeQuery', 'afterQuery'] as const) {
    const deny = () => {
      throw denied;
    };
    const { db } = await connect(
      () => {},
      createDbHooks([{ name: 'p', query: { [phase]: deny } }]),
    );
    const read = () => db.spaces.orders.execute((d) => d.select().from(items));
    assertStrictEquals(await assertRejects(read), denied);
  }
});

Deno.test('a driver error becomes one sanitized error on each path', async () => {
  let failing = 'items';
  const { db } = await connect((text) => {
    if (text.includes(failing)) throw refusal(2627);
  });
  const paths: Array<readonly [failing: string, run: () => Promise<unknown>]> = [
    ['items', () => db.spaces.orders.execute((d) => d.select().from(items))],
    ['items', () => db.spaces.orders.execute((d) => d.execute(sql`select * from orders.items`))],
    ['SAVE TRANSACTION', () => db.transaction(() => db.transaction(() => Promise.resolve(1)))],
  ];
  for (const [statement, run] of paths) {
    failing = statement;
    const error = await assertRejects(run);
    assertSanitized(error);
    assertEquals(error.code, 'db.constraint.unique');
  }

  const caught: unknown[] = [];
  const keep = (error: unknown) => {
    caught.push(error);
    throw error;
  };
  failing = 'items';
  caught.push(
    await assertRejects(() =>
      db.transaction(() =>
        db.transaction((nested) =>
          unwrapDrizzle(db, space, nested).select().from(items).catch(keep)
        ).catch(keep)
      )
    ),
  );
  assertEquals(caught.length, 3);
  assertSanitized(caught[0]);
  assert(caught.every((error) => error === caught[0]));
});

Deno.test('an iterator reports a driver error of a later row like a query', async () => {
  const { db } = await connect((text) => {
    if (text.includes('items')) throw refusal(1205, 13);
  });
  const rows: unknown[] = [];
  let caught: unknown;
  const error = await assertRejects(() =>
    db.transaction(async (tx) => {
      const found = await unwrapDrizzle(db, space, tx).select().from(items).prepare().iterator();
      try {
        for await (const row of found) rows.push(row);
      } catch (reason) {
        caught = reason;
        throw reason;
      }
    })
  );
  assertEquals(rows.length, 1);
  assertSanitized(error);
  assertEquals(error.code, 'db.tx.deadlock_detected');
  assertStrictEquals(caught, error);
});

Deno.test('the answer to COMMIT decides about the result, and the class of the error does not', async () => {
  const lost = Object.assign(new Error(PRIVATE_TEXT), { code: 'ESOCKET' });
  const cases: Array<readonly [answer: Error, code: string, seen: string[], retired: number]> = [
    [refusal(1222), 'db.connection.timeout', ['afterRollback'], 1],
    [refusal(3960), 'db.tx.serialization_failure', ['afterRollback'], 1],
    [refusal(50000), 'db.query.failed', ['afterRollback'], 1],
    [lost, 'db.tx.unknown_commit_outcome', [], 1],
    [Object.assign(new Error('late'), { code: 'ETIMEOUT' }), 'db.tx.unknown_commit_outcome', [], 1],
    [refusal(596, 21), 'db.tx.unknown_commit_outcome', [], 1],
    // The driver keeps a COMMIT back while another statement runs, and the adapter rolls back.
    [
      Object.assign(new Error('busy'), { code: 'EREQINPROG' }),
      'db.connection.unavailable',
      ['afterRollback'],
      0,
    ],
  ];
  for (const [answer, code, expected, closed] of cases) {
    const seen: string[] = [];
    const hooks = createDbHooks([{
      name: 'audit',
      transaction: {
        afterCommit: () => Promise.resolve(void seen.push('afterCommit')),
        afterRollback: () => Promise.resolve(void seen.push('afterRollback')),
      },
    }]);
    const { db, retired } = await connect((text) => {
      if (text === 'COMMIT') throw answer;
    }, hooks);
    const error = await assertRejects(() => db.transaction(() => Promise.resolve(1)));
    assertSanitized(error);
    assertEquals([error.code, seen, retired()], [code, expected, closed]);
  }
});

Deno.test('an abort decides about the result of COMMIT by what was sent', async () => {
  const reason = new Error('of the application');
  const during = new AbortController();
  const first = await connect((text) => {
    if (text !== 'COMMIT') return;
    during.abort(reason);
    return new Promise(() => {});
  });
  const unknown = await assertRejects(
    () => first.db.transaction(() => Promise.resolve(1), { signal: during.signal }),
    DbError,
  );
  assertEquals([unknown.code, unknown.retryable], ['db.tx.unknown_commit_outcome', false]);

  const before = new AbortController();
  const second = await connect(() => {});
  const unsent = await assertRejects(
    () =>
      second.db.transaction(() => {
        before.abort(reason);
        return Promise.resolve(1);
      }, { signal: before.signal }),
    DbError,
  );
  assertEquals(unsent.code, 'db.connection.timeout');
  assert(!second.sent.includes('COMMIT'));
});
