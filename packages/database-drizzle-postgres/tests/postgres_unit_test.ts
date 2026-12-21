import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { withDbExecutionContext } from '@netscript/database/runtime';
import { PgDialect, pgTable, text, vector } from 'drizzle-orm/pg-core';
import {
  defineAppDatabase,
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapPostgresError,
  postgres,
  postgresCapabilities,
} from '../mod.ts';
import { buildPostgresDatabaseDefinition } from '../src/application/database.ts';
import { buildSystemDbCapability } from '../src/application/system-db.ts';
import type { SystemDbAuditEntry } from '../src/domain/audit.ts';
import {
  pgIdentifier,
  quoteIdent,
  quoteLiteral,
  targetIdentifier,
} from '../src/domain/identifiers.ts';
import {
  citext,
  citextExtension,
  cosineSimilarity,
  l2Similarity,
  pgVectorExtension,
  postgisExtension,
  stDWithin,
  stIntersects,
  stMakeEnvelope,
  stSrid,
  stX,
  stY,
} from '../src/extensions/mod.ts';
import type { PostgresClientPort, PostgresPoolPort } from '../src/ports/pool.ts';
import {
  buildPrincipalProvisioningSql,
  TENANT_ROLE_NAME,
  TENANT_SETTING_KEY,
} from '../src/rls/mod.ts';

const SENTINELS = [
  'SECRET_PARAM_9F42A1',
  'SECRET_DETAIL_7B11C3',
  'SECRET_HINT_8D09E2',
  'SECRET_PWD_55AACC',
  'postgres://admin:SECRET_PWD_55AACC@db.internal:5432/prod',
  'SELECT * FROM secrets WHERE token = SECRET_PARAM_9F42A1',
];

function assertNoSentinels(value: unknown): void {
  const serialized = value instanceof Error
    ? JSON.stringify({
      name: value.name,
      message: value.message,
      code: (value as { code?: unknown }).code,
      target: (value as { target?: unknown }).target,
      space: (value as { space?: unknown }).space,
      cause: (value as { cause?: unknown }).cause,
    })
    : JSON.stringify(value);
  for (const sentinel of SENTINELS) {
    assertFalse(serialized.includes(sentinel), `Leaked sentinel ${sentinel} in ${serialized}`);
  }
}

Deno.test('mapPostgresError implements the closed SQLSTATE table aligned with W2 sanitize.ts and leaks zero sentinels', () => {
  // DbError passthrough
  const original = new DbError('db.constraint.unique', { target: 'main', space: 'orders' });
  assertEquals(mapPostgresError(original), original);

  // SQLSTATE matrix
  const matrix: readonly [
    string,
    string,
    { commitPhase?: boolean; rlsContext?: boolean; msg?: string }?,
  ][] = [
    ['23505', 'db.constraint.unique'],
    ['23503', 'db.constraint.foreign_key'],
    ['23514', 'db.constraint.check'],
    ['23502', 'db.constraint.check'],
    ['40001', 'db.tx.serialization_failure'],
    ['40P01', 'db.tx.deadlock_detected'],
    ['57014', 'db.connection.timeout'],
    ['QUERY_TIMEOUT', 'db.connection.timeout'],
    ['08000', 'db.connection.unavailable'],
    ['08001', 'db.connection.unavailable'],
    ['08003', 'db.connection.unavailable'],
    ['08006', 'db.connection.unavailable'],
    ['08007', 'db.connection.unavailable'],
    ['57P01', 'db.connection.unavailable'],
    ['57P02', 'db.connection.unavailable'],
    ['57P03', 'db.connection.unavailable'],
    // Bare 42501 without RLS policy evidence -> db.policy.denied (aligned with W2 sanitize.ts)
    ['42501', 'db.policy.denied'],
    ['42501', 'db.policy.denied', { rlsContext: true, msg: 'permission denied for table orders' }],
    // 42501 with rlsContext + RLS policy diagnostic -> db.rls.denied
    [
      '42501',
      'db.rls.denied',
      { rlsContext: true, msg: 'new row violates row-level security policy for table "orders"' },
    ],
    // Unknown SQLSTATE -> db.connection.unavailable
    ['99999', 'db.connection.unavailable'],
  ];

  for (const [code, expected, opts] of matrix) {
    const inner = Object.assign(
      new Error(
        `${opts?.msg ?? 'driver failure'} ${SENTINELS[0]} ${SENTINELS[4]}`,
      ),
      {
        code,
        detail: `Key (secret)=(${SENTINELS[1]}) already exists`,
        hint: `Try ${SENTINELS[2]}`,
        query: SENTINELS[5],
        params: [SENTINELS[0]],
      },
    );
    // Test both direct and nested cause (DrizzleQueryError-style wrapper)
    const wrapped = new Error(`Failed query: ${SENTINELS[5]}`, { cause: inner });
    for (const err of [inner, wrapped]) {
      const mapped = mapPostgresError(err, {
        target: 'main',
        space: 'orders',
        commitPhase: opts?.commitPhase,
        rlsContext: opts?.rlsContext,
      });
      assertEquals(mapped.code, expected, `code=${code}`);
      assertEquals(mapped.target, 'main');
      assertEquals(mapped.space, 'orders');
      assertNoSentinels(mapped);
    }
  }

  // AbortError -> db.connection.timeout
  const abortMapped = mapPostgresError(new DOMException(`aborted ${SENTINELS[0]}`, 'AbortError'), {
    target: 'main',
  });
  assertEquals(abortMapped.code, 'db.connection.timeout');
  assertNoSentinels(abortMapped);

  // Connection lost outside COMMIT vs during COMMIT
  const lostErr = Object.assign(new Error(`Connection closed unexpectedly ${SENTINELS[4]}`), {
    code: '08006',
  });
  assertEquals(
    mapPostgresError(lostErr, { target: 'main', commitPhase: false }).code,
    'db.connection.unavailable',
  );
  const unknownCommit = mapPostgresError(lostErr, { target: 'main', commitPhase: true });
  assertEquals(unknownCommit.code, 'db.tx.unknown_commit_outcome');
  assertNoSentinels(unknownCommit);
});

