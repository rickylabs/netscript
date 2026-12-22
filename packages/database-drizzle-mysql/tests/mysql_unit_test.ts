import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapMysqlError,
  mysql,
  mysqlCapabilities,
} from '../mod.ts';
import { parseMysqlConnection } from '../src/domain/capabilities.ts';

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
