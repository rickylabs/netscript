import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { instrument } from '@netscript/database-drizzle/telemetry';
import { sql } from 'drizzle-orm';
import {
  defineAppDatabase,
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapSqliteError,
  sqlite,
  sqliteCapabilities,
} from '../mod.ts';
import { createSqliteMigrationStore } from '../src/migrations/mod.ts';
import { openNodeSqliteConnection } from '../src/adapters/node-sqlite.ts';
import { normalizeSqliteLocation } from '../src/domain/capabilities.ts';

Deno.test('sqliteCapabilities reports exact SQLite capability profile', () => {
  assertEquals(sqliteCapabilities, {
    dialect: 'sqlite',
    schemas: false,
    rls: false,
    cdc: false,
    batchSingleRtt: false,
    pipeline: false,
    parallel: false,
    returning: true,
    skipLocked: false,
    effectDriver: false,
    embeddedSync: false,
  });
});

Deno.test('normalizeSqliteLocation and fromAspire handle paths, file URLs, ADO.NET, and reject remote schemes', () => {
  assertEquals(normalizeSqliteLocation(':memory:'), ':memory:');
  assertEquals(normalizeSqliteLocation('file::memory:'), ':memory:');
  assertEquals(normalizeSqliteLocation('file:./data/app.db'), './data/app.db');
  assertEquals(normalizeSqliteLocation('file:///tmp/app.db'), '/tmp/app.db');
  assertEquals(
    normalizeSqliteLocation('Data Source=/tmp/aspire.db;Mode=ReadWriteCreate'),
    '/tmp/aspire.db',
  );
  for (const bad of ['', '   ', 'postgres://host/db', 'https://example.com/db', 'file:']) {
    const err = assertThrows(() => normalizeSqliteLocation(bad, 'main'), DbError);
    assertEquals(err.code, 'db.connection.unavailable');
  }

  Deno.env.set('ConnectionStrings__sqlite_unit', 'Data Source=:memory:');
  try {
    assertEquals(fromAspire('sqlite_unit')(), ':memory:');
  } finally {
    Deno.env.delete('ConnectionStrings__sqlite_unit');
  }
  const missing = assertThrows(() => fromAspire('sqlite_unit')(), DbError);
  assertEquals(missing.code, 'db.connection.unavailable');
});

