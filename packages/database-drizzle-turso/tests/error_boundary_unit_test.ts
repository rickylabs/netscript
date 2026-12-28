import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createDbHooks, type DbHooks } from '@netscript/database-drizzle/hooks';
import { DrizzleQueryError, sql } from 'drizzle-orm';
import { integer, sqliteTable } from 'drizzle-orm/sqlite-core';
import { defineDatabase, defineDbSpace, turso, unwrapDrizzle } from '../mod.ts';
import { openTursoConnection } from '../src/adapters/turso-driver.ts';

const PRIVATE_TEXT = 'private-text-of-the-trigger';
const items = sqliteTable('orders__items', { id: integer('id').primaryKey() });
const space = defineDbSpace('orders', { schema: { items } });

/** A database whose table `child` checks its reference at `COMMIT`. */
async function connect(hooks?: DbHooks) {
  const db = await defineDatabase({
    targets: { main: turso({ mode: 'Local', connection: ':memory:', hooks }) },
    spaces: { main: [space] },
  }).connect();
  const statements = [
    sql`CREATE TABLE orders__items (id INTEGER PRIMARY KEY)`,
    sql`CREATE TABLE child (
      parent INTEGER REFERENCES orders__items (id) DEFERRABLE INITIALLY DEFERRED
    )`,
    sql.raw(
      `CREATE TRIGGER fixed BEFORE DELETE ON orders__items
       BEGIN SELECT RAISE(ABORT, '${PRIVATE_TEXT}'); END`,
    ),
    sql`INSERT INTO orders__items VALUES (1)`,
  ];
  for (const statement of statements) await db.spaces.orders.execute((d) => d.run(statement));
  return db;
}

function assertSanitized(error: unknown): asserts error is DbError {
  assert(error instanceof DbError);
  assertEquals(error.cause, undefined);
  assertEquals(error.message, error.code);
  assert(!Deno.inspect(error, { showHidden: true }).includes(PRIVATE_TEXT));
}

Deno.test('an error of the application stays the same object', async () => {
  await using db = await connect();
  const reasons = [
    Object.assign(new Error('UNIQUE constraint failed: stock'), { errcode: 2067 }),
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
    let active = false;
    const deny = () => {
      if (active) throw denied;
    };
    await using db = await connect(createDbHooks([{ name: 'p', query: { [phase]: deny } }]));
    active = true;
    const read = () => db.spaces.orders.execute((d) => d.select().from(items));
    assertStrictEquals(await assertRejects(read), denied);
  }
});

Deno.test('a driver error is one sanitized error through nested transactions', async () => {
  await using db = await connect();
  const caught: unknown[] = [];
  const keep = (error: unknown) => {
    caught.push(error);
    throw error;
  };
  caught.push(
    await assertRejects(() =>
      db.transaction(() =>
        db.transaction((nested) =>
          (async () => await unwrapDrizzle(db, space, nested).delete(items))().catch(keep)
        ).catch(keep)
      )
    ),
  );
  assertEquals(caught.length, 3);
  assertSanitized(caught[0]);
  assert(caught.every((error) => error === caught[0]));
});

Deno.test('a COMMIT that the engine refuses keeps its class and rolls back', async () => {
  const seen: string[] = [];
  await using db = await connect(createDbHooks([{
    name: 'audit',
    transaction: {
      afterCommit: () => Promise.resolve(void seen.push('afterCommit')),
      afterRollback: () => Promise.resolve(void seen.push('afterRollback')),
    },
  }]));
  const error = await assertRejects(() =>
    db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      await d.insert(items).values({ id: 2 });
      await d.run(sql`INSERT INTO child VALUES (99)`);
    })
  );
  assertSanitized(error);
  assertEquals(error.code, 'db.constraint.foreign_key');
  assertEquals(seen, ['afterRollback']);

  const stored = await db.transaction(async (tx) =>
    await unwrapDrizzle(db, space, tx).select().from(items)
  );
  assertEquals(stored, [{ id: 1 }]);
  assertEquals(seen, ['afterRollback', 'afterCommit']);
});

Deno.test('a COMMIT after the callback ended the transaction itself is unknown', async () => {
  await using db = await connect();
  const error = await assertRejects(() =>
    db.transaction(async (tx) => {
      const d = unwrapDrizzle(db, space, tx);
      await d.insert(items).values({ id: 2 });
      await d.run(sql`COMMIT`);
    }), DbError);
  assertEquals([error.code, error.retryable], ['db.tx.unknown_commit_outcome', false]);
});

