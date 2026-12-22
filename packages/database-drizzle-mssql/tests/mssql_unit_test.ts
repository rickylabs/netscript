import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapMssqlError,
  mssql,
  mssqlCapabilities,
} from '../mod.ts';
import { parseMssqlConnection } from '../src/domain/capabilities.ts';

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

Deno.test('mapMssqlError classifies unique, FK, check, deadlock, serialization, denied, timeout, and commit-phase failures', () => {
  assertEquals(mapMssqlError({ number: 2627 }).code, 'db.constraint.unique');
  assertEquals(mapMssqlError({ number: 2601 }).code, 'db.constraint.unique');
  assertEquals(
    mapMssqlError({
      number: 547,
      message: 'The INSERT statement conflicted with the FOREIGN KEY constraint',
    })
      .code,
    'db.constraint.foreign_key',
  );
  assertEquals(
    mapMssqlError({
      number: 547,
      message: 'The INSERT statement conflicted with the CHECK constraint',
    })
      .code,
    'db.constraint.check',
  );
  assertEquals(mapMssqlError({ number: 1205 }).code, 'db.tx.deadlock_detected');
  assertEquals(mapMssqlError({ number: 3960 }).code, 'db.tx.serialization_failure');
  assertEquals(mapMssqlError({ number: 229 }).code, 'db.policy.denied');
  assertEquals(mapMssqlError({ code: 'ETIMEOUT' }).code, 'db.connection.timeout');
  assertEquals(
    mapMssqlError({ code: 'ESOCKET' }, { commitPhase: true }).code,
    'db.tx.unknown_commit_outcome',
  );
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
