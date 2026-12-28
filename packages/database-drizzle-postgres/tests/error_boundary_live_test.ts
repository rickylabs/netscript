import { assert, assertEquals, assertFalse, assertRejects, assertStrictEquals } from '@std/assert';
import { createPostgresCommandClient } from '@netscript/database/commands/postgres';
import { type DbDriverErrorMapper, DbError } from '@netscript/database/contracts';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { type DbQueryRecord, instrument } from '@netscript/database-drizzle/telemetry';
import { sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import { createPool } from 'drizzle-orm/postgres';
import {
  createSystemDbCapability,
  defineAppDatabase,
  defineDbSpace,
  postgres,
  unwrapDrizzle,
} from '../mod.ts';
import { createTestDatabase } from '../src/testing/mod.ts';

const adminUrl = Deno.env.get('DRIZZLE_POSTGRES_URL')?.trim() ||
  Deno.env.get('NETSCRIPT_TEST_POSTGRES_URL')?.trim() ||
  '';
const ignore = adminUrl.length === 0;
const PRIVATE_TEXT = 'private-text-of-the-trigger';

const items = pgSchema('orders').table('items', {
  id: integer('id').primaryKey(),
  sqlState: text('sql_state'),
});
const space = defineDbSpace('orders', { schema: { items } });

/** One statement on a connection of its own. */
async function admin(
  url: string,
  statement: string,
  params: unknown[] = [],
): Promise<readonly Record<string, unknown>[]> {
  const pool = createPool({ url, max: 1 });
  try {
    return (await pool.execute(statement, params, { mode: 'object' })).rows as never;
  } finally {
    await pool.end();
  }
}

/**
 * A database whose triggers raise the SQLSTATE of a row: `items` while the statement runs, and
 * `deferred` at `COMMIT`.
 */
async function createFixture() {
  const database = await createTestDatabase({ adminUrl, prefix: 'errors' });
  const raise = `BEGIN
    IF NEW.sql_state IS NOT NULL THEN
      RAISE EXCEPTION '${PRIVATE_TEXT} cancelled' USING ERRCODE = NEW.sql_state, CONSTRAINT = 'items_rule';
    END IF;
    RETURN NEW;
  END;`;
  for (
    const statement of [
      'CREATE SCHEMA orders',
      'CREATE TABLE orders.items (id integer PRIMARY KEY, sql_state text)',
      'CREATE TABLE orders.deferred (id integer PRIMARY KEY, sql_state text)',
      `CREATE FUNCTION orders.raise() RETURNS trigger LANGUAGE plpgsql AS $$ ${raise} $$`,
      `CREATE TRIGGER raise_now BEFORE INSERT ON orders.items
        FOR EACH ROW EXECUTE FUNCTION orders.raise()`,
      `CREATE CONSTRAINT TRIGGER raise_late AFTER INSERT ON orders.deferred
        DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION orders.raise()`,
    ]
  ) await admin(database.url, statement);
  const { url } = database;
  return {
    url,
    ids: async (table: 'items' | 'deferred' = 'items') =>
      (await admin(url, `SELECT id FROM orders.${table} ORDER BY id`)).map(({ id }) => id),
    terminate: (pid: unknown) => admin(url, 'SELECT pg_catalog.pg_terminate_backend($1)', [pid]),
    connect: (options: Omit<Parameters<typeof postgres>[0], 'connection'> = {}, through = url) =>
      defineAppDatabase({ target: postgres({ connection: through, ...options }), space }).connect(),
    commands: (
      options: Omit<
        Extract<Parameters<typeof createPostgresCommandClient>[0], { connectionString: string }>,
        'connectionString'
      > = {},
      through = url,
    ) => createPostgresCommandClient({ connectionString: through, ...options }),
    [Symbol.asyncDispose]: () => database[Symbol.asyncDispose](),
  };
}

/**
 * A TCP proxy that keeps back each answer of the server from the moment a client sends `statement`. The
 * server still gets and runs the statement.
 */
function createProxy(url: string, statement: RegExp) {
  const upstream = new URL(url);
  const listener = Deno.listen({ hostname: '127.0.0.1', port: 0 });
  const connections = new Set<Deno.Conn>();
  const reached = Promise.withResolvers<void>();
  const close = (connection: Deno.Conn) => {
    if (connections.delete(connection)) connection.close();
  };
  async function forward(from: Deno.Conn, onChunk: (chunk: Uint8Array) => Promise<unknown>) {
    const buffer = new Uint8Array(16_384);
    try {
      for (let size = await from.read(buffer); size !== null; size = await from.read(buffer)) {
        await onChunk(buffer.subarray(0, size));
      }
    } catch {
      // One of the two sockets is closed.
    }
  }
  const accepted = (async () => {
    for await (const client of listener) {
      const server = await Deno.connect({
        hostname: upstream.hostname,
        port: Number(upstream.port || 5432),
      });
      connections.add(client).add(server);
      let silent = false;
      void Promise.race([
        forward(client, async (chunk) => {
          silent ||= statement.test(new TextDecoder().decode(chunk));
          await server.write(chunk);
          if (silent) reached.resolve();
        }),
        forward(server, async (chunk) => {
          if (!silent) await client.write(chunk);
        }),
      ]).then(() => [client, server].forEach(close));
    }
  })();
  const through = new URL(url);
  through.hostname = '127.0.0.1';
  through.port = String(listener.addr.port);
  return {
    url: through.toString(),
    /** The server has got the statement. */
    reached: reached.promise,
    cut: () => connections.forEach(close),
    async [Symbol.asyncDispose]() {
      listener.close();
      connections.forEach(close);
      await accepted.catch(() => {});
    },
  };
}

function assertSanitized(error: unknown): asserts error is DbError {
  assert(error instanceof DbError);
  assertEquals(error.cause, undefined);
  assertEquals(error.message, error.code);
  assertFalse(Deno.inspect(error, { showHidden: true }).includes(PRIVATE_TEXT));
}

/** A hook that keeps the default error and records what it got. */
function recorder() {
  const phases: string[] = [];
  const mapError: DbDriverErrorMapper = (_raw, { phase, defaultError }) => {
    phases.push(`${phase} ${defaultError.sqlState ?? defaultError.code}`);
  };
  return { phases, mapError };
}

function observers() {
  const seen: string[] = [];
  const note = (phase: string) => () => Promise.resolve(void seen.push(phase));
  const hooks = createDbHooks([{
    name: 'audit',
    transaction: { afterCommit: note('afterCommit'), afterRollback: note('afterRollback') },
  }]);
  return { seen, hooks };
}

Deno.test({
  name: 'PostgreSQL 18: an error of the application stays the same object after a rollback',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    await using db = await fixture.connect();
    await using commands = fixture.commands();
    const reason = Object.assign(new Error('Connection lost: out of stock'), { code: '23505' });

    const outer = await assertRejects(() =>
      db.transaction(async (tx) => {
        await unwrapDrizzle(db, space, tx).insert(items).values({ id: 1 });
        throw reason;
      })
    );
    assertStrictEquals(outer, reason);
    const command = await assertRejects(() =>
      commands.transactions.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('INSERT INTO orders.items VALUES (1)');
        throw reason;
      })
    );
    assertStrictEquals(command, reason);
    assertEquals(await fixture.ids(), []);

    await db.transaction(async (tx) => {
      await unwrapDrizzle(db, space, tx).insert(items).values({ id: 2 });
      const inner = await assertRejects(() =>
        db.transaction(async (nested) => {
          await unwrapDrizzle(db, space, nested).insert(items).values({ id: 3 });
          throw reason;
        })
      );
      assertStrictEquals(inner, reason);
    });
    assertEquals(await fixture.ids(), [2]);

    // The server ends the connection before the rollback.
    const pid = 'SELECT pg_catalog.pg_backend_pid() AS pid';
    const killed = await assertRejects(() =>
      db.transaction(async (tx) => {
        const { rows } = await unwrapDrizzle(db, space, tx).execute<{ pid: number }>(sql.raw(pid));
        await fixture.terminate(rows[0]!.pid);
        throw reason;
      })
    );
    assertStrictEquals(killed, reason);
    const killedCommand = await assertRejects(() =>
      commands.transactions.$transaction(async (tx) => {
        const [row] = await tx.$queryRawUnsafe<{ pid: number }[]>(pid);
        await fixture.terminate(row!.pid);
        throw reason;
      })
    );
    assertStrictEquals(killedCommand, reason);
    // The next transaction gets another connection.
    assertEquals(await db.transaction(() => Promise.resolve(1)), 1);
    assertEquals(await commands.transactions.$transaction(() => Promise.resolve(1)), 1);
  },
});

