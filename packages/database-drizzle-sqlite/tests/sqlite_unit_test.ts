import { assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import {
  defineAppDatabase,
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapSqliteError,
  sqlite,
  sqliteCapabilities,
} from '../mod.ts';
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

Deno.test('mapSqliteError classifies unique, FK, check, busy, and commit-phase errors without leaking SQL', () => {
  assertEquals(
    mapSqliteError(new Error('UNIQUE constraint failed: orders__items.secret_email'), {
      target: 'main',
    }).code,
    'db.constraint.unique',
  );
  assertEquals(
    mapSqliteError(new Error('FOREIGN KEY constraint failed'), { target: 'main' }).code,
    'db.constraint.foreign_key',
  );
  assertEquals(
    mapSqliteError(new Error('CHECK constraint failed: positive_amount'), { target: 'main' }).code,
    'db.constraint.check',
  );
  assertEquals(
    mapSqliteError(new Error('database is locked'), { target: 'main' }).code,
    'db.connection.timeout',
  );
  assertEquals(
    mapSqliteError(new Error('I/O failure'), { target: 'main', commitPhase: true }).code,
    'db.tx.unknown_commit_outcome',
  );
  const sanitized = mapSqliteError(new Error('UNIQUE constraint failed: ssn=123-45-6789'), {
    target: 'main',
  });
  assertEquals(sanitized.message.includes('123-45-6789'), false);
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
