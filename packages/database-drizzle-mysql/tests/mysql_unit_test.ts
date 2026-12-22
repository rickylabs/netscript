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
} from '../mod.ts';
import { createGuardedMysqlDatabase } from '../src/adapters/guarded-connection.ts';
import { buildMysqlDatabaseDefinition } from '../src/application/database.ts';
import { parseMysqlConnection } from '../src/domain/capabilities.ts';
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

Deno.test('mapMysqlError classifies unique, FK, check, deadlock, denied, timeout, and commit-phase failures', () => {
  assertEquals(mapMysqlError({ code: 'ER_DUP_ENTRY', errno: 1062 }).code, 'db.constraint.unique');
  assertEquals(
    mapMysqlError({ code: 'ER_NO_REFERENCED_ROW_2', errno: 1452 }).code,
    'db.constraint.foreign_key',
  );
  assertEquals(
    mapMysqlError({ code: 'ER_CHECK_CONSTRAINT_VIOLATED', errno: 3819 }).code,
    'db.constraint.check',
  );
  assertEquals(
    mapMysqlError({ code: 'ER_LOCK_DEADLOCK', errno: 1213 }).code,
    'db.tx.deadlock_detected',
  );
  assertEquals(
    mapMysqlError({ code: 'ER_ACCESS_DENIED_ERROR', errno: 1045 }).code,
    'db.policy.denied',
  );
  assertEquals(
    mapMysqlError({ code: 'ER_LOCK_WAIT_TIMEOUT', errno: 1205 }).code,
    'db.connection.timeout',
  );
  assertEquals(
    mapMysqlError({ code: 'PROTOCOL_CONNECTION_LOST' }, { commitPhase: true }).code,
    'db.tx.unknown_commit_outcome',
  );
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
          return Promise.reject(
            Object.assign(new Error("Access denied for user 'svc'@'10.0.0.9'"), {
              code: 'ER_ACCESS_DENIED_ERROR',
              errno: 1045,
            }),
          );
        }
        if (hangHealth && sqlText.includes('SELECT 1')) {
          return new Promise(() => {});
        }
        return Promise.resolve([{ ok: 1 }] as never);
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