Deno.test('mapSqliteError classifies constraints, data errors, busy/lock, storage outages, corrupt, readonly, and schema faults without leaking SQL', () => {
  const sentinel = 'ssn=123-45-6789';
  const cases: readonly [
    unknown,
    string,
    number,
    boolean,
    { readonly commitPhase?: boolean }?,
  ][] = [
    [
      new Error(`UNIQUE constraint failed: orders__items.${sentinel}`),
      'db.constraint.unique',
      409,
      false,
    ],
    [new Error('FOREIGN KEY constraint failed'), 'db.constraint.foreign_key', 400, false],
    [new Error('CHECK constraint failed: positive_amount'), 'db.constraint.check', 400, false],
    [
      Object.assign(new Error('CHECK constraint failed: "UNIQUE constraint failed"'), {
        errcode: 19,
      }),
      'db.constraint.check',
      400,
      false,
    ],
    [
      Object.assign(new Error('CHECK constraint failed: "FOREIGN KEY constraint failed"'), {
        errcode: 19,
      }),
      'db.constraint.check',
      400,
      false,
    ],
    [
      Object.assign(new Error('CHECK constraint failed: "UNIQUE constraint failed"'), {
        code: 'SQLITE_CONSTRAINT',
      }),
      'db.constraint.check',
      400,
      false,
    ],
    [
      new Error('CHECK constraint failed: "UNIQUE constraint failed"'),
      'db.constraint.check',
      400,
      false,
    ],
    [Object.assign(new Error(sentinel), { errcode: 19 }), 'db.constraint.check', 400, false],
    // Bad input data -> 400 non-retryable
    [
      Object.assign(new Error(`datatype mismatch ${sentinel}`), { errcode: 20 }),
      'db.query.invalid_input',
      400,
      false,
    ],
    [
      Object.assign(new Error('SQLITE_TOOBIG'), { errcode: 18 }),
      'db.query.invalid_input',
      400,
      false,
    ],
    // SQLITE_RANGE (25) is a SQL/binding fault -> 500 non-retryable (never 400)
    [
      Object.assign(new Error('SQLITE_RANGE'), { errcode: 25 }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error('column index out of range'), { code: 'SQLITE_RANGE' }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error('cannot store TEXT value in INTEGER column'), { errcode: 3091 }),
      'db.query.invalid_input',
      400,
      false,
    ],
    // Read-only / permission -> 403 non-retryable
    [
      Object.assign(new Error('attempt to write a readonly database'), { errcode: 8 }),
      'db.policy.denied',
      403,
      false,
    ],
    [
      Object.assign(new Error('readonly moved'), { code: 'SQLITE_READONLY_DBMOVED' }),
      'db.policy.denied',
      403,
      false,
    ],
    [Object.assign(new Error('SQLITE_AUTH'), { errcode: 23 }), 'db.policy.denied', 403, false],
    // Busy / locked / timeout -> 504 retryable (including extended SQLite string code families)
    [new Error('database is locked'), 'db.connection.timeout', 504, true],
    [
      Object.assign(new Error('SQLITE_BUSY_SNAPSHOT'), { errcode: 517 }),
      'db.connection.timeout',
      504,
      true,
    ],
    [
      Object.assign(new Error('busy snapshot'), { code: 'SQLITE_BUSY_SNAPSHOT' }),
      'db.connection.timeout',
      504,
      true,
    ],
    [
      Object.assign(new Error('locked shared cache'), { code: 'SQLITE_LOCKED_SHAREDCACHE' }),
      'db.connection.timeout',
      504,
      true,
    ],
    [Object.assign(new Error('SQLITE_LOCKED'), { errcode: 6 }), 'db.connection.timeout', 504, true],
    // Storage/open outages -> 503 retryable
    [
      Object.assign(new Error('SQLITE_CANTOPEN: unable to open database'), { errcode: 14 }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('SQLITE_IOERR_WRITE: disk I/O error'), { errcode: 778 }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('io read error'), { code: 'SQLITE_IOERR_READ' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('SQLITE_FULL: database or disk is full'), { errcode: 13 }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('database is not open'), { code: 'ERR_SQLITE_CLOSED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [new Error('I/O failure'), 'db.tx.unknown_commit_outcome', 500, false, { commitPhase: true }],
    // Corrupt DB -> 500 non-retryable (unknown_commit_outcome during commit)
    [
      Object.assign(new Error('SQLITE_CORRUPT: database disk image is malformed'), { errcode: 11 }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error('SQLITE_CORRUPT'), { errcode: 11 }),
      'db.tx.unknown_commit_outcome',
      500,
      false,
      { commitPhase: true },
    ],
    // Schema/syntax faults & trigger RAISE(ABORT) -> 500 non-retryable, never 503
    [
      Object.assign(new Error(`no such table: ${sentinel}`), { errcode: 1 }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error(`near "${sentinel}": syntax error`), { errcode: 1 }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(
        new Error(`trigger raised: Cancellation timed out; connection lost ${sentinel}`),
        { errcode: 1811 },
      ),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error(`Failed query: UPDATE cancellations SET aborted = 1 ${sentinel}`), {
        name: 'DrizzleQueryError',
        cause: Object.assign(new Error(`Cancellation aborted ${sentinel}`), { errcode: 1811 }),
      }),
      'db.query.failed',
      500,
      false,
    ],
  ];

  for (const [input, expectedCode, expectedStatus, expectedRetryable, opts] of cases) {
    const mapped = mapSqliteError(input, { target: 'main', ...opts });
    assertEquals(mapped.code, expectedCode, String(input));
    assertEquals(mapped.status, expectedStatus, String(input));
    assertEquals(mapped.retryable, expectedRetryable, String(input));
    assertEquals(mapped.message.includes('123-45-6789'), false);
  }
});

Deno.test('defineDatabase refuses non-sqlite spaces, RLS, and pipeline/parallel calls', async () => {
  const pgSpace = coreDefineDbSpace('orders', { schema: {} });
  const errDialect = assertThrows(
    () =>
      defineDatabase({
        targets: { main: sqlite({ connection: ':memory:' }) },
        spaces: { main: [pgSpace] },
      }),
    DbError,
  );
  assertEquals(errDialect.code, 'db.capability.unsupported');

  const errRls = assertThrows(
    () => defineDbSpace('orders', { schema: {}, rls: { enabled: true } }),
    DbError,
  );
  assertEquals(errRls.code, 'db.capability.unsupported');

  const okSpace = defineDbSpace('orders', { schema: {} });
  await using db = await defineAppDatabase({
    target: sqlite({ connection: ':memory:' }),
    space: okSpace,
  }).connect();

  const errPipeline = await assertRejects(
    () => db.spaces.orders.pipeline(() => Promise.resolve(1)),
    DbError,
  );
  assertEquals(errPipeline.code, 'db.capability.unsupported');
  const errParallel = await assertRejects(
    () => db.spaces.orders.parallel(() => Promise.resolve(1)),
    DbError,
  );
  assertEquals(errParallel.code, 'db.capability.unsupported');
});

Deno.test('SQLite execute(d => d.transaction) commits/rolls back without deadlocking, aborts checkHealth while busy, creates parent dirs, inspects columns, and records telemetry', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  const tmpDir = await Deno.makeTempDir({ prefix: 'ns-sqlite-unit-' });
  const dbPath = `${tmpDir}/nested/sub/main.db`;
  const telemetry = instrument({
    target: 'main',
    database: 'main',
    operations: [
      {
        name: 'orders.op',
        operation: 'SELECT',
        space: 'orders',
        namespace: 'orders__',
        collection: 'orders__items',
      },
    ],
    meter: {
      getMeter: () => ({
        createHistogram: () => ({ record() {} }),
        createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
      }),
      forceFlush: () => {},
    } as never,
    tracer: {
      startSpan: () => ({
        setAttribute() {},
        recordException() {},
        setStatus() {},
        end() {},
      }),
    },
  });

  try {
    // B9: nested parent directory is created automatically.
    await using db = await defineAppDatabase({
      target: sqlite({ connection: dbPath, telemetry, defaultOperation: 'orders.op' }),
      space,
    }).connect();

    await db.spaces.orders.execute((d) =>
      d.run(
        sql`CREATE TABLE orders__items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`,
      )
    );

    // B2: execute(d => d.transaction(fn)) must not deadlock, rolls back cleanly, and preserves callback error identity.
    class SqliteDomainError extends Error {}
    const innerErr = new SqliteDomainError('rollback savepoint');
    const outerErr = new SqliteDomainError('rollback outer');
    await db.spaces.orders.execute((d) =>
      d.transaction(async (txDb) => {
        await txDb.run(sql`INSERT INTO orders__items (id, label) VALUES (1, 'committed')`);
        const caughtInner = await assertRejects(
          () =>
            txDb.transaction(async (inner) => {
              await inner.run(sql`INSERT INTO orders__items (id, label) VALUES (2, 'inner_rb')`);
              throw innerErr;
            }),
        );
        assertEquals(caughtInner === innerErr, true);
        assertEquals(caughtInner instanceof SqliteDomainError, true);
      })
    );
    const caughtOuter = await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (txDb) => {
            await txDb.run(sql`INSERT INTO orders__items (id, label) VALUES (3, 'outer_rb')`);
            throw outerErr;
          })
        ),
    );
    assertEquals(caughtOuter === outerErr, true);

    // Driver error caught and rethrown inside a transaction stays mapped to DbError.
    const rethrownDriver = await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (txDb) => {
            try {
              await txDb.run(sql`INSERT INTO orders__items (id, label) VALUES (1, 'dup')`);
            } catch (err) {
              throw err;
            }
          })
        ),
      DbError,
    );
    assertEquals(rethrownDriver.code, 'db.constraint.unique');
    const rows = await db.spaces.orders.execute((d) =>
      d.all<{ readonly id: number; readonly label: string }>(
        sql`SELECT id, label FROM orders__items ORDER BY id`,
      )
    );
    assertEquals(rows.length, 1);
    assertEquals(rows[0]!.label, 'committed');

    // N1: telemetry recorded queries.
    assertEquals(db.snapshotMetrics().queries >= 4, true);

    // B4: checkHealth times out promptly while an exclusive tx holds the queue.
    let releaseTx!: () => void;
    const txHeld = new Promise<void>((resolve) => {
      releaseTx = resolve;
    });
    const txEntered = Promise.withResolvers<void>();
    const blocker = db.transaction(async () => {
      txEntered.resolve();
      await txHeld;
    });
    await txEntered.promise;
    const t0 = performance.now();
    const health = await db.checkHealth({ timeoutMs: 30 });
    assertEquals(health.healthy, false);
    if (!health.healthy) assertEquals(health.code, 'db.connection.timeout');
    assertEquals(performance.now() - t0 < 500, true);
    releaseTx();
    await blocker;

    // B12: inspect returns normalized column rows for matchesCatalog.
    let seenRows: readonly Record<string, unknown>[] = [];
    await using store = createSqliteMigrationStore({
      target: 'main',
      connection: dbPath,
      matchesCatalog(_ns, catalogRows) {
        seenRows = catalogRows;
        return true;
      },
    });
    await store.inspect('orders__');
    const colRows = seenRows.filter((r) => r.rel === 'orders__items' && r.kind === 'table');
    assertEquals(colRows.length, 2);
    assertEquals(colRows.find((r) => r.col === 'label')?.not_null, true);
  } finally {
    await telemetry.shutdown();
    await Deno.remove(tmpDir, { recursive: true }).catch(() => {});
  }
});