Deno.test({
  name: 'PostgreSQL 18: a statement and a COMMIT that the server refuses keep its SQLSTATE',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const { seen, hooks } = observers();
    await using db = await fixture.connect({ hooks });
    await using commands = fixture.commands();
    const cases = [
      ['P0001', 'db.query.failed'],
      ['23000', 'db.constraint.check'],
      ['55P03', 'db.connection.timeout'],
      ['40001', 'db.tx.serialization_failure'],
      ['Z1234', 'db.query.failed'],
    ] as const;
    for (const [state, code] of cases) {
      for (const table of ['items', 'deferred'] as const) {
        seen.length = 0;
        const insert = `INSERT INTO orders.${table} VALUES (1, '${state}')`;
        const rejected = [
          await assertRejects(() =>
            db.transaction((tx) => unwrapDrizzle(db, space, tx).execute(sql.raw(insert)))
          ),
          await assertRejects(() =>
            commands.transactions.$transaction((tx) => tx.$executeRawUnsafe(insert))
          ),
        ];
        for (const error of rejected) {
          assertSanitized(error);
          assertEquals([error.code, error.sqlState, error.constraint], [code, state, 'items_rule']);
        }
        assertEquals(seen, ['afterRollback']);
        assertEquals(await fixture.ids(table), []);
      }
    }
  },
});

