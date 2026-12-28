import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { instrument } from '@netscript/database-drizzle/telemetry';
import { sql } from 'drizzle-orm';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapMysqlError,
  mysql,
  mysqlCapabilities,
  unwrapDrizzle,
} from '../mod.ts';
import { createGuardedMysqlDatabase } from '../src/adapters/guarded-connection.ts';
import { buildMysqlDatabaseDefinition } from '../src/application/database.ts';
import { parseMysqlConnection } from '../src/domain/capabilities.ts';
import { createMysqlErrors } from '../src/domain/errors.ts';
import type { MysqlClientPort, MysqlPoolPort } from '../src/ports/pool.ts';

Deno.test('mysqlCapabilities reports exact MySQL capability profile', () => {
  assertEquals(mysqlCapabilities, {
    dialect: 'mysql',
    schemas: false,
    rls: false,
    cdc: false,
    batchSingleRtt: false,
    pipeline: false,
    parallel: false,
    returning: false,
    skipLocked: true,
    effectDriver: false,
    embeddedSync: false,
  });
});

Deno.test('parseMysqlConnection and fromAspire support URI and Aspire ADO.NET with sslMode', () => {
  assertEquals(parseMysqlConnection('mysql://app:pw@127.0.0.1:3307/shop?sslMode=verify-full'), {
    host: '127.0.0.1',
    port: 3307,
    database: 'shop',
    user: 'app',
    password: 'pw',
    sslMode: 'verify-full',
  });
  assertEquals(
    parseMysqlConnection(
      'Server=db.internal;Port=3306;Database=shop;UID=app;Pwd="a;b";SslMode=Required',
    ),
    {
      host: 'db.internal',
      port: 3306,
      database: 'shop',
      user: 'app',
      password: 'a;b',
      sslMode: 'required',
    },
  );
  assertThrows(() => parseMysqlConnection('postgres://u:p@localhost/app'), DbError);

  Deno.env.set(
    'ConnectionStrings__mysql_unit',
    'Server=db;Database=shop;UID=app;Pwd=secret;SslMode=Disabled',
  );
  try {
    assertEquals(
      fromAspire('mysql_unit')(),
      'Server=db;Database=shop;UID=app;Pwd=secret;SslMode=Disabled',
    );
  } finally {
    Deno.env.delete('ConnectionStrings__mysql_unit');
  }
  assertThrows(() => fromAspire('mysql_unit')(), DbError);
});

