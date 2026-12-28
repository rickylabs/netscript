import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createDbHooks, type DbHooks } from '@netscript/database-drizzle/hooks';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { int, mysqlTable } from 'drizzle-orm/mysql-core';
import { Readable } from 'node:stream';
import { defineDbSpace, mysql, unwrapDrizzle } from '../mod.ts';
import { createGuardedMysqlDatabase } from '../src/adapters/guarded-connection.ts';
import { adaptMysql2Pool, type Mysql2Pool } from '../src/adapters/mysql-pool.ts';
import { buildMysqlDatabaseDefinition } from '../src/application/database.ts';
import { createMysqlErrors } from '../src/domain/errors.ts';

const PRIVATE_TEXT = 'private-text-of-the-server';
const items = mysqlTable('orders__items', { id: int('id').primaryKey() });
const space = defineDbSpace('orders', { schema: { items } });

/** The adapter with its real ports on a driver that follows `script`. */
async function connect(script: (sql: string) => unknown, hooks?: DbHooks) {
  const sent: string[] = [];
  let destroyed = 0;
  async function query(statement: string | { readonly sql: string }) {
    const text = typeof statement === 'string' ? statement : statement.sql;
    sent.push(text);
    await script(text);
    return [[{ id: 1 }], []];
  }
  const connection = {
    query,
    execute: query,
    release() {},
    destroy: () => void destroyed++,
    connection: {
      on() {},
      off() {},
      query: ({ sql }: { readonly sql: string }) => ({
        stream: () =>
          Readable.from((async function* () {
            yield { id: 1 };
            await script(sql);
          })()),
      }),
    },
  };
  const pool = {
    async getConnection() {
      await script('ACQUIRE');
      return connection;
    },
    end: () => Promise.resolve(),
  } as unknown as Mysql2Pool;
  const db = await buildMysqlDatabaseDefinition(
    {
      targets: { main: mysql({ connection: 'mysql://app@127.0.0.1:3306/app', hooks }) },
      spaces: { main: [space] },
    },
    {
      createPool: () => adaptMysql2Pool(pool, createMysqlErrors('main')),
      createGuardedDb: createGuardedMysqlDatabase,
    },
  ).connect();
  return { db, sent, destroyed: () => destroyed };
}

/** An error as MySQL answers it. */
function refusal(errno: number, code: string): Error {
  const sqlState = errno === 1062 ? '23000' : 'HY000';
  return Object.assign(new Error(PRIVATE_TEXT), { errno, code, sqlState, sql: PRIVATE_TEXT });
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
    Object.assign(new Error('Connection lost: out of stock'), { code: 'ER_DUP_ENTRY' }),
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
  let failing = '';
  const { db } = await connect((text) => {
    if (failing && text.toUpperCase().includes(failing)) throw refusal(1062, 'ER_DUP_ENTRY');
  });
  const paths: Array<readonly [failing: string, run: () => Promise<unknown>]> = [
    ['ACQUIRE', () => db.transaction(() => Promise.resolve(1))],
    ['START TRANSACTION', () => db.transaction(() => Promise.resolve(1))],
    ['ITEMS', () => db.spaces.orders.execute((d) => d.select().from(items))],
    ['ITEMS', () => db.spaces.orders.execute((d) => d.execute(sql`select * from orders__items`))],
  ];
  for (const [statement, run] of paths) {
    failing = statement;
    const error = await assertRejects(run);
    assertSanitized(error);
    assertEquals([error.code, error.sqlState], ['db.constraint.unique', '23000']);
  }

  const caught: unknown[] = [];
  const keep = (error: unknown) => {
    caught.push(error);
    throw error;
  };
  failing = 'ITEMS';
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
    if (text.includes('items')) throw refusal(1213, 'ER_LOCK_DEADLOCK');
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
  const lost = Object.assign(new Error(PRIVATE_TEXT), { code: 'PROTOCOL_CONNECTION_LOST' });
  const cases: Array<readonly [answer: Error, code: string]> = [
    [refusal(1205, 'ER_LOCK_WAIT_TIMEOUT'), 'db.connection.timeout'],
    [refusal(1213, 'ER_LOCK_DEADLOCK'), 'db.tx.deadlock_detected'],
    [refusal(1644, 'ER_SIGNAL_EXCEPTION'), 'db.query.failed'],
    [lost, 'db.tx.unknown_commit_outcome'],
    [
      Object.assign(new Error('read ETIMEDOUT'), { code: 'ETIMEDOUT' }),
      'db.tx.unknown_commit_outcome',
    ],
    [refusal(1053, 'ER_SERVER_SHUTDOWN'), 'db.tx.unknown_commit_outcome'],
  ];
  for (const [answer, code] of cases) {
    const seen: string[] = [];
    const hooks = createDbHooks([{
      name: 'audit',
      transaction: {
        afterCommit: () => Promise.resolve(void seen.push('afterCommit')),
        afterRollback: () => Promise.resolve(void seen.push('afterRollback')),
      },
    }]);
    const { db, destroyed } = await connect((text) => {
      if (text === 'COMMIT') throw answer;
    }, hooks);
    const error = await assertRejects(() => db.transaction(() => Promise.resolve(1)));
    assertSanitized(error);
    assertEquals(error.code, code);
    assertEquals(seen, code === 'db.tx.unknown_commit_outcome' ? [] : ['afterRollback']);
    assertEquals(destroyed(), 1);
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
  assertEquals([first.destroyed(), second.destroyed()], [1, 1]);
});