Deno.test({
  name: 'PostgreSQL 18: a COMMIT that ends in a rollback returns no value',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const { seen, hooks } = observers();
    await using db = await fixture.connect({ hooks });
    const { phases, mapError } = recorder();
    await using commands = fixture.commands({ mapError });
    const audit: string[] = [];
    await using system = createSystemDbCapability({
      target: 'main',
      connection: fixture.url,
      allowedOperations: ['orders.close'],
      auditSink: { record: ({ outcome }) => Promise.resolve(void audit.push(outcome)) },
    });
    const statements = [
      'INSERT INTO orders.items VALUES (1)',
      'INSERT INTO orders.items VALUES (1)',
      'SELECT 1',
    ];
    // The callback catches each error of the driver and returns a value.
    const ignoring = async (send: (statement: string) => Promise<unknown>) => {
      for (const statement of statements) await send(statement).catch(() => {});
      return 'stored';
    };
    const adapter = await assertRejects(() =>
      db.transaction((tx) =>
        ignoring(async (text) => await unwrapDrizzle(db, space, tx).execute(sql.raw(text)))
      )
    );
    assertSanitized(adapter);
    assertEquals(adapter.code, 'db.query.failed');
    assertEquals(seen, ['afterRollback']);

    const command = await assertRejects(() =>
      commands.transactions.$transaction((tx) => ignoring((text) => tx.$executeRawUnsafe(text)))
    );
    assertSanitized(command);
    assertEquals([command.code, command.sqlState], ['db.constraint.unique', '23505']);
    assertEquals(phases, ['query 23505', 'query 25P02']);

    const audited = await assertRejects(() =>
      system.run(
        { operation: 'orders.close', actor: 'job' },
        (tx) => ignoring((text) => tx.query(text)),
      )
    );
    assertSanitized(audited);
    assertEquals(audit, ['started', 'failed']);
    assertEquals(await fixture.ids(), []);
  },
});

Deno.test({
  name: 'PostgreSQL 18: a COMMIT without an answer is unknown, although the server stored it',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const phases: string[] = [];
    // A retry could store the change twice, so the hook cannot make this error retryable.
    const mapError: DbDriverErrorMapper = (_raw, { phase, defaultError }) => {
      phases.push(`${phase} ${defaultError.code}`);
      return new DbError('db.connection.unavailable');
    };
    const reasons = [undefined, new Error('of the application'), new DbError('db.policy.denied')];
    let id = 0;
    for (const reason of reasons) {
      await using proxy = createProxy(fixture.url, /\bcommit\b/i);
      await using db = await fixture.connect({ mapError }, proxy.url);
      const controller = new AbortController();
      void proxy.reached.then(() => controller.abort(reason));
      const error = await assertRejects(() =>
        db.transaction(
          async (tx) => await unwrapDrizzle(db, space, tx).insert(items).values({ id: ++id }),
          { signal: controller.signal },
        )
      );
      assertSanitized(error);
      assertEquals([error.code, error.retryable], ['db.tx.unknown_commit_outcome', false]);
    }

    await using lost = createProxy(fixture.url, /\bcommit\b/i);
    await using db = await fixture.connect({ mapError }, lost.url);
    void lost.reached.then(lost.cut);
    const closed = await assertRejects(() =>
      db.transaction(async (tx) => {
        await unwrapDrizzle(db, space, tx).insert(items).values({ id: ++id });
      })
    );
    assertSanitized(closed);
    assertEquals(closed.code, 'db.tx.unknown_commit_outcome');

    for (const timeout of [undefined, 500]) {
      await using proxy = createProxy(fixture.url, /\bcommit\b/i);
      const commands = fixture.commands({ mapError }, proxy.url);
      if (timeout === undefined) void proxy.reached.then(proxy.cut);
      const error = await assertRejects(() =>
        commands.transactions.$transaction(
          (tx) => tx.$executeRawUnsafe('INSERT INTO orders.items VALUES ($1)', ++id),
          { timeout },
        )
      );
      assertSanitized(error);
      assertEquals(error.code, 'db.tx.unknown_commit_outcome');
      proxy.cut();
      await commands.close();
    }
    assertEquals(phases, Array(id).fill('commit db.tx.unknown_commit_outcome'));
    assertEquals(await fixture.ids(), Array.from({ length: id }, (_, index) => index + 1));
  },
});