Deno.test('fromAspire normalizes URI and ADO.NET connection strings and refuses malformed/missing values without echoing credentials', () => {
  const key = 'ConnectionStrings__w3unit';
  try {
    Deno.env.delete(key);
    const missing = fromAspire('w3unit');
    const missingErr = assertThrows(() => missing(), DbError);
    assertEquals(missingErr.code, 'db.connection.unavailable');
    assertEquals(missingErr.target, 'w3unit');

    // Valid ADO.NET key/value string
    Deno.env.set(
      key,
      'Host=127.0.0.1;Port=5432;Database=appdb;Username=app;Password=pw123;SSL Mode=Disable',
    );
    const normalized = fromAspire('w3unit')();
    assert(normalized.startsWith('postgres://') || normalized.startsWith('postgresql://'));
    assert(normalized.includes('127.0.0.1:5432/appdb'));

    // Valid URI
    Deno.env.set(key, 'postgres://app:pw123@127.0.0.1:5432/appdb');
    assert(fromAspire('w3unit')().includes('127.0.0.1:5432/appdb'));

    // Malformed value containing credential sentinel -> never echoes secret
    Deno.env.set(key, `not-a-valid-connection-string://${SENTINELS[3]}@bad:port/db`);
    const badErr = assertThrows(() => fromAspire('w3unit')(), DbError);
    assertEquals(badErr.code, 'db.connection.unavailable');
    assertEquals(badErr.target, 'w3unit');
    assertNoSentinels(badErr);

    // Invalid target name refused
    assertThrows(() => fromAspire('bad target; DROP TABLE x'), TypeError);
  } finally {
    Deno.env.delete(key);
  }
});

Deno.test('postgresCapabilities matches the verified PG 18 pure-TS adapter contract', () => {
  assertEquals(postgresCapabilities, {
    dialect: 'postgres',
    schemas: true,
    rls: true,
    cdc: true,
    batchSingleRtt: true,
    pipeline: true,
    parallel: true,
    returning: true,
    skipLocked: true,
    effectDriver: true,
    embeddedSync: false,
  });
});

