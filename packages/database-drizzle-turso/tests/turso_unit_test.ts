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
import { openTursoConnection } from '../src/adapters/turso-driver.ts';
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

Deno.test('mapTursoError classifies constraints, data errors, SQLite/remote outages, auth, timeouts, corrupt, and schema faults', () => {
  const sentinel = 'tok_secret_9911';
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
    [new Error('CHECK constraint failed'), 'db.constraint.check', 400, false],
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
    // Bad input data -> 400 non-retryable
    [
      Object.assign(new Error('SQLITE_MISMATCH: datatype mismatch'), { errcode: 20 }),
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
      new Error('Only finite numbers (not Infinity or NaN) can be passed as arguments'),
      'db.query.invalid_input',
      400,
      false,
    ],
    [
      new Error("BigInt value is outside SQLite's signed 64-bit integer range"),
      'db.query.invalid_input',
      400,
      false,
    ],
    // Auth & read-only -> 403 non-retryable (HTTP status only in HTTP error context)
    [new Error(`HTTP error! status: 401 ${sentinel}`), 'db.policy.denied', 403, false],
    [new Error('HTTP error! status: 403'), 'db.policy.denied', 403, false],
    [Object.assign(new Error('denied'), { status: 401 }), 'db.policy.denied', 403, false],
    [Object.assign(new Error('SQLITE_READONLY'), { errcode: 8 }), 'db.policy.denied', 403, false],
    [
      Object.assign(new Error('readonly moved'), { code: 'SQLITE_READONLY_DBMOVED' }),
      'db.policy.denied',
      403,
      false,
    ],
    // Local trigger messages mentioning 401 or timed out stay 500 (never 403 or 504)
    [
      Object.assign(new Error('step failed: 401 records'), { code: 'GenericFailure' }),
      'db.query.failed',
      500,
      false,
    ],
    [
      Object.assign(new Error('step failed: Cancellation timed out'), { code: 'GenericFailure' }),
      'db.query.failed',
      500,
      false,
    ],
    // Busy / locked / remote timeout -> 504 retryable (including extended SQLite string code families)
    [new Error('database is locked'), 'db.connection.timeout', 504, true],
    [Object.assign(new Error('SQLITE_BUSY'), { errcode: 5 }), 'db.connection.timeout', 504, true],
    [
      Object.assign(new Error('busy snapshot'), { code: 'SQLITE_BUSY_SNAPSHOT' }),
      'db.connection.timeout',
      504,
      true,
    ],
    [Object.assign(new Error('SQLITE_LOCKED'), { errcode: 6 }), 'db.connection.timeout', 504, true],
    [
      Object.assign(new Error('locked shared cache'), { code: 'SQLITE_LOCKED_SHAREDCACHE' }),
      'db.connection.timeout',
      504,
      true,
    ],
    [
      Object.assign(new Error('Query timed out'), { name: 'TimeoutError' }),
      'db.connection.timeout',
      504,
      true,
    ],
    [new Error('HTTP error! status: 504'), 'db.connection.timeout', 504, true],
    [
      Object.assign(new Error('stream expired'), { code: 'STREAM_EXPIRED' }),
      'db.connection.timeout',
      504,
      true,
    ],
    // Local storage & remote Turso outages -> 503 retryable (including extended SQLite string families)
    [
      Object.assign(new Error('SQLITE_CANTOPEN'), { errcode: 14 }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('cantopen isdir'), { code: 'SQLITE_CANTOPEN_ISDIR' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('SQLITE_IOERR'), { errcode: 10 }),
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
      Object.assign(new Error('SQLITE_FULL'), { errcode: 13 }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [new Error('HTTP error! status: 503'), 'db.connection.unavailable', 503, true],
    [new Error('HTTP error! status: 502'), 'db.connection.unavailable', 503, true],
    [new Error('HTTP error! status: 429'), 'db.connection.unavailable', 503, true],
    [new Error('No response body'), 'db.connection.unavailable', 503, true],
    [new Error('No cursor response received'), 'db.connection.unavailable', 503, true],
    [
      new Error('error sending request for url (https://db.turso.io)'),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error('stream closed'), { code: 'HRANA_STREAM_CLOSED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(sentinel), { code: 'ENETUNREACH' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(sentinel), { code: 'EAI_AGAIN' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [new Error('network reset'), 'db.tx.unknown_commit_outcome', 500, false, { commitPhase: true }],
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
    // Schema/syntax faults -> 500 non-retryable, never 503
    [new Error(`no such table: ${sentinel}`), 'db.query.failed', 500, false],
    [new Error(`near "${sentinel}": syntax error`), 'db.query.failed', 500, false],
    [
      Object.assign(new Error(`Failed query: UPDATE cancellations SET aborted = 1 ${sentinel}`), {
        name: 'DrizzleQueryError',
        cause: Object.assign(new Error(`Cancellation timed out ${sentinel}`), { errcode: 1811 }),
      }),
      'db.query.failed',
      500,
      false,
    ],
  ];

  for (const [input, expectedCode, expectedStatus, expectedRetryable, opts] of cases) {
    const mapped = mapTursoError(input, { target: 'main', ...opts });
    assertEquals(mapped.code, expectedCode, String(input));
    assertEquals(mapped.status, expectedStatus, String(input));
    assertEquals(mapped.retryable, expectedRetryable, String(input));
    assertEquals(mapped.message.includes(sentinel), false);
  }
});

Deno.test('mapTursoError reads a closed handle and a failed prepare in every mode', () => {
  for (const mode of ['Local', 'External', 'Sync'] as const) {
    const closed = mapTursoError(new TypeError('The database connection is not open'), { mode });
    assertEquals(closed.code, 'db.connection.unavailable', mode);
    const locked = mapTursoError(new Error('prepare failed: database is locked'), { mode });
    assertEquals(locked.code, 'db.connection.timeout', mode);
    const missing = mapTursoError(
      new Error('prepare failed: no such table: database is locked'),
      { mode },
    );
    assertEquals(missing.code, 'db.query.failed', mode);
  }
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

    // B2: execute(d => d.transaction(fn)) must not deadlock, rolls back cleanly, and preserves callback error identity.
    class TursoDomainError extends Error {}
    const innerErr = new TursoDomainError('rollback savepoint');
    const outerErr = new TursoDomainError('rollback outer');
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
        assertEquals(caughtInner instanceof TursoDomainError, true);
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

Deno.test('Turso adapter binds db.system.name=sqlite on spans and metrics when instrument() omits dialect and reports db.query.failed on missing table', async () => {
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
    target: turso({
      mode: 'Local',
      connection: ':memory:',
      telemetry,
      defaultOperation: 'orders.op',
    }),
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

Deno.test('openTursoConnection (External) routes through /v3/cursor without patching globalThis.fetch', async () => {
  const origFetch = globalThis.fetch;
  let fetchIdentityPreserved = true;
  let cursorCalls = 0;
  let cursorResponseMode: 'plain' | 'json_no_status' | 'empty_200' = 'plain';
  let nextStatus = 503;

  const server = Deno.serve(
    { port: 0, hostname: '127.0.0.1', onListen() {} },
    (req) => {
      if (globalThis.fetch !== origFetch) fetchIdentityPreserved = false;
      const pathname = new URL(req.url).pathname;
      if (pathname === '/v3/pipeline') {
        return Response.json({
          baton: null,
          base_url: null,
          results: [
            {
              type: 'ok',
              response: {
                type: 'describe',
                result: {
                  params: [],
                  cols: [{ name: 'ok', decltype: 'INTEGER' }],
                  is_explain: false,
                  is_readonly: true,
                },
              },
            },
            { type: 'ok', response: { type: 'get_autocommit', is_autocommit: true } },
          ],
        });
      }
      if (pathname === '/v3/cursor') {
        cursorCalls++;
        if (cursorResponseMode === 'empty_200') {
          return new Response('', { status: 200 });
        }
        if (cursorResponseMode === 'json_no_status') {
          return new Response(JSON.stringify({ message: 'try later' }), {
            status: nextStatus,
            headers: { 'content-type': 'application/json' },
          });
        }
        return new Response('plain error body', {
          status: nextStatus,
          headers: { 'content-type': 'text/plain' },
        });
      }
      return new Response('not found', { status: 404 });
    },
  );
  try {
    const conn = await openTursoConnection({
      target: 'main',
      mode: 'External',
      location: `http://127.0.0.1:${server.addr.port}`,
      authToken: 'test-token',
    });
    try {
      // Non-JSON /v3/cursor errors carry `HTTP error! status: N` from @tursodatabase/serverless.
      cursorResponseMode = 'plain';
      const cases = [
        [429, 'db.connection.unavailable', 503, true],
        [502, 'db.connection.unavailable', 503, true],
        [503, 'db.connection.unavailable', 503, true],
        [504, 'db.connection.timeout', 504, true],
        [408, 'db.connection.timeout', 504, true],
        [401, 'db.policy.denied', 403, false],
        [403, 'db.policy.denied', 403, false],
      ] as const;
      for (const [status, expectedCode, expectedHttp, expectedRetryable] of cases) {
        nextStatus = status;
        const err = await assertRejects(() => conn.all('SELECT 1 AS ok', [], 'object'), DbError);
        assertEquals(err.code, expectedCode, `plain /v3/cursor HTTP ${status}`);
        assertEquals(err.status, expectedHttp, `plain /v3/cursor HTTP ${status}`);
        assertEquals(err.retryable, expectedRetryable, `plain /v3/cursor HTTP ${status}`);
      }

      // JSON /v3/cursor errors where @tursodatabase/serverless discards the HTTP status stay db.query.failed.
      cursorResponseMode = 'json_no_status';
      nextStatus = 503;
      const strippedErr = await assertRejects(
        () => conn.all('SELECT 1 AS ok', [], 'object'),
        DbError,
      );
      assertEquals(strippedErr.code, 'db.query.failed');
      assertEquals(strippedErr.status, 500);
      assertEquals(strippedErr.retryable, false);

      // Empty 200 cursor response (`No cursor response received`) is a transport error -> 503 unavailable.
      cursorResponseMode = 'empty_200';
      const emptyErr = await assertRejects(
        () => conn.all('SELECT 1 AS ok', [], 'object'),
        DbError,
      );
      assertEquals(emptyErr.code, 'db.connection.unavailable');
      assertEquals(emptyErr.status, 503);
      assertEquals(emptyErr.retryable, true);

      assertEquals(cursorCalls, cases.length + 2);
      assertEquals(fetchIdentityPreserved, true);
      assertEquals(globalThis.fetch, origFetch);
    } finally {
      await conn.close();
    }
  } finally {
    await server.shutdown();
  }
});

Deno.test('openTursoConnection (Local) matches only anchored engine messages and keeps trigger/table text as 500 db.query.failed', async () => {
  const conn = await openTursoConnection({
    target: 'main',
    mode: 'Local',
    location: ':memory:',
  });
  try {
    await conn.exec(`
      CREATE TABLE trig_items (
        id INTEGER PRIMARY KEY,
        uniq TEXT UNIQUE,
        note TEXT NOT NULL
      );
      CREATE TRIGGER tr_abort BEFORE INSERT ON trig_items
      WHEN NEW.id >= 100
      BEGIN
        SELECT RAISE(ABORT, NEW.note);
      END;
    `);

    // Real anchored engine constraint still maps cleanly.
    await conn.run('INSERT INTO trig_items (id, uniq, note) VALUES (?, ?, ?)', [1, 'a', 'ok']);
    const realUnique = await assertRejects(
      () => conn.run('INSERT INTO trig_items (id, uniq, note) VALUES (?, ?, ?)', [2, 'a', 'ok']),
      DbError,
    );
    assertEquals(realUnique.code, 'db.constraint.unique');
    assertEquals(realUnique.status, 409);

    // Non-engine trigger messages and echoed user data stay 500 db.query.failed.
    const triggerNotes = [
      '401 records',
      'Cancellation timed out',
      'bad note: database is locked',
      'bad note: UNIQUE constraint failed: fake',
      'SQLITE_READONLY',
      'database is closed',
      'The database connection is not open',
      'integer overflow',
    ] as const;
    for (let i = 0; i < triggerNotes.length; i++) {
      const note = triggerNotes[i]!;
      const err = await assertRejects(
        () =>
          conn.run('INSERT INTO trig_items (id, uniq, note) VALUES (?, ?, ?)', [
            100 + i,
            `u_${i}`,
            note,
          ]),
        DbError,
      );
      assertEquals(err.code, 'db.query.failed', `trigger note=${note}`);
      assertEquals(err.status, 500, `trigger note=${note}`);
      assertEquals(err.retryable, false, `trigger note=${note}`);
    }

    // Missing tables named after remote/lock phrases stay 500 db.query.failed in Local mode.
    for (
      const tableName of [
        'unauthorized',
        'forbidden',
        'invalid_token',
        'timed out',
        'database is locked',
        'connection lost',
      ] as const
    ) {
      const err = await assertRejects(
        () => conn.all(`SELECT * FROM "${tableName}"`, [], 'object'),
        DbError,
      );
      assertEquals(err.code, 'db.query.failed', `missing table=${tableName}`);
      assertEquals(err.status, 500, `missing table=${tableName}`);
      assertEquals(err.retryable, false, `missing table=${tableName}`);
    }
  } finally {
    await conn.close();
  }
});
