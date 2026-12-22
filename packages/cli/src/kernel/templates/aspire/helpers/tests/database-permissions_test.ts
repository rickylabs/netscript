import { assert, assertEquals, assertStrictEquals } from '@std/assert';

import {
  resolveDatabaseWritePaths,
  withDatabasePermissions,
} from '../register/database-permissions.ts';

Deno.test('SQLite permissions add FFI only for legacy Prisma SQLite, never for Drizzle SQLite', () => {
  const scoped = ['--allow-net'] as const;
  const explicitFfi = ['--allow-net', '--allow-ffi'] as const;
  const allowAll = ['--unstable-kv', '--allow-all'] as const;

  // Legacy Prisma SQLite (default when driver omitted or 'prisma')
  assertEquals(withDatabasePermissions(scoped, 'Sqlite'), ['--allow-net', '--allow-ffi']);
  assertStrictEquals(withDatabasePermissions(explicitFfi, 'Sqlite'), explicitFfi);
  assertStrictEquals(withDatabasePermissions(allowAll, 'Sqlite'), allowAll);
  assertStrictEquals(withDatabasePermissions(scoped, 'Postgres'), scoped);

  // Drizzle SQLite (node:sqlite): zero --allow-ffi, scoped --allow-write
  const drizzleSqlite = withDatabasePermissions(scoped, 'Sqlite', {
    driver: 'drizzle',
    mode: 'Local',
    writePaths: ['.data/main'],
  });
  assert(!drizzleSqlite.includes('--allow-ffi'));
  assertEquals(drizzleSqlite, ['--allow-net', '--allow-write=.data/main']);
});

Deno.test('Turso permissions grant FFI only for Local/Sync and never for External', () => {
  const scoped = ['--allow-net', '--allow-read'] as const;

  const localPerms = withDatabasePermissions(scoped, 'Turso', {
    driver: 'drizzle',
    mode: 'Local',
    writePaths: ['.data/main'],
  });
  assertEquals(localPerms, [
    '--allow-net',
    '--allow-read',
    '--allow-ffi',
    '--allow-write=.data/main',
  ]);

  const syncPerms = withDatabasePermissions(scoped, 'Turso', {
    driver: 'drizzle',
    mode: 'Sync',
    writePaths: ['.data/main'],
  });
  assertEquals(syncPerms, [
    '--allow-net',
    '--allow-read',
    '--allow-ffi',
    '--allow-write=.data/main',
  ]);

  const externalPerms = withDatabasePermissions(scoped, 'Turso', {
    driver: 'drizzle',
    mode: 'External',
  });
  assertStrictEquals(externalPerms, scoped);
});

Deno.test('resolveDatabaseWritePaths scopes file-backed SQLite and Turso Local/Sync targets only', () => {
  assert(
    resolveDatabaseWritePaths(
      {
        Enabled: true,
        Engine: 'Sqlite',
        Mode: 'Local',
        DataPath: '.data/main/app.db',
        Persistent: false,
      },
      'main',
    ).includes('.data/main'),
  );
  assert(
    resolveDatabaseWritePaths(
      {
        Enabled: true,
        Engine: 'Turso',
        Mode: 'Sync',
        DataPath: '.data/edge/replica.db',
        Persistent: false,
      },
      'edge',
    ).includes('.data/edge'),
  );
  assertEquals(
    resolveDatabaseWritePaths(
      { Enabled: true, Engine: 'Turso', Mode: 'External', Persistent: false },
      'edge',
    ),
    [],
  );
  assertEquals(
    resolveDatabaseWritePaths(
      { Enabled: true, Engine: 'Postgres', Mode: 'Container', Persistent: true },
      'main',
    ),
    [],
  );
});