Deno.test({
  name: 'PostgreSQL 18: a connection that is lost before COMMIT stores nothing',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    await using proxy = createProxy(fixture.url, /never sent/);
    await using db = await fixture.connect({}, proxy.url);
    const error = await assertRejects(() =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        await d.insert(items).values({ id: 1 });
        proxy.cut();
        // The driver learns of the closed socket from this statement.
        await assertRejects(async () => await d.select().from(items), DbError);
      })
    );
    assertSanitized(error);
    assertEquals([error.code, error.retryable], ['db.connection.unavailable', true]);
    assertEquals(await fixture.ids(), []);
  },
});

Deno.test({
  name: 'PostgreSQL 18: a ROLLBACK without an answer keeps the error of the application',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const reason = new Error('of the application');
    await using proxy = createProxy(fixture.url, /\brollback\b/i);
    const commands = fixture.commands({ max: 1 }, proxy.url);
    void proxy.reached.then(proxy.cut);
    const command = await assertRejects(() =>
      commands.transactions.$transaction(async (tx) => {
        await tx.$executeRawUnsafe('INSERT INTO orders.items VALUES (1)');
        throw reason;
      })
    );
    assertStrictEquals(command, reason);
    const stored = 'SELECT id FROM orders.items';
    assertEquals(await commands.transactions.$transaction((tx) => tx.$queryRawUnsafe(stored)), []);
    await commands.close();

    await using second = createProxy(fixture.url, /\brollback\b/i);
    await using db = await fixture.connect({ max: 1 }, second.url);
    void second.reached.then(second.cut);
    const adapter = await assertRejects(() => db.transaction(() => Promise.reject(reason)));
    assertStrictEquals(adapter, reason);
    assertEquals(await db.transaction(() => Promise.resolve(1)), 1);
  },
});

Deno.test({
  name: 'PostgreSQL 18: a transaction reads the snapshot that another connection exported',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    await using db = await fixture.connect({ max: 2 });
    const source = createPool({ url: fixture.url, max: 1 });
    const connection = await source.acquire();
    try {
      await connection.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      const exported = await connection.query('SELECT pg_catalog.pg_export_snapshot() AS id', [], {
        mode: 'object',
      });
      const snapshot = String((exported.rows[0] as unknown as { id: string }).id);
      await admin(fixture.url, 'INSERT INTO orders.items VALUES (1)');

      const read = (config?: { isolationLevel: 'repeatable read'; snapshot: string }) =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (tx) => await tx.select({ id: items.id }).from(items), config)
        );
      assertEquals(await read(), [{ id: 1 }]);
      assertEquals(await read({ isolationLevel: 'repeatable read', snapshot }), []);
      const error = await assertRejects(() =>
        read({ isolationLevel: 'repeatable read', snapshot: 'unknown' })
      );
      assertSanitized(error);
      assertEquals(error.sqlState, '22023');

      const settings = await db.spaces.orders.execute((d) =>
        d.transaction(async (tx) => {
          const setting = sql`SELECT current_setting('transaction_isolation') AS isolation,
            current_setting('transaction_read_only') AS read_only`;
          return (await tx.execute(setting)).rows;
        }, { isolationLevel: 'serializable', accessMode: 'read only' })
      );
      assertEquals(settings.map((row) => ({ ...row })), [{
        isolation: 'serializable',
        read_only: 'on',
      }]);
    } finally {
      await connection.query('ROLLBACK');
      source.release(connection);
      await source.end();
    }
  },
});

