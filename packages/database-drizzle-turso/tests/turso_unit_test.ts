import { assertEquals, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { defineDbSpace as coreDefineDbSpace } from '@netscript/database-drizzle';
import {
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapTursoError,
  turso,
  tursoCapabilities,
} from '../mod.ts';
import { normalizeTursoLocalPath, normalizeTursoRemoteUrl } from '../src/domain/capabilities.ts';

Deno.test('tursoCapabilities reports exact Turso capability profile', () => {
  assertEquals(tursoCapabilities, {
    dialect: 'turso',
    schemas: false,
    rls: false,
    cdc: false,
    batchSingleRtt: false,
    pipeline: false,
    parallel: false,
    returning: true,
    skipLocked: false,
    effectDriver: false,
    embeddedSync: true,
  });
});

Deno.test('WASM driver and wasm: URIs are refused fail-closed with db.capability.unsupported', () => {
  for (
    const options of [
      { mode: 'Local' as const, connection: ':memory:', driver: 'wasm' },
      { mode: 'Local' as const, connection: ':memory:', driver: '@tursodatabase/database-wasm' },
      { mode: 'Local' as const, connection: 'wasm://local.db' },
      {
        mode: 'Sync' as const,
        connection: './local.db',
        sync: { remoteUrl: 'wasm://remote' },
      },
    ]
  ) {
    const err = assertThrows(() => turso(options), DbError);
    assertEquals(err.code, 'db.capability.unsupported');
  }
});

Deno.test('connection normalization, fromAspire, and Sync validation enforce mode rules', () => {
  assertEquals(normalizeTursoLocalPath(':memory:'), ':memory:');
  assertEquals(normalizeTursoLocalPath('file:./data/turso.db'), './data/turso.db');
  assertEquals(normalizeTursoRemoteUrl('libsql://db-org.turso.io'), 'libsql://db-org.turso.io');
  assertEquals(normalizeTursoRemoteUrl('http://127.0.0.1:8080'), 'http://127.0.0.1:8080');
  assertThrows(() => normalizeTursoRemoteUrl('postgres://host/db'), DbError);
  assertThrows(() => normalizeTursoLocalPath('https://remote.example'), DbError);
  assertThrows(() => turso({ mode: 'Sync', connection: './replica.db' }), TypeError);

  Deno.env.set('ConnectionStrings__turso_unit', 'libsql://unit.turso.io');
  try {
    assertEquals(fromAspire('turso_unit')(), 'libsql://unit.turso.io');
  } finally {
    Deno.env.delete('ConnectionStrings__turso_unit');
  }
  assertThrows(() => fromAspire('turso_unit')(), DbError);
});

Deno.test('mapTursoError classifies unique, FK, check, auth, timeout, and commit-phase failures', () => {
  assertEquals(
    mapTursoError(new Error('UNIQUE constraint failed: orders__items.sku')).code,
    'db.constraint.unique',
  );
  assertEquals(
    mapTursoError(new Error('FOREIGN KEY constraint failed')).code,
    'db.constraint.foreign_key',
  );
  assertEquals(
    mapTursoError(new Error('CHECK constraint failed')).code,
    'db.constraint.check',
  );
  assertEquals(
    mapTursoError(new Error('HTTP 401 unauthorized token')).code,
    'db.policy.denied',
  );
  assertEquals(
    mapTursoError(new Error('database is locked')).code,
    'db.connection.timeout',
  );
  assertEquals(
    mapTursoError(new Error('network reset'), { commitPhase: true }).code,
    'db.tx.unknown_commit_outcome',
  );
});

Deno.test('defineDatabase refuses non-turso spaces and PG-only policies', () => {
  const sqliteSpace = coreDefineDbSpace('orders', { dialect: 'sqlite', schema: {} });
  const err = assertThrows(
    () =>
      defineDatabase({
        targets: { main: turso({ mode: 'Local', connection: ':memory:' }) },
        spaces: { main: [sqliteSpace] },
      }),
    DbError,
  );
  assertEquals(err.code, 'db.capability.unsupported');
  assertThrows(() => defineDbSpace('orders', { schema: {}, rls: { enabled: true } }), DbError);
});