Deno.test('pipeline() and parallel() refuse inside active transaction and on RLS-enabled spaces with zero pool acquisition', async () => {
  let acquireCount = 0;
  let queryCount = 0;
  const fakeClient: PostgresClientPort = {
    rawConnection: {},
    backendPid: 1001,
    closed: false,
    inTransaction: false,
    query: <Row = Record<string, unknown>>() => {
      queryCount++;
      return Promise.resolve({ rows: [] as Row[], rowCount: 0 });
    },
    runInstrumented: (_op, _meta, work) => Promise.resolve(work()),
    destroy: () => Promise.resolve(),
  };
  const fakePool: PostgresPoolPort = {
    target: 'main',
    acquire: () => {
      acquireCount++;
      return Promise.resolve(fakeClient);
    },
    release: () => {},
    outsideTransaction: async (fn) => await fn(fakeClient),
    poolCounts: () => ({ connections: 1, pendingRequests: 0 }),
    end: () => Promise.resolve(),
  };

  const plain = defineDbSpace('plain', { schema: {} });
  const rlsSpace = defineDbSpace('orders', { schema: {}, rls: { enabled: true } });

  const def = buildPostgresDatabaseDefinition(
    {
      targets: { main: postgres({ connection: 'postgres://app:pw@127.0.0.1:5432/app' }) },
      spaces: { main: [plain, rlsSpace] },
    },
    {
      createPool: () => fakePool,
      createGuardedDb: () => ({}),
    },
  );
  const db = await def.connect();

  try {
    // 1. RLS space refuses pipeline and parallel with ZERO acquires / ZERO queries
    const errPipeRls = await assertRejects(
      () => db.spaces.orders.pipeline(() => Promise.resolve('nope')),
      DbError,
    );
    assertEquals(errPipeRls.code, 'db.capability.unsupported');
    const errParRls = await assertRejects(
      () => db.spaces.orders.parallel(() => Promise.resolve('nope')),
      DbError,
    );
    assertEquals(errParRls.code, 'db.capability.unsupported');
    assertEquals(acquireCount, 0);
    assertEquals(queryCount, 0);

    // 2. Inside active transaction, pipeline and parallel on plain space refuse with db.tx.context_mismatch
    await db.transaction(async () => {
      const queriesBefore = queryCount;
      const errPipeTx = await assertRejects(
        () => db.spaces.plain.pipeline(() => Promise.resolve('nope')),
        DbError,
      );
      assertEquals(errPipeTx.code, 'db.tx.context_mismatch');
      const errParTx = await assertRejects(
        () => db.spaces.plain.parallel(() => Promise.resolve('nope')),
        DbError,
      );
      assertEquals(errParTx.code, 'db.tx.context_mismatch');
      assertEquals(queryCount, queriesBefore);
    }, { spaces: ['plain'] });

    // 3. RLS space without tenant context refuses BEFORE pool checkout
    const acquiresBeforeRls = acquireCount;
    const errNoTenant = await assertRejects(
      () => db.spaces.orders.execute(() => Promise.resolve('nope')),
      DbError,
    );
    assertEquals(errNoTenant.code, 'db.rls.denied');
    assertEquals(acquireCount, acquiresBeforeRls);

    // 4. Blank tenantId refuses BEFORE pool checkout
    const errBlankTenant = await assertRejects(
      () =>
        withDbExecutionContext(
          { tenantId: '   ' },
          () => db.spaces.orders.execute(() => Promise.resolve('nope')),
        ),
      DbError,
    );
    assertEquals(errBlankTenant.code, 'db.rls.denied');
    assertEquals(acquireCount, acquiresBeforeRls);
  } finally {
    await db.close();
  }
});