Deno.test({
  name: 'PostgreSQL 18: the hook tells a timeout of a statement from a cancellation by hand',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const seen: string[] = [];
    const mapError: DbDriverErrorMapper = (raw, { phase, defaultError }) => {
      const message = raw instanceof Error ? raw.message : '';
      seen.push(`${phase} ${defaultError.sqlState}`);
      return new Error(/user request/.test(message) ? 'cancelled' : 'too slow');
    };
    const records: DbQueryRecord[] = [];
    const telemetry = instrument({
      target: 'main',
      database: 'app',
      operations: [{
        name: 'orders.read',
        operation: 'OTHER',
        space: 'orders',
        namespace: 'orders',
        collection: 'items',
      }],
      meter: {
        getMeter: () => ({
          createHistogram: () => ({ record() {} }),
          createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
        }),
        forceFlush: () => {},
      } as never,
      tracer: {
        startSpan: () => ({ setAttribute() {}, recordException() {}, setStatus() {}, end() {} }),
      },
      log: (record) => void records.push(record),
    });
    await using db = await fixture.connect({
      mapError,
      telemetry,
      defaultOperation: 'orders.read',
    });
    await using commands = fixture.commands({ mapError });
    const sleep = 'SELECT pg_catalog.pg_sleep(5) AS asleep';
    const limit = "SET LOCAL statement_timeout = '30ms'";

    async function cancel(): Promise<void> {
      const asleep = `FROM pg_catalog.pg_stat_activity
        WHERE datname = pg_catalog.current_database() AND wait_event = 'PgSleep'`;
      for (let attempt = 0; attempt < 200; attempt++) {
        const rows = await admin(fixture.url, `SELECT pg_catalog.pg_cancel_backend(pid) ${asleep}`);
        if (rows.length > 0) return;
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      throw new Error('No statement sleeps.');
    }

    const adapter = (limited: boolean) =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        if (limited) await d.execute(sql.raw(limit));
        await d.execute(sql.raw(sleep));
      });
    const command = (limited: boolean) =>
      commands.transactions.$transaction(async (tx) => {
        if (limited) await tx.$executeRawUnsafe(limit);
        await tx.$queryRawUnsafe(sleep);
      });
    for (const run of [adapter, command]) {
      await assertRejects(() => run(true), Error, 'too slow');
      await Promise.all([assertRejects(() => run(false), Error, 'cancelled'), cancel()]);
    }
    assertEquals(seen, Array(4).fill('query 57014'));
    const failed = records.flatMap(({ errorType }) => errorType ?? []);
    assertEquals(failed, ['db.connection.timeout', 'db.connection.timeout']);
    assertFalse(JSON.stringify(records).includes('canceling'));
    await telemetry.shutdown();
  },
});

Deno.test({
  name: 'PostgreSQL 18: a full pool and a late transaction of the command client end in a timeout',
  ignore,
  async fn() {
    await using fixture = await createFixture();
    const { phases, mapError } = recorder();
    await using commands = fixture.commands({ max: 1, mapError });
    const { $transaction } = commands.transactions;
    const occupied = Promise.withResolvers<void>();
    const finished = Promise.withResolvers<void>();
    const first = $transaction(async () => {
      occupied.resolve();
      await finished.promise;
    });
    await occupied.promise;
    const full = await assertRejects(
      () => $transaction(() => Promise.resolve(1), { maxWait: 30 }),
      DbError,
    );
    assertEquals(full.code, 'db.connection.timeout');
    finished.resolve();
    await first;

    const started = performance.now();
    const late = await assertRejects(
      () =>
        $transaction(async (tx) => {
          await tx.$executeRawUnsafe('INSERT INTO orders.items VALUES (1)');
          const sleep = tx.$executeRawUnsafe('SELECT pg_catalog.pg_sleep(20)');
          // A callback that catches the error and goes on gets the same one again.
          await sleep.catch(() => tx.$executeRawUnsafe('SELECT 1'));
        }, { timeout: 200 }),
      DbError,
    );
    assertEquals(late.code, 'db.connection.timeout');
    assert(performance.now() - started < 5_000);
    assertEquals(await fixture.ids(), []);
    assertEquals(phases, ['acquire db.connection.timeout', 'transaction db.connection.timeout']);
    // The connection is free again.
    assertEquals(await $transaction(() => Promise.resolve(1), { maxWait: 5_000 }), 1);
  },
});
