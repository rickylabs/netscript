import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import { instrument } from '@netscript/database-drizzle/telemetry';
import { sql } from 'drizzle-orm';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapMssqlError,
  mssql,
  mssqlCapabilities,
  unwrapDrizzle,
} from '../mod.ts';
import { createGuardedMssqlDatabase } from '../src/adapters/guarded-connection.ts';
import { createMssqlPool } from '../src/adapters/mssql-pool.ts';
import { buildMssqlDatabaseDefinition } from '../src/application/database.ts';
import { parseMssqlConnection } from '../src/domain/capabilities.ts';
import type { MssqlPoolPort, MssqlTransactionPort } from '../src/ports/pool.ts';

Deno.test('mssqlCapabilities reports exact SQL Server capability profile', () => {
  assertEquals(mssqlCapabilities, {
    dialect: 'mssql',
    schemas: true,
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

Deno.test('parseMssqlConnection and fromAspire support Aspire ADO.NET and mssql:// URIs', () => {
  assertEquals(
    parseMssqlConnection(
      'Server=tcp:sql.internal,1433;Initial Catalog=shop;UID=app;Pwd="a;b";Encrypt=true;TrustServerCertificate=true',
    ),
    {
      server: 'sql.internal',
      port: 1433,
      database: 'shop',
      user: 'app',
      password: 'a;b',
      options: { encrypt: true, trustServerCertificate: true },
    },
  );
  assertEquals(
    parseMssqlConnection(
      'mssql://sa:Pass123!@127.0.0.1:1434/app?encrypt=true&trustServerCertificate=true',
    ),
    {
      server: '127.0.0.1',
      port: 1434,
      database: 'app',
      user: 'sa',
      password: 'Pass123!',
      options: { encrypt: true, trustServerCertificate: true },
    },
  );
  assertThrows(() => parseMssqlConnection('postgres://u:p@localhost/app'), DbError);

  Deno.env.set(
    'ConnectionStrings__mssql_unit',
    'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
  );
  try {
    assertEquals(
      fromAspire('mssql_unit')(),
      'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
    );
  } finally {
    Deno.env.delete('ConnectionStrings__mssql_unit');
  }
  assertThrows(() => fromAspire('mssql_unit')(), DbError);
});

Deno.test('mapMssqlError classifies constraints, data errors, outages, Azure SQL transients, timeouts, schema faults, and commit-phase failures', () => {
  const sentinel = 'SECRET_MSSQL_VALUE_88F1';
  const cases: readonly [
    unknown,
    string,
    number,
    boolean,
    { readonly commitPhase?: boolean }?,
  ][] = [
    [{ number: 2627 }, 'db.constraint.unique', 409, false],
    [{ number: 2601 }, 'db.constraint.unique', 409, false],
    [
      { number: 547, message: 'The INSERT statement conflicted with the FOREIGN KEY constraint' },
      'db.constraint.foreign_key',
      400,
      false,
    ],
    [
      { number: 547, message: 'The INSERT statement conflicted with the CHECK constraint' },
      'db.constraint.check',
      400,
      false,
    ],
    [{ number: 515 }, 'db.constraint.check', 400, false],
    // Bad input data -> 400 non-retryable
    [{ number: 248 }, 'db.query.invalid_input', 400, false],
    [{ number: 245 }, 'db.query.invalid_input', 400, false],
    [{ number: 241 }, 'db.query.invalid_input', 400, false],
    [{ number: 242 }, 'db.query.invalid_input', 400, false],
    [{ number: 220 }, 'db.query.invalid_input', 400, false],
    [{ number: 2628 }, 'db.query.invalid_input', 400, false],
    [{ number: 8114 }, 'db.query.invalid_input', 400, false],
    [{ number: 8115 }, 'db.query.invalid_input', 400, false],
    [{ number: 8152 }, 'db.query.invalid_input', 400, false],
    [{ number: 8169 }, 'db.query.invalid_input', 400, false],
    [{ number: 13609 }, 'db.query.invalid_input', 400, false],
    // SQL expression faults -> 500 non-retryable (never 400)
    [{ number: 8116 }, 'db.query.failed', 500, false],
    [{ number: 8117 }, 'db.query.failed', 500, false],
    [{ number: 8134 }, 'db.query.failed', 500, false],
    [{ number: 529 }, 'db.query.failed', 500, false],
    [{ number: 535 }, 'db.query.failed', 500, false],
    // Deadlock & serialization (including In-Memory OLTP 41302/41305/41325)
    [{ number: 1205 }, 'db.tx.deadlock_detected', 503, true],
    [{ number: 3960 }, 'db.tx.serialization_failure', 503, true],
    [{ number: 41302 }, 'db.tx.serialization_failure', 503, true],
    [{ number: 41305 }, 'db.tx.serialization_failure', 503, true],
    [{ number: 41325 }, 'db.tx.serialization_failure', 503, true],
    // Auth & policy (including unwrapped ELOGIN 18456 sign-in fault)
    [{ number: 229 }, 'db.policy.denied', 403, false],
    [{ code: 'ELOGIN', number: 18456 }, 'db.policy.denied', 403, false],
    [
      { code: 'ELOGIN', originalError: { code: 'ELOGIN', number: 18456 } },
      'db.policy.denied',
      403,
      false,
    ],
    [
      { code: 'ELOGIN', message: `Login failed for user 'sa'. ${sentinel}` },
      'db.policy.denied',
      403,
      false,
    ],
    // Timeouts
    [{ code: 'ETIMEOUT' }, 'db.connection.timeout', 504, true],
    [{ number: 1222 }, 'db.connection.timeout', 504, true],
    [{ code: 'ECANCEL' }, 'db.connection.timeout', 504, true],
    [{ code: 'ABORT_ERR' }, 'db.connection.timeout', 504, true],
    // Driver connection outages, AG replica transitions (983), and Azure SQL transient numbers (10936, etc.)
    [{ code: 'ELOGIN' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ELOGIN', number: 40613 }, 'db.connection.unavailable', 503, true],
    [
      { code: 'ELOGIN', isTransient: true, message: 'Login failed due to failover' },
      'db.connection.unavailable',
      503,
      true,
    ],
    [{ code: 'ENOTOPEN' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ESOCKET' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ECONNCLOSED' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ENOCONN' }, 'db.connection.unavailable', 503, true],
    [{ number: 983 }, 'db.connection.unavailable', 503, true],
    [{ number: 4060 }, 'db.connection.unavailable', 503, true],
    [{ number: 10928 }, 'db.connection.unavailable', 503, true],
    [{ number: 10929 }, 'db.connection.unavailable', 503, true],
    [{ number: 10936 }, 'db.connection.unavailable', 503, true],
    [{ number: 40197 }, 'db.connection.unavailable', 503, true],
    [{ number: 40501 }, 'db.connection.unavailable', 503, true],
    [{ number: 40613 }, 'db.connection.unavailable', 503, true],
    [{ number: 49918 }, 'db.connection.unavailable', 503, true],
    [{ number: 49919 }, 'db.connection.unavailable', 503, true],
    [{ number: 49920 }, 'db.connection.unavailable', 503, true],
    [{ code: 'ENETUNREACH' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ECONNABORTED' }, 'db.connection.unavailable', 503, true],
    [{ code: 'EAI_AGAIN' }, 'db.connection.unavailable', 503, true],
    [{ code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }, 'db.connection.unavailable', 503, true],
    [{ code: 'ESOCKET' }, 'db.tx.unknown_commit_outcome', 500, false, { commitPhase: true }],
    // Schema/syntax faults & RAISERROR -> 500 non-retryable, never 503
    [{ code: 'EREQUEST', number: 102, message: sentinel }, 'db.query.failed', 500, false],
    [{ code: 'EREQUEST', number: 207 }, 'db.query.failed', 500, false],
    [{ code: 'EREQUEST', number: 208 }, 'db.query.failed', 500, false],
    [
      {
        code: 'EREQUEST',
        number: 50000,
        message: `Cancellation timed out; connection closed ${sentinel}`,
      },
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error(`Failed query: UPDATE cancellations SET aborted = 1 ${sentinel}`), {
        name: 'DrizzleQueryError',
        cause: Object.assign(new Error(`Cancellation timed out ${sentinel}`), {
          code: 'EREQUEST',
          number: 50000,
        }),
      }),
      'db.query.failed',
      500,
      false,
    ],
    [new Error(`unclassified ${sentinel}`), 'db.query.failed', 500, false],
  ];

  for (const [input, expectedCode, expectedStatus, expectedRetryable, opts] of cases) {
    const err = mapMssqlError(input, { target: 'main', ...opts });
    assertEquals(err.code, expectedCode, JSON.stringify(input));
    assertEquals(err.status, expectedStatus, JSON.stringify(input));
    assertEquals(err.retryable, expectedRetryable, JSON.stringify(input));
    assertEquals(err.message.includes(sentinel), false);
  }
});

Deno.test('defineDatabase refuses non-mssql spaces and PG-only policies', () => {
  const pgSpace = coreDefineDbSpace('orders', { schema: {} });
  const err = assertThrows(
    () =>
      defineDatabase({
        targets: {
          main: mssql({
            connection:
              'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
          }),
        },
        spaces: { main: [pgSpace] },
      }),
    DbError,
  );
  assertEquals(err.code, 'db.capability.unsupported');
  assertThrows(() => defineDbSpace('orders', { schema: {}, rls: { enabled: true } }), DbError);
});

Deno.test('execute(d => d.transaction) binds tx handle, rolls back, sanitizes errors, respects abort, and records telemetry', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  const events: string[] = [];
  let retiredCount = 0;
  let observedRequestTimeoutMs: number | undefined;
  let failRollback = false;
  let failBegin = false;
  let hangHealth = false;

  const makeFakeReq = (label: string) => ({
    input() {
      return this;
    },
    cancel() {
      events.push(`${label}:cancel`);
    },
    query(sqlText: string) {
      events.push(`${label}:query:${sqlText}`);
      if (hangHealth && sqlText.includes('SELECT 1')) {
        return new Promise(() => {});
      }
      return Promise.resolve({ recordset: [{ ok: 1 }], rowsAffected: [1] });
    },
    batch(sqlText: string) {
      events.push(`${label}:batch:${sqlText}`);
      return Promise.resolve({ recordset: [], rowsAffected: [0] });
    },
  });

  const fakePool: MssqlPoolPort = {
    rawPool: { request: () => makeFakeReq('pool') },
    get closed() {
      return false;
    },
    ensureConnected() {
      return Promise.resolve();
    },
    query(sqlText, _params, signal) {
      if (hangHealth && sqlText.includes('SELECT 1')) {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
        });
      }
      return Promise.resolve([{ ok: 1 }] as never);
    },
    beginTransaction() {
      if (failBegin) {
        return Promise.reject(new Error('Login failed for user sa at 10.0.0.9 SELECT secret'));
      }
      let active = true;
      const txPort: MssqlTransactionPort = {
        rawHandle: { request: () => makeFakeReq('tx') },
        get active() {
          return active;
        },
        batch(sqlText) {
          events.push(`tx:batch:${sqlText}`);
          return Promise.resolve([]);
        },
        commit() {
          active = false;
          events.push('tx:commit');
          return Promise.resolve();
        },
        rollback() {
          if (failRollback) {
            return Promise.reject(new Error('EREQINPROG'));
          }
          active = false;
          events.push('tx:rollback');
          return Promise.resolve();
        },
        retire() {
          active = false;
          retiredCount++;
          events.push('tx:retire');
          return Promise.resolve();
        },
      };
      events.push('tx:begin');
      return Promise.resolve(txPort);
    },
    close() {
      return Promise.resolve();
    },
  };

  const telemetry = instrument({
    target: 'main',
    database: 'app',
    operations: [
      {
        name: 'orders.tx',
        operation: 'SELECT',
        space: 'orders',
        namespace: 'orders',
        collection: 'items',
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

  const def = buildMssqlDatabaseDefinition(
    {
      targets: {
        main: mssql({
          connection:
            'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
          requestTimeoutMs: 45_000,
          telemetry,
          defaultOperation: 'orders.tx',
        }),
      },
      spaces: { main: [space] },
    },
    {
      createPool(cfg) {
        observedRequestTimeoutMs = cfg.requestTimeoutMs;
        return fakePool;
      },
      createGuardedDb: createGuardedMssqlDatabase,
    },
  );

  await using db = await def.connect();
  assertEquals(observedRequestTimeoutMs, 45_000);

  // B1: execute(d => d.transaction(fn)) routes inner query to `tx`, NOT `pool`, rolls back on throw,
  // and preserves the callback's own error identity.
  const forceRollbackErr = new Error('force rollback');
  const caughtForce = await assertRejects(
    () =>
      db.spaces.orders.execute((d) =>
        d.transaction(async (txDb) => {
          await txDb.execute(sql`SELECT 42 AS answer`);
          throw forceRollbackErr;
        })
      ),
  );
  assertEquals(caughtForce === forceRollbackErr, true);
  assertEquals(events.includes('tx:begin'), true);
  assertEquals(events.some((e) => e.startsWith('tx:query:SELECT 42')), true);
  assertEquals(events.some((e) => e.startsWith('pool:query:SELECT 42')), false);
  assertEquals(events.includes('tx:rollback'), true);

  // N1: telemetry recorded the query.
  assertEquals(db.snapshotMetrics().queries >= 1, true);

  // B5: rollback failure retires the transaction connection AND preserves caller's own error.
  failRollback = true;
  class MssqlDomainError extends Error {}
  const boomErr = new MssqlDomainError('boom');
  const caughtBoom = await assertRejects(
    () => db.transaction(() => Promise.reject(boomErr)),
  );
  assertEquals(caughtBoom === boomErr, true);
  assertEquals(caughtBoom instanceof MssqlDomainError, true);
  assertEquals(retiredCount, 1);
  failRollback = false;

  // B3: beginTransaction errors map to sanitized DbError (no raw creds/host/SQL).
  failBegin = true;
  const beginErr = await assertRejects(() => db.transaction(() => Promise.resolve(1)), DbError);
  assertEquals(beginErr.message.includes('10.0.0.9'), false);
  assertEquals(beginErr.message.includes('SELECT secret'), false);
  failBegin = false;

  // B4: checkHealth aborts promptly on timeoutMs even when underlying query hangs.
  hangHealth = true;
  const t0 = performance.now();
  const report = await db.checkHealth({ timeoutMs: 30 });
  assertEquals(report.healthy, false);
  if (!report.healthy) assertEquals(report.code, 'db.connection.timeout');
  assertEquals(performance.now() - t0 < 500, true);

  await telemetry.shutdown();
});

Deno.test('MSSQL adapter binds db.system.name=microsoft.sql_server on spans and metrics when instrument() omits dialect', async () => {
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
        namespace: 'orders',
        collection: 'items',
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

  const fakeReq = {
    input() {
      return this;
    },
    cancel() {},
    query: () => Promise.resolve({ recordset: [{ ok: 1 }], rowsAffected: [1] }),
  };
  const fakePool: MssqlPoolPort = {
    rawPool: { request: () => fakeReq },
    closed: false,
    ensureConnected: () => Promise.resolve(),
    query: () => Promise.resolve([{ ok: 1 }] as never),
    beginTransaction: () => Promise.reject(new Error('unused')),
    close: () => Promise.resolve(),
  };

  const def = buildMssqlDatabaseDefinition(
    {
      targets: {
        main: mssql({
          connection:
            'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
          telemetry,
          defaultOperation: 'orders.read',
        }),
      },
      spaces: { main: [space] },
    },
    { createPool: () => fakePool, createGuardedDb: createGuardedMssqlDatabase },
  );

  await using db = await def.connect();
  await db.spaces.orders.execute((d) => d.execute(sql`SELECT 1 AS ok`));
  assertEquals(spanSystems, ['microsoft.sql_server']);
  assertEquals(metricSystems, [
    ['db.client.operation.duration', 'microsoft.sql_server'],
    ['db.client.connection.use_time', 'microsoft.sql_server'],
  ]);
  await telemetry.shutdown();
});

Deno.test('MSSQL maps rethrown driver errors while preserving application errors in execute and transaction', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  class DomainPolicyError extends Error {}
  const domainErr = new DomainPolicyError('Connection closed by domain rule');

  let failQuery = false;
  const makeReq = () => ({
    input() {
      return this;
    },
    cancel() {},
    query: () =>
      failQuery
        ? Promise.reject(Object.assign(new Error('Violation of UNIQUE KEY'), { number: 2627 }))
        : Promise.resolve({ recordset: [{ ok: 1 }], rowsAffected: [1] }),
    batch: () => Promise.resolve({ recordset: [], rowsAffected: [0] }),
  });

  const fakePool: MssqlPoolPort = {
    rawPool: { request: makeReq },
    closed: false,
    ensureConnected: () => Promise.resolve(),
    query: () => Promise.resolve([]),
    beginTransaction: () =>
      Promise.resolve({
        rawHandle: { request: makeReq },
        active: true,
        batch: () => Promise.resolve([]),
        commit: () => Promise.resolve(),
        rollback: () => Promise.resolve(),
        retire: () => Promise.resolve(),
      }),
    close: () => Promise.resolve(),
  };

  const def = buildMssqlDatabaseDefinition(
    {
      targets: {
        main: mssql({
          connection:
            'Server=127.0.0.1,1433;Database=app;User ID=sa;Password=secret;Encrypt=true;TrustServerCertificate=true',
        }),
      },
      spaces: { main: [space] },
    },
    { createPool: () => fakePool, createGuardedDb: createGuardedMssqlDatabase },
  );

  await using db = await def.connect();

  const caughtExec = await assertRejects(
    () => db.spaces.orders.execute(() => Promise.reject(domainErr)),
  );
  assertEquals(caughtExec === domainErr, true);

  failQuery = true;
  const caughtDriver = await assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        try {
          await d.execute(sql`INSERT INTO orders.items VALUES (1)`);
        } catch (err) {
          throw err;
        }
      }),
    DbError,
  );
  assertEquals(caughtDriver.code, 'db.constraint.unique');
  failQuery = false;
});

Deno.test('createMssqlPool unwraps tedious Login7 errorMessage number 18456 -> 403 and 40613 -> 503 on bare ELOGIN', async () => {
  const pool = createMssqlPool({
    target: 'main',
    settings: {
      server: '127.0.0.1',
      port: 1433,
      database: 'app',
      user: 'sa',
      password: 'secret',
      options: { encrypt: true, trustServerCertificate: true },
    },
  });
  const rawPool = pool.rawPool as unknown as {
    config: { beforeConnect?: (conn: unknown) => void };
    connect: () => Promise<unknown>;
  };
  assertEquals(typeof rawPool.config.beforeConnect, 'function');

  for (
    const [serverNum, expectedCode, expectedStatus, expectedRetryable] of [
      [18456, 'db.policy.denied', 403, false],
      [40613, 'db.connection.unavailable', 503, true],
    ] as const
  ) {
    rawPool.connect = () => {
      const listeners: Array<(token: unknown) => void> = [];
      const fakeTediousConn = {
        on(event: string, listener: (token: unknown) => void) {
          if (event === 'errorMessage') listeners.push(listener);
        },
        loginError: undefined as unknown,
      };
      rawPool.config.beforeConnect!(fakeTediousConn);
      for (const listener of listeners) listener({ number: serverNum, message: 'opaque' });
      const tediousErr = Object.assign(new Error('opaque'), { code: 'ELOGIN' });
      fakeTediousConn.loginError = tediousErr;
      const mssqlErr = Object.assign(new Error('opaque'), {
        name: 'ConnectionError',
        code: 'ELOGIN',
        originalError: tediousErr,
      });
      return Promise.reject(mssqlErr);
    };
    const err = await assertRejects(() => pool.ensureConnected(), DbError);
    assertEquals(err.code, expectedCode, `serverNum=${serverNum}`);
    assertEquals(err.status, expectedStatus, `serverNum=${serverNum}`);
    assertEquals(err.retryable, expectedRetryable, `serverNum=${serverNum}`);
  }
  await pool.close();
});