Deno.test('SystemDbCapability enforces allowlist, non-empty actor, fail-closed audit sink, and rollback audit durability', async () => {
  const executedQueries: string[] = [];
  let acquires = 0;
  const fakeClient: PostgresClientPort = {
    rawConnection: {},
    backendPid: 2002,
    closed: false,
    inTransaction: false,
    query: <Row = Record<string, unknown>>(sqlText: string) => {
      executedQueries.push(sqlText);
      return Promise.resolve({ rows: [{ ok: 1 } as unknown as Row], rowCount: 1 });
    },
    runInstrumented: (_op, _meta, work) => Promise.resolve(work()),
    destroy: () => Promise.resolve(),
  };
  const fakePool: PostgresPoolPort = {
    target: 'main',
    acquire: () => {
      acquires++;
      return Promise.resolve(fakeClient);
    },
    release: () => {},
    outsideTransaction: async (fn) => await fn(fakeClient),
    poolCounts: () => ({ connections: 1, pendingRequests: 0 }),
    end: () => Promise.resolve(),
  };

  const entries: SystemDbAuditEntry[] = [];
  let sinkShouldFail = false;
  const cap = buildSystemDbCapability({
    target: 'main',
    pool: fakePool,
    allowedOperations: ['workers.claim_loop', 'sagas.dispatch'],
    auditSink: {
      record(entry) {
        if (sinkShouldFail) return Promise.reject(new Error('audit disk full'));
        entries.push(entry);
        return Promise.resolve();
      },
    },
  });

  // (a) Unregistered operation denied pre-DB and pre-audit
  let ran = false;
  const errOp = await assertRejects(
    () =>
      cap.run({ operation: 'admin.drop_everything', actor: 'svc-worker' }, () => {
        ran = true;
        return Promise.resolve('bad');
      }),
    DbError,
  );
  assertEquals(errOp.code, 'db.policy.denied');
  assertFalse(ran);
  assertEquals(acquires, 0);
  assertEquals(entries.length, 0);

  // (b) Blank / NUL actor denied pre-DB
  for (const badActor of ['', '   ', 'svc\0injected']) {
    const errActor = await assertRejects(
      () =>
        cap.run({ operation: 'workers.claim_loop', actor: badActor }, () => {
          ran = true;
          return Promise.resolve('bad');
        }),
      DbError,
    );
    assertEquals(errActor.code, 'db.policy.denied');
  }
  assertFalse(ran);
  assertEquals(acquires, 0);

  // (c) Failing audit sink refuses BEFORE running privileged callback
  sinkShouldFail = true;
  const errSink = await assertRejects(
    () =>
      cap.run({ operation: 'workers.claim_loop', actor: 'svc-worker' }, () => {
        ran = true;
        return Promise.resolve('bad');
      }),
    DbError,
  );
  assertEquals(errSink.code, 'db.policy.denied');
  assertFalse(ran);
  assertEquals(acquires, 0);

  // (d) Callback failure rolls back AND still records 'started' + 'failed' audit entries
  sinkShouldFail = false;
  await assertRejects(
    () =>
      cap.run(
        { operation: 'sagas.dispatch', actor: 'svc-saga', reason: 'outbox-poll' },
        () => Promise.reject(Object.assign(new Error('boom'), { code: '40001' })),
      ),
    DbError,
  );
  assertEquals(entries.map((e) => e.outcome), ['started', 'failed']);
  assertEquals(entries[0].operation, 'sagas.dispatch');
  assertEquals(entries[0].actor, 'svc-saga');
  assertEquals(entries[0].reason, 'outbox-poll');
  assertEquals(entries[0].auditId, entries[1].auditId);
  assert(executedQueries.includes('BEGIN'));
  assert(executedQueries.includes('ROLLBACK'));

  // (e) Happy path commits and writes 'started' + 'committed'
  entries.length = 0;
  executedQueries.length = 0;
  const result = await cap.run(
    { operation: 'workers.claim_loop', actor: 'svc-worker' },
    async (tx) => {
      const r = await tx.query<{ ok: number }>('SELECT 1 AS ok');
      return r.rows[0].ok;
    },
  );
  assertEquals(result, 1);
  assertEquals(entries.map((e) => e.outcome), ['started', 'committed']);
  assert(executedQueries.includes('COMMIT'));
});

Deno.test('identifier validation, SQL quoting, and buildPrincipalProvisioningSql refuse injection', () => {
  assertEquals(pgIdentifier('orders_v1', 'schema'), 'orders_v1');
  assertEquals(quoteIdent('orders_v1', 'schema'), '"orders_v1"');
  assertEquals(quoteLiteral("o'clock"), "'o''clock'");
  assertEquals(targetIdentifier('main_ro-1'), 'main_ro-1');

  for (const bad of ['', '1bad', 'a; DROP TABLE x', 'a"b', 'a\0b', 'a'.repeat(64)]) {
    assertThrows(() => pgIdentifier(bad, 'schema'), TypeError);
  }
  assertThrows(() => quoteLiteral('bad\0val'), TypeError);

  const stmts = buildPrincipalProvisioningSql({
    tenantRuntimeRole: 'app_runtime',
    replicationReaderRole: 'app_repl',
    schemas: ['orders'],
    rlsTables: [{ schema: 'orders', table: 'items' }],
    tableGrants: [{ schema: 'orders', table: 'items', privileges: ['SELECT', 'INSERT'] }],
    passwords: { tenantRuntime: 'rt-pass', replicationReader: 'rep-pass' },
  });
  assert(stmts.some((s) => s.includes('NOLOGIN NOSUPERUSER') && s.includes(TENANT_ROLE_NAME)));
  assert(
    stmts.some((s) => s.includes('GRANT "netscript_app_tenant" TO "app_runtime" WITH SET TRUE')),
  );
  assert(stmts.some((s) => s.includes('REPLICATION NOBYPASSRLS')));
  assert(stmts.some((s) => s.includes('ALTER TABLE "orders"."items" ENABLE ROW LEVEL SECURITY')));
  assert(stmts.some((s) => s.includes('ALTER TABLE "orders"."items" FORCE ROW LEVEL SECURITY')));
  assertEquals(TENANT_SETTING_KEY, 'netscript.tenant_id');

  // Bad role/schema/table rejected
  assertThrows(
    () =>
      buildPrincipalProvisioningSql({
        tenantRuntimeRole: 'bad;role',
        schemas: ['orders'],
      }),
    TypeError,
  );
});