Deno.test('an aborted transaction keeps the connection until its callback has ended', async () => {
  await using db = await connect();
  const controller = new AbortController();
  const order: string[] = [];
  const { promise: resumed, resolve: resume } = Promise.withResolvers<void>();
  const aborted = assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        await d.insert(items).values({ id: 2 });
        controller.abort(new Error('of the application'));
        await resumed;
        order.push('callback');
        await d.insert(items).values({ id: 3 });
      }, { signal: controller.signal }),
    DbError,
  ).then((error) => assertEquals(error.code, 'db.connection.timeout'));
  const next = db.spaces.orders.execute((d) => d.select().from(items)).then((rows) => {
    order.push('next');
    assertEquals(rows, [{ id: 1 }]);
  });
  resume();
  await Promise.all([aborted, next]);
  assertEquals(order, ['callback', 'next']);
});

Deno.test('an abort ends the wait for the connection', async () => {
  const connection = await openTursoConnection({
    target: 'main',
    mode: 'Local',
    location: ':memory:',
  });
  const { promise, resolve } = Promise.withResolvers<void>();
  const first = connection.withExclusive(() => promise);
  const signal = AbortSignal.timeout(5);
  const error = await assertRejects(() => connection.exec('SELECT 1', { signal }), DbError);
  assertEquals(error.code, 'db.connection.timeout');
  resolve();
  await first;
  await connection.exec('SELECT 1');
  await connection.close();
});

Deno.test('the port reports what became of a COMMIT', async () => {
  const connection = await openTursoConnection({
    target: 'main',
    mode: 'Local',
    location: ':memory:',
  });
  await connection.exec('BEGIN');
  assertEquals(await connection.commit(), { outcome: 'committed' });

  await connection.exec('BEGIN');
  const unsent = await connection.commit({ signal: AbortSignal.abort() });
  assert(unsent.outcome === 'not_sent');
  assertEquals((unsent.error as DbError).code, 'db.connection.timeout');
  await connection.exec('ROLLBACK');

  await connection.close();
  const closed = await connection.commit();
  assert(closed.outcome === 'not_sent');
  assertEquals((closed.error as DbError).code, 'db.connection.unavailable');
});

Deno.test('a remote COMMIT is unknown without an answer and refused with one', async () => {
  type Answer = { readonly type: string; readonly error?: { message: string; code?: string } };
  let commit: () => Promise<Answer> = () => Promise.resolve({ type: 'ok' });
  const sent: string[] = [];
  const { promise: over, resolve: end } = Promise.withResolvers<Answer>();
  const server = Deno.serve({ port: 0, hostname: '127.0.0.1', onListen() {} }, async (request) => {
    const { requests } = await request.json() as { requests: Array<{ sql?: string }> };
    const statement = requests[0]?.sql ?? '';
    sent.push(statement);
    const answer = statement === 'COMMIT' ? await commit() : { type: 'ok' };
    return Response.json({ baton: 'next', base_url: null, results: [answer] });
  });
  const open = () =>
    openTursoConnection({
      target: 'main',
      mode: 'External',
      location: `http://127.0.0.1:${server.addr.port}`,
    });
  try {
    const refusing = await open();
    const code = 'SQLITE_CONSTRAINT_FOREIGNKEY';
    commit = () => Promise.resolve({ type: 'error', error: { message: PRIVATE_TEXT, code } });
    const refused = await refusing.commit();
    assert(refused.outcome === 'refused');
    assertSanitized(refused.error);
    assertEquals(refused.error.code, 'db.constraint.foreign_key');
    assertEquals(sent.splice(0), ['COMMIT', 'ROLLBACK']);

    const silent = await open();
    const controller = new AbortController();
    commit = () => {
      controller.abort(new DbError('db.connection.unavailable'));
      return over;
    };
    const unknown = await silent.commit({ signal: controller.signal });
    assert(unknown.outcome === 'unknown');
    assertSanitized(unknown.error);
    assertEquals(unknown.error.code, 'db.tx.unknown_commit_outcome');
    assertEquals(sent, ['COMMIT']);
    end({ type: 'ok' });
    await Promise.all([refusing.close(), silent.close()]);
  } finally {
    await server.shutdown();
  }
});