Deno.test('mapMysqlError classifies constraints, data errors, outages, timeouts, schema faults, and commit-phase failures', () => {
  const sentinel = 'SECRET_MYSQL_VALUE_91A2';
  const cases: readonly [
    unknown,
    string,
    number,
    boolean,
    { readonly commitPhase?: boolean }?,
  ][] = [
    [{ code: 'ER_DUP_ENTRY', errno: 1062 }, 'db.constraint.unique', 409, false],
    [
      { code: 'ER_DUP_UNIQUE', errno: 1169, sqlState: '23000' },
      'db.constraint.unique',
      409,
      false,
    ],
    [{ code: 'ER_NO_REFERENCED_ROW_2', errno: 1452 }, 'db.constraint.foreign_key', 400, false],
    [{ code: 'ER_CHECK_CONSTRAINT_VIOLATED', errno: 3819 }, 'db.constraint.check', 400, false],
    [{ code: 'ER_BAD_NULL_ERROR', errno: 1048 }, 'db.constraint.check', 400, false],
    [{ sqlState: '23000', message: sentinel }, 'db.constraint.check', 400, false],
    // Bad input data -> 400 non-retryable
    [
      { code: 'ER_WARN_DATA_OUT_OF_RANGE', errno: 1264, sqlState: '22003' },
      'db.query.invalid_input',
      400,
      false,
    ],
    [
      { code: 'ER_DATA_TOO_LONG', errno: 1406, sqlState: '22001' },
      'db.query.invalid_input',
      400,
      false,
    ],
    [{ code: 'ER_TRUNCATED_WRONG_VALUE', errno: 1292 }, 'db.query.invalid_input', 400, false],
    [
      { code: 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD', errno: 1366 },
      'db.query.invalid_input',
      400,
      false,
    ],
    [{ code: 'ER_DATA_OUT_OF_RANGE', errno: 1690 }, 'db.query.invalid_input', 400, false],
    [{ code: 'ER_INVALID_JSON_TEXT', errno: 3140 }, 'db.query.invalid_input', 400, false],
    [
      { code: 'ER_INVALID_JSON_VALUE_FOR_CAST', errno: 3156, sqlState: '22018' },
      'db.query.invalid_input',
      400,
      false,
    ],
    [{ sqlState: '22007', message: sentinel }, 'db.query.invalid_input', 400, false],
    // Deadlock & serialization
    [{ code: 'ER_LOCK_DEADLOCK', errno: 1213 }, 'db.tx.deadlock_detected', 503, true],
    [{ sqlState: '40001' }, 'db.tx.serialization_failure', 503, true],
    // Auth & policy
    [{ code: 'ER_ACCESS_DENIED_ERROR', errno: 1045 }, 'db.policy.denied', 403, false],
    [{ code: 'ER_DBACCESS_DENIED_ERROR', errno: 1044 }, 'db.policy.denied', 403, false],
    [{ sqlState: '28000' }, 'db.policy.denied', 403, false],
    // Timeouts
    [{ code: 'ER_LOCK_WAIT_TIMEOUT', errno: 1205 }, 'db.connection.timeout', 504, true],
    [{ code: 'ER_QUERY_TIMEOUT', errno: 3024 }, 'db.connection.timeout', 504, true],
    [{ code: 'PROTOCOL_SEQUENCE_TIMEOUT' }, 'db.connection.timeout', 504, true],
    [{ code: 'ETIMEDOUT' }, 'db.connection.timeout', 504, true],
    // Real outages -> 503 retryable
    [{ code: 'ER_CON_COUNT_ERROR', errno: 1040 }, 'db.connection.unavailable', 503, true],
    [{ errno: 1203 }, 'db.connection.unavailable', 503, true],
    [{ errno: 2006 }, 'db.connection.unavailable', 503, true],
    [{ errno: 2013 }, 'db.connection.unavailable', 503, true],
    [{ code: 'PROTOCOL_CONNECTION_LOST' }, 'db.connection.unavailable', 503, true],
    [{ code: 'PROTOCOL_ENQUEUE_AFTER_FATAL_ERROR' }, 'db.connection.unavailable', 503, true],
    [{ code: 'PROTOCOL_UNEXPECTED_PACKET' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ER_SERVER_SHUTDOWN', errno: 1053 }, 'db.connection.unavailable', 503, true],
    [{ code: 'ER_BAD_DB_ERROR', errno: 1049 }, 'db.connection.unavailable', 503, true],
    [{ code: 'ER_DISK_FULL', errno: 1021 }, 'db.connection.unavailable', 503, true],
    // Failover read-only (1290/1836), offline mode (3032), inactivity (4031), stale prepare (1615)
    [{ code: 'ER_OPTION_PREVENTS_STATEMENT', errno: 1290 }, 'db.connection.unavailable', 503, true],
    [{ code: 'ER_READ_ONLY_MODE', errno: 1836 }, 'db.connection.unavailable', 503, true],
    [{ code: 'ER_SERVER_OFFLINE_MODE', errno: 3032 }, 'db.connection.unavailable', 503, true],
    [
      { code: 'ER_CLIENT_INTERACTION_TIMEOUT', errno: 4031 },
      'db.connection.unavailable',
      503,
      true,
    ],
    [{ code: 'ER_NEED_REPREPARE', errno: 1615 }, 'db.connection.unavailable', 503, true],
    [{ sqlState: '08S01' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ENETUNREACH' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ECONNABORTED' }, 'db.connection.unavailable', 503, true],
    [{ code: 'EAI_AGAIN' }, 'db.connection.unavailable', 503, true],
    [{ code: 'CERT_HAS_EXPIRED' }, 'db.connection.unavailable', 503, true],
    [{ code: 'PROTOCOL_CONNECTION_LOST' }, 'db.tx.unknown_commit_outcome', 500, false, {
      commitPhase: true,
    }],
    // SQL/expression faults precede SQLSTATE 23000 / 22xxx -> 500 non-retryable (never 400)
    [
      { code: 'ER_NON_UNIQ_ERROR', errno: 1052, sqlState: '23000', message: sentinel },
      'db.query.failed',
      500,
      false,
    ],
    [
      { code: 'ER_DIVISION_BY_ZERO', errno: 1365, sqlState: '22012', message: sentinel },
      'db.query.failed',
      500,
      false,
    ],
    [{ code: 'ER_INVALID_JSON_PATH', errno: 3143 }, 'db.query.failed', 500, false],
    [{ sqlState: '22012', message: sentinel }, 'db.query.failed', 500, false],
    // Schema/syntax faults & SIGNAL exceptions -> 500 non-retryable, never 503
    [
      { code: 'ER_PARSE_ERROR', errno: 1064, sqlState: '42000', message: sentinel },
      'db.query.failed',
      500,
      false,
    ],
    [{ code: 'ER_NO_SUCH_TABLE', errno: 1146, sqlState: '42S02' }, 'db.query.failed', 500, false],
    [{ code: 'ER_BAD_FIELD_ERROR', errno: 1054, sqlState: '42S22' }, 'db.query.failed', 500, false],
    [
      {
        code: 'ER_SIGNAL_EXCEPTION',
        errno: 1644,
        sqlState: '45000',
        message: `Cancellation aborted; connection lost ${sentinel}`,
      },
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error(`Failed query: UPDATE cancellations SET aborted = 1 ${sentinel}`), {
        name: 'DrizzleQueryError',
        cause: Object.assign(new Error(`Cancellation timed out ${sentinel}`), {
          code: 'ER_SIGNAL_EXCEPTION',
          errno: 1644,
          sqlState: '45000',
        }),
      }),
      'db.query.failed',
      500,
      false,
    ],
    [new Error(`unclassified ${sentinel}`), 'db.query.failed', 500, false],
  ];

  for (const [input, expectedCode, expectedStatus, expectedRetryable, opts] of cases) {
    const err = mapMysqlError(input, { target: 'main', ...opts });
    assertEquals(err.code, expectedCode, JSON.stringify(input));
    assertEquals(err.status, expectedStatus, JSON.stringify(input));
    assertEquals(err.retryable, expectedRetryable, JSON.stringify(input));
    assertEquals(err.message.includes(sentinel), false);
  }
});

Deno.test('defineDatabase refuses non-mysql spaces and PG-only policies', () => {
  const pgSpace = coreDefineDbSpace('orders', { schema: {} });
  const err = assertThrows(
    () =>
      defineDatabase({
        targets: { main: mysql({ connection: 'mysql://root:pw@127.0.0.1:3306/app' }) },
        spaces: { main: [pgSpace] },
      }),
    DbError,
  );
  assertEquals(err.code, 'db.capability.unsupported');
  assertThrows(() => defineDbSpace('orders', { schema: {}, rls: { enabled: true } }), DbError);
});

Deno.test('MySQL sanitizes transaction control errors, aborts stalled checkHealth, and records telemetry', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  let failStartTx = false;
  let hangHealth = false;
  let destroyedCount = 0;

  const makeClient = (): MysqlClientPort => {
    let closed = false;
    let inTransaction = false;
    const rawConn = {
      query: (_sql: unknown) => Promise.resolve([[{ ok: 1 }], []]),
      execute: (_sql: unknown) => Promise.resolve([[{ ok: 1 }], []]),
    };
    return {
      rawConnection: rawConn,
      get closed() {
        return closed;
      },
      get inTransaction() {
        return inTransaction;
      },
      set inTransaction(v: boolean) {
        inTransaction = v;
      },
      query(sqlText) {
        if (failStartTx && sqlText === 'START TRANSACTION') {
          const error = Object.assign(new Error("Access denied for user 'svc'@'10.0.0.9'"), {
            code: 'ER_ACCESS_DENIED_ERROR',
            errno: 1045,
          });
          return Promise.reject(createMysqlErrors('main').translate(error, { phase: 'begin' }));
        }
        if (hangHealth && sqlText.includes('SELECT 1')) {
          return new Promise(() => {});
        }
        return Promise.resolve([{ ok: 1 }] as never);
      },
      commit() {
        inTransaction = false;
        return Promise.resolve({ outcome: 'committed' });
      },
      destroy() {
        if (!closed) {
          closed = true;
          inTransaction = false;
          destroyedCount++;
        }
        return Promise.resolve();
      },
    };
  };

  const fakePool: MysqlPoolPort = {
    acquire: () => Promise.resolve(makeClient()),
    release: () => {},
    end: () => Promise.resolve(),
  };

  const telemetry = instrument({
    target: 'main',
    database: 'app',
    operations: [
      {
        name: 'orders.read',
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

  const def = buildMysqlDatabaseDefinition(
    {
      targets: {
        main: mysql({
          connection: 'mysql://root:pw@127.0.0.1:3306/app',
          telemetry,
          defaultOperation: 'orders.read',
        }),
      },
      spaces: { main: [space] },
    },
    {
      createPool: () => fakePool,
      createGuardedDb: createGuardedMysqlDatabase,
    },
  );

  await using db = await def.connect();

  // N1: telemetry observes queries on MySQL.
  await db.spaces.orders.execute((d) => d.execute(sql`SELECT 1 AS ok`));
  assertEquals(db.snapshotMetrics().queries >= 1, true);

  // B3: START TRANSACTION error is sanitized to DbError without host/user leakage.
  failStartTx = true;
  const txErr = await assertRejects(() => db.transaction(() => Promise.resolve(1)), DbError);
  assertEquals(txErr.code, 'db.policy.denied');
  assertEquals(txErr.message.includes('10.0.0.9'), false);
  failStartTx = false;

  // B4: checkHealth times out promptly when query stalls and destroys the stalled client.
  hangHealth = true;
  const t0 = performance.now();
  const report = await db.checkHealth({ timeoutMs: 30 });
  assertEquals(report.healthy, false);
  if (!report.healthy) assertEquals(report.code, 'db.connection.timeout');
  assertEquals(performance.now() - t0 < 500, true);
  assertEquals(destroyedCount >= 1, true);

  await telemetry.shutdown();
});

Deno.test('MySQL adapter binds db.system.name=mysql on spans and metrics when instrument() omits dialect', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  const spanSystems: unknown[] = [];
  const metricSystems: Array<[string, unknown]> = [];
  const telemetry = instrument({
    target: 'main',
    database: 'app',
    operations: [
      {
        name: 'orders.read',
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
        return { setAttribute() {}, recordException() {}, setStatus() {}, end() {} };
      },
    },
  });

  const fakePool: MysqlPoolPort = {
    acquire: () =>
      Promise.resolve({
        rawConnection: {
          query: () => Promise.resolve([[{ ok: 1 }], []]),
          execute: () => Promise.resolve([[{ ok: 1 }], []]),
        },
        closed: false,
        inTransaction: false,
        query: () => Promise.resolve([]),
        commit: () => Promise.resolve({ outcome: 'committed' }),
        destroy: () => Promise.resolve(),
      }),
    release() {},
    end: () => Promise.resolve(),
  };

  const def = buildMysqlDatabaseDefinition(
    {
      targets: {
        main: mysql({
          connection: 'mysql://root:pw@127.0.0.1:3306/app',
          telemetry,
          defaultOperation: 'orders.read',
        }),
      },
      spaces: { main: [space] },
    },
    { createPool: () => fakePool, createGuardedDb: createGuardedMysqlDatabase },
  );

  await using db = await def.connect();
  await db.spaces.orders.execute((d) => d.execute(sql`SELECT 1 AS ok`));
  assertEquals(spanSystems, ['mysql']);
  assertEquals(metricSystems, [
    ['db.client.operation.duration', 'mysql'],
    ['db.client.connection.use_time', 'mysql'],
  ]);
  await telemetry.shutdown();
});

Deno.test('MySQL preserves application callback errors across rollback (even if rollback fails) while mapping driver errors', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  class OrderConflictError extends Error {
    readonly kind = 'conflict';
  }

  let failRollback = false;
  let failQuery = false;
  let destroyedCount = 0;
  const queries: string[] = [];

  const makeClient = (): MysqlClientPort => {
    let closed = false;
    let inTransaction = false;
    const rawConn = {
      query: (_sql: unknown) => {
        if (failQuery) {
          return Promise.reject(
            Object.assign(new Error('Duplicate entry'), {
              code: 'ER_DUP_ENTRY',
              errno: 1062,
              sqlState: '23000',
            }),
          );
        }
        return Promise.resolve([[{ ok: 1 }], []]);
      },
      execute: (_sql: unknown) => Promise.resolve([[{ ok: 1 }], []]),
    };
    return {
      rawConnection: rawConn,
      get closed() {
        return closed;
      },
      get inTransaction() {
        return inTransaction;
      },
      set inTransaction(v: boolean) {
        inTransaction = v;
      },
      query(sqlText) {
        queries.push(sqlText);
        if (failRollback && sqlText === 'ROLLBACK') {
          return Promise.reject(new Error('socket closed during rollback'));
        }
        return Promise.resolve([{ ok: 1 }] as never);
      },
      commit() {
        inTransaction = false;
        return Promise.resolve({ outcome: 'committed' });
      },
      destroy() {
        if (!closed) {
          closed = true;
          inTransaction = false;
          destroyedCount++;
        }
        return Promise.resolve();
      },
    };
  };

  const def = buildMysqlDatabaseDefinition(
    {
      targets: { main: mysql({ connection: 'mysql://root:pw@127.0.0.1:3306/app' }) },
      spaces: { main: [space] },
    },
    {
      createPool: () => ({
        acquire: () => Promise.resolve(makeClient()),
        release() {},
        end: () => Promise.resolve(),
      }),
      createGuardedDb: createGuardedMysqlDatabase,
    },
  );

  await using db = await def.connect();

  // Application error passes through db.transaction and space.execute as the exact same object.
  const domainErr = Object.assign(new OrderConflictError('Connection lost: business conflict'), {
    code: 'ER_DUP_ENTRY',
  });
  const caughtTx = await assertRejects(
    () => db.transaction(() => Promise.reject(domainErr)),
  );
  assertEquals(caughtTx === domainErr, true);
  assertEquals(caughtTx instanceof OrderConflictError, true);
  assertEquals(queries.includes('ROLLBACK'), true);

  const caughtExec = await assertRejects(
    () => db.spaces.orders.execute(() => Promise.reject(domainErr)),
  );
  assertEquals(caughtExec === domainErr, true);

  // When ROLLBACK itself fails, the connection is retired and caller still gets its own error.
  failRollback = true;
  const destroyedBefore = destroyedCount;
  const caughtRbFail = await assertRejects(
    () => db.transaction(() => Promise.reject(domainErr)),
  );
  assertEquals(caughtRbFail === domainErr, true);
  assertEquals(destroyedCount, destroyedBefore + 1);
  failRollback = false;

  // Driver error caught and rethrown by callback remains mapped to DbError (with sqlState).
  failQuery = true;
  const caughtDriver = await assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        try {
          await d.execute(sql`INSERT INTO orders__items VALUES (1)`);
        } catch (err) {
          throw err;
        }
      }),
    DbError,
  );
  assertEquals(caughtDriver.code, 'db.constraint.unique');
  assertEquals(caughtDriver.sqlState, '23000');
  failQuery = false;
});