Deno.test('extension descriptors and custom SQLWrapper operators generate expected parameterized SQL fragments', () => {
  const vecExt = pgVectorExtension({ schema: 'public', version: '1.0.0' });
  const gisExt = postgisExtension({ schema: 'public' });
  const ciExt = citextExtension({ schema: 'public' });

  assertEquals(vecExt.name, 'vector');
  assertEquals(vecExt.generatesCreateExtension, false);
  assertEquals(vecExt.version, '1.0.0');
  assertEquals(vecExt.dto.vector.parse([1, 2, 3]), [1, 2, 3]);
  assertEquals(vecExt.dto.sparsevec.parse('{1:1,2:2}/4'), '{1:1,2:2}/4');
  assertEquals(vecExt.dto.bit.parse('0101'), '0101');

  assertEquals(gisExt.name, 'postgis');
  assertEquals(gisExt.generatesCreateExtension, false);
  assertEquals(gisExt.kitFilter, ['spatial_ref_sys', 'geography_columns', 'geometry_columns']);
  assertEquals(gisExt.dto.point.parse({ x: 8.54, y: 47.37 }), { x: 8.54, y: 47.37 });

  assertEquals(ciExt.name, 'citext');
  assertEquals(ciExt.generatesCreateExtension, false);
  assertEquals(ciExt.dto.text.parse('Hello'), 'Hello');

  const docs = pgTable('docs', {
    embedding: vector('embedding', { dimensions: 3 }),
    email: citext('email'),
    loc: text('loc'),
  });
  const dialect = new PgDialect();

  const cos = dialect.sqlToQuery(cosineSimilarity(docs.embedding, [1, 0, 0]).getSQL());
  assertEquals(cos.sql, '1 - ("docs"."embedding" <=> $1)');
  assertEquals(cos.params, ['[1,0,0]']);

  const l2 = dialect.sqlToQuery(l2Similarity(docs.embedding, [0, 1, 0]).getSQL());
  assertEquals(l2.sql, '1.0 / (1.0 + ("docs"."embedding" <-> $1))');
  assertEquals(l2.params, ['[0,1,0]']);

  const env = stMakeEnvelope({ minX: 8, minY: 47, maxX: 9, maxY: 48 });
  assertEquals(dialect.sqlToQuery(env).sql, 'ST_MakeEnvelope($1, $2, $3, $4, $5)');
  assertEquals(dialect.sqlToQuery(env).params, [8, 47, 9, 48, 4326]);

  assertEquals(dialect.sqlToQuery(stSrid(docs.loc).getSQL()).sql, 'ST_SRID("docs"."loc")');
  assertEquals(dialect.sqlToQuery(stX(docs.loc).getSQL()).sql, 'ST_X("docs"."loc")');
  assertEquals(dialect.sqlToQuery(stY(docs.loc).getSQL()).sql, 'ST_Y("docs"."loc")');
  assertEquals(
    dialect.sqlToQuery(stIntersects(docs.loc, env).getSQL()).sql,
    'ST_Intersects("docs"."loc", ST_MakeEnvelope($1, $2, $3, $4, $5))',
  );
  assertEquals(
    dialect.sqlToQuery(stDWithin(docs.loc, env, 0.5).getSQL()).sql,
    'ST_DWithin("docs"."loc", ST_MakeEnvelope($1, $2, $3, $4, $5), $6)',
  );
  assertEquals(
    dialect.sqlToQuery(ciExt.helpers.eqIgnoreCase(docs.email, 'Alice@Example.com').getSQL()).sql,
    '"docs"."email" = $1::citext',
  );

  // Invalid numeric arguments refused
  assertThrows(() => stDWithin(docs.loc, env, -1), TypeError);
  assertThrows(() => stDWithin(docs.loc, env, Number.NaN), TypeError);
  assertThrows(
    () => stMakeEnvelope({ minX: Number.POSITIVE_INFINITY, minY: 0, maxX: 1, maxY: 1 }),
    TypeError,
  );
  assertThrows(
    () => stMakeEnvelope({ minX: 0, minY: 0, maxX: 1, maxY: 1, srid: -1 }),
    TypeError,
  );

  // Composition validation
  const space = defineDbSpace('orders', { schema: {} });
  const appDef = defineAppDatabase({
    target: postgres({ connection: 'postgres://u:p@127.0.0.1:5432/d' }),
    space,
  });
  assert(typeof appDef.connect === 'function');
  assertThrows(
    () =>
      defineDatabase({
        targets: { main: postgres({ connection: 'postgres://u:p@127.0.0.1:5432/d' }) },
        spaces: { unknown: [space] },
      }),
    TypeError,
  );
});
