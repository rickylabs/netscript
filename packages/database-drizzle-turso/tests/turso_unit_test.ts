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
  mapTursoError,
  turso,
  tursoCapabilities,
} from '../mod.ts';
import { createTursoMigrationStore } from '../src/migrations/mod.ts';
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

Deno.test('Turso execute(d => d.transaction) commits/rolls back without deadlocking, aborts checkHealth while busy, creates parent dirs, inspects columns, and records telemetry', async () => {
  const space = defineDbSpace('orders', { schema: {} });
  const tmpDir = await Deno.makeTempDir({ prefix: 'ns-turso-unit-' });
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
    // B9: nested parent directory is created automatically for file-backed Local mode.
    await using db = await defineAppDatabase({
      target: turso({
        mode: 'Local',
        connection: dbPath,
        telemetry,
        defaultOperation: 'orders.op',
      }),
      space,
    }).connect();

    await db.spaces.orders.execute((d) =>
      d.run(sql`CREATE TABLE orders__items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)`)
    );

    // B2: execute(d => d.transaction(fn)) must not deadlock and must roll back cleanly.
    await db.spaces.orders.execute((d) =>
      d.transaction(async (txDb) => {
        await txDb.run(sql`INSERT INTO orders__items (id, label) VALUES (1, 'committed')`);
        await assertRejects(
          () =>
            txDb.transaction(async (inner) => {
              await inner.run(sql`INSERT INTO orders__items (id, label) VALUES (2, 'inner_rb')`);
              throw new Error('rollback savepoint');
            }),
          DbError,
        );
      })
    );
    await assertRejects(
      () =>
        db.spaces.orders.execute((d) =>
          d.transaction(async (txDb) => {
            await txDb.run(sql`INSERT INTO orders__items (id, label) VALUES (3, 'outer_rb')`);
            throw new Error('rollback outer');
          })
        ),
      DbError,
    );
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
    await using store = createTursoMigrationStore({
      target: 'main',
      mode: 'Local',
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