Deno.test('SQLite adapter binds db.system.name=sqlite on spans and metrics when instrument() omits dialect and reports db.query.failed on missing table', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  const spanSystems: unknown[] = [];
  const errorCodes: unknown[] = [];
  const metricSystems: Array<[string, unknown]> = [];
  const telemetry = instrument({
    target: 'main',
    database: 'main',
    operations: [
      {
        name: 'orders.op',
        operation: 'SELECT',
        space: 'orders',
        namespace: 'orders__',
        collection: 'orders__items',
      },
    ],
    meter: {
      getMeter: () => ({
        createHistogram: (name: string) => ({
          record: (_value: number, attrs?: Record<string, unknown>) => {
            metricSystems.push([name, attrs?.['db.system.name']]);
          },
        }),
        createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
      }),
      forceFlush: () => {},
    } as never,
    tracer: {
      startSpan: (_name: string, options: { attributes: Record<string, unknown> }) => {
        spanSystems.push(options.attributes['db.system.name']);
        return {
          setAttribute: (_k: string, v: unknown) => errorCodes.push(v),
          recordException() {},
          setStatus() {},
          end() {},
        };
      },
    },
  });

  await using db = await defineAppDatabase({
    target: sqlite({ connection: ':memory:', telemetry, defaultOperation: 'orders.op' }),
    space,
  }).connect();

  await db.spaces.orders.execute((d) => d.all(sql`SELECT 1 AS ok`));
  const failed = await assertRejects(
    () => db.spaces.orders.execute((d) => d.all(sql`SELECT * FROM orders__missing_table`)),
    DbError,
  );
  assertEquals(failed.code, 'db.query.failed');
  assertEquals(failed.status, 500);
  assertEquals(failed.retryable, false);
  assertEquals(spanSystems, ['sqlite', 'sqlite']);
  assertEquals(errorCodes, ['db.query.failed']);
  assertEquals(
    metricSystems.every(([, sys]) => sys === 'sqlite'),
    true,
  );
  assertEquals(
    metricSystems.some(([name]) => name === 'db.client.operation.duration'),
    true,
  );
  assertEquals(
    metricSystems.some(([name]) => name === 'db.client.connection.use_time'),
    true,
  );
  await telemetry.shutdown();
});

Deno.test('openNodeSqliteConnection maps SQLITE_RANGE extra bind parameter fault to 500 db.query.failed', async () => {
  const conn = openNodeSqliteConnection({ target: 'main', location: ':memory:' });
  try {
    const err = await assertRejects(() => conn.all('SELECT 1', ['extra'], 'object'), DbError);
    assertEquals(err.code, 'db.query.failed');
    assertEquals(err.status, 500);
    assertEquals(err.retryable, false);
  } finally {
    await conn.close();
  }
});
