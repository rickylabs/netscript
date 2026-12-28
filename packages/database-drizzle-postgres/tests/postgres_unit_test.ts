import { assert, assertEquals, assertFalse, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { withDbExecutionContext } from '@netscript/database/runtime';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import { eq, sql } from 'drizzle-orm';
import { integer, PgDialect, pgSchema, pgTable, text, vector } from 'drizzle-orm/pg-core';
import {
  defineAppDatabase,
  defineDatabase,
  defineDbSpace,
  fromAspire,
  mapPostgresError,
  postgres,
  postgresCapabilities,
} from '../mod.ts';
import {
  compilePreparedQuery,
  createGuardedDrizzleDatabase,
  createParallelDrizzleDatabase,
} from '../src/adapters/guarded-connection.ts';
import { buildPostgresDatabaseDefinition } from '../src/application/database.ts';
import { buildSystemDbCapability } from '../src/application/system-db.ts';
import type { SystemDbAuditEntry } from '../src/domain/audit.ts';
import { raisedByMigration } from '../src/domain/errors.ts';
import {
  pgIdentifier,
  quoteIdent,
  quoteLiteral,
  quotePhysicalName,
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
import { createPostgresErrors } from '../src/domain/errors.ts';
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

Deno.test('only the exception that a migration raises itself keeps its text', () => {
  const raised = {
    code: 'P0001',
    message: 'Column "a" differs',
    hint: 'Drop it',
    detail: 'row 1',
    where: 'PL/pgSQL function inline_code_block line 3 at RAISE',
  };
  for (const error of [raised, new Error('Failed query', { cause: raised })]) {
    assertEquals(raisedByMigration(error)?.message, 'Column "a" differs\nDrop it');
    // An application query never shows it.
    assertEquals(mapPostgresError(error).message, 'db.query.failed');
  }
  for (const code of ['42601', '23514', '57014', undefined]) {
    assertEquals(raisedByMigration({ ...raised, code }), undefined, code);
  }
  for (
    const where of [
      undefined,
      'PL/pgSQL function guard_t() line 3 at RAISE',
      'PL/pgSQL function inline_code_block() line 3 at RAISE',
      'PL/pgSQL function inline_code_block.guard_t() line 3 at RAISE',
      'PL/pgSQL function guard_t(inline_code_block) line 3 at RAISE',
      'PL/pgSQL function guard_t() line 3 at RAISE\nSQL statement "UPDATE t SET v = 1"\n' +
      'PL/pgSQL function inline_code_block line 1 at SQL statement',
    ]
  ) assertEquals(raisedByMigration({ ...raised, where }), undefined, where);
});

Deno.test('mapPostgresError implements the closed SQLSTATE table aligned with W2 sanitize.ts and leaks zero sentinels', () => {
  // DbError passthrough
  const original = new DbError('db.constraint.unique', { target: 'main', space: 'orders' });
  assertEquals(mapPostgresError(original), original);

  // SQLSTATE matrix
  const matrix: readonly [
    string,
    string,
    { commitPhase?: boolean; rlsContext?: boolean; msg?: string; routine?: string }?,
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
    // 42501 with rlsContext + locale-independent PG routine ('check_enable_rls') -> db.rls.denied
    [
      '42501',
      'db.rls.denied',
      {
        rlsContext: true,
        routine: 'check_enable_rls',
        msg: 'la requête serait affectée par une politique de sécurité',
      },
    ],
    // Class 23 constraint fallbacks
    ['23P01', 'db.constraint.unique'],
    ['23001', 'db.constraint.foreign_key'],
    ['23000', 'db.constraint.check'],
    ['40002', 'db.constraint.check'],
    // Explicit 400 allowlist (type, range, length, encoding, JSON text) -> 400 non-retryable
    ['22001', 'db.query.invalid_input'],
    ['22003', 'db.query.invalid_input'],
    ['22007', 'db.query.invalid_input'],
    ['22008', 'db.query.invalid_input'],
    ['22009', 'db.query.invalid_input'],
    ['22021', 'db.query.invalid_input'],
    ['22026', 'db.query.invalid_input'],
    ['22030', 'db.query.invalid_input'],
    ['22032', 'db.query.invalid_input'],
    ['22P02', 'db.query.invalid_input'],
    ['22P03', 'db.query.invalid_input'],
    ['22P05', 'db.query.invalid_input'],
    // Server expression / generic class 22 faults stay 500 (never 400)
    ['22012', 'db.query.failed'],
    ['22000', 'db.query.failed'],
    ['22023', 'db.query.failed'],
    ['2201W', 'db.query.failed'],
    // Entire class 08 connection exceptions
    ['08004', 'db.connection.unavailable'],
    ['08P01', 'db.connection.unavailable'],
    // Entire class 53 insufficient resources
    ['53000', 'db.connection.unavailable'],
    ['53100', 'db.connection.unavailable'],
    ['53200', 'db.connection.unavailable'],
    ['53300', 'db.connection.unavailable'],
    ['53400', 'db.connection.unavailable'],
    // Operator intervention & session termination
    ['57P04', 'db.connection.unavailable'],
    ['57P05', 'db.connection.unavailable'],
    // Lock, idle-in-tx, and PostgreSQL 17/18 transaction timeouts
    ['25P03', 'db.connection.timeout'],
    ['25P04', 'db.connection.timeout'],
    ['55P03', 'db.connection.timeout'],
    // Failover read-only (25006), stale prepared statement (26000), and RevalidateCachedQuery (0A000)
    ['25006', 'db.connection.unavailable'],
    ['26000', 'db.connection.unavailable'],
    ['0A000', 'db.connection.unavailable', { routine: 'RevalidateCachedQuery' }],
    ['0A000', 'db.query.failed'],
    // Class 58 system/IO errors (58P01 undefined_file stays 500; rest of class 58 unavailable)
    ['58000', 'db.connection.unavailable'],
    ['58030', 'db.connection.unavailable'],
    ['58P01', 'db.query.failed'],
    // Unknown database & statement completion unknown
    ['3D000', 'db.connection.unavailable'],
    ['40003', 'db.connection.unavailable'],
    ['40003', 'db.tx.unknown_commit_outcome', { commitPhase: true }],
    ['08006', 'db.tx.unknown_commit_outcome', { commitPhase: true }],
    ['53300', 'db.tx.unknown_commit_outcome', { commitPhase: true }],
    ['57P05', 'db.tx.unknown_commit_outcome', { commitPhase: true }],
    // 5-char POSIX socket error code (must not be mistaken for an unknown SQLSTATE)
    ['EPIPE', 'db.connection.unavailable'],
    ['EPIPE', 'db.tx.unknown_commit_outcome', { commitPhase: true }],
    // Authentication failures
    ['28000', 'db.policy.denied'],
    ['28P01', 'db.policy.denied'],
    // Schema and syntax faults -> 500 non-retryable, never 400 or 503
    ['42P01', 'db.query.failed'],
    ['42703', 'db.query.failed'],
    ['42601', 'db.query.failed'],
    // Application-raised SQL exceptions (even with deceptive timeout/connection/cancel messages)
    ['P0001', 'db.query.failed', {
      msg: 'Cancellation #42 is immutable; request timed out or aborted',
    }],
    ['23000', 'db.constraint.check', { msg: 'Cancellation #42 is immutable' }],
    ['P0000', 'db.query.failed'],
    ['P0004', 'db.query.failed'],
    // Unknown SQLSTATE -> db.query.failed (500 non-retryable, never 503)
    ['99999', 'db.query.failed'],
  ];

  // Non-SQLSTATE 5-char codes (EINTR/ESRCH/ERROR) must not shadow a cause error,
  // and `routine` must come from the same chain entry as the SQLSTATE.
  for (
    const [err, expectedCode] of [
      [
        Object.assign(new Error('interrupted'), {
          code: 'EINTR',
          cause: Object.assign(new Error('conn lost'), { code: '08006' }),
        }),
        'db.connection.unavailable',
      ],
      [
        Object.assign(new Error('no such process'), {
          code: 'ESRCH',
          cause: Object.assign(new Error('conn lost'), { code: '08006' }),
        }),
        'db.connection.unavailable',
      ],
      [
        Object.assign(new Error('generic wrapper'), {
          code: 'ERROR',
          cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }),
        }),
        'db.connection.unavailable',
      ],
      [
        Object.assign(new Error('feature unsupported'), {
          code: '0A000',
          cause: Object.assign(new Error('unrelated inner'), { routine: 'RevalidateCachedQuery' }),
        }),
        'db.query.failed',
      ],
    ] as const
  ) {
    const mapped = mapPostgresError(err, { target: 'main', space: 'orders' });
    assertEquals(mapped.code, expectedCode);
  }

  // DrizzleQueryError wrapper whose SQL names `cancellations` or `aborted` must not override SQLSTATE
  const drizzleWrappedP0001 = Object.assign(
    new Error(
      `Failed query: UPDATE cancellations SET aborted = true WHERE id = $1 ${SENTINELS[0]}`,
    ),
    {
      name: 'DrizzleQueryError',
      cause: Object.assign(new Error(`Cancellation is immutable ${SENTINELS[0]}`), {
        code: 'P0001',
      }),
    },
  );
  const mappedWrapped = mapPostgresError(drizzleWrappedP0001, { target: 'main', space: 'orders' });
  assertEquals(mappedWrapped.code, 'db.query.failed');
  assertEquals(mappedWrapped.status, 500);
  assertEquals(mappedWrapped.retryable, false);
  assertNoSentinels(mappedWrapped);

  for (const [code, expected, opts] of matrix) {
    const inner = Object.assign(
      new Error(
        `${opts?.msg ?? 'driver failure'} ${SENTINELS[0]} ${SENTINELS[4]}`,
      ),
      {
        code,
        ...(opts?.routine ? { routine: opts.routine } : {}),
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

  // Socket, DNS, TLS, pool exhaustion, and Drizzle connection-lost mark -> db.connection.unavailable
  const connectionCases: readonly [unknown, string, number, boolean][] = [
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'ENETUNREACH' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'ECONNABORTED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'EAI_AGAIN' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'ECONNREFUSED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'ERR_TLS_CERT_ALTNAME_INVALID' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'CERT_HAS_EXPIRED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(`invalid peer certificate ${SENTINELS[0]}`), { name: 'InvalidData' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), { code: 'POOL_EXHAUSTED' }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [new Error(`pool is closed ${SENTINELS[0]}`), 'db.connection.unavailable', 503, true],
    [
      new Error(`@drizzle/postgres: pool acquire timed out after 5000ms ${SENTINELS[0]}`),
      'db.connection.timeout',
      504,
      true,
    ],
    [
      Object.assign(new Error(SENTINELS[0]), {
        [Symbol.for('@drizzle-team/postgres/connectionLost')]: true,
      }),
      'db.connection.unavailable',
      503,
      true,
    ],
    [new Error(`unexpected query failure ${SENTINELS[0]}`), 'db.query.failed', 500, false],
  ];
  for (const [err, expectedCode, expectedStatus, expectedRetryable] of connectionCases) {
    const mapped = mapPostgresError(err, { target: 'main', space: 'orders' });
    assertEquals(mapped.code, expectedCode);
    assertEquals(mapped.status, expectedStatus);
    assertEquals(mapped.retryable, expectedRetryable);
    assertNoSentinels(mapped);
  }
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
    commit: () => Promise.resolve({ outcome: 'committed' }),
    rollback: () => Promise.resolve(true),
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
    commit: () => {
      executedQueries.push('COMMIT');
      return Promise.resolve({ outcome: 'committed' });
    },
    rollback: () => {
      executedQueries.push('ROLLBACK');
      return Promise.resolve(true);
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
  const boom = Object.assign(new Error('boom'), { code: '40001' });
  const caught = await assertRejects(
    () =>
      cap.run(
        { operation: 'sagas.dispatch', actor: 'svc-saga', reason: 'outbox-poll' },
        () => Promise.reject(boom),
      ),
  );
  assert(caught === boom);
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
  // The name of a table keeps what the application gave it, and the quotes keep it one name.
  assertEquals(
    quotePhysicalName('Order "Item"; DROP TABLE x', 'table'),
    '"Order ""Item""; DROP TABLE x"',
  );
  for (const bad of ['', 'a\0b', 'é'.repeat(32)]) {
    assertThrows(() => quotePhysicalName(bad, 'table'), TypeError);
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
  assert(
    stmts.some((s) =>
      s.includes(`CREATE ROLE "${TENANT_ROLE_NAME}" NOLOGIN NOCREATEDB NOCREATEROLE NOINHERIT`) &&
      s.includes('IF r.rolsuper THEN ALTER ROLE') &&
      s.includes('IF r.rolbypassrls THEN ALTER ROLE')
    ),
  );
  assert(
    stmts.some((s) => s.includes('GRANT "netscript_app_tenant" TO "app_runtime" WITH SET TRUE')),
  );
  assert(
    stmts.some((s) =>
      s.includes('CREATE ROLE "app_repl" LOGIN NOCREATEDB NOCREATEROLE NOINHERIT') &&
      s.includes('ALTER ROLE "app_repl" REPLICATION;') &&
      s.includes('ALTER ROLE "app_repl" BYPASSRLS;') &&
      s.includes('EXCEPTION WHEN insufficient_privilege THEN')
    ),
  );
  // Managed PG safety: never unconditionally ALTER ROLE with NOSUPERUSER when attributes already match.
  assertFalse(stmts.some((s) => s.includes('ELSE\n    ALTER ROLE')));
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
  // Colliding role names must be refused so BYPASSRLS can never leak onto tenant/runtime roles (M2).
  assertThrows(
    () =>
      buildPrincipalProvisioningSql({
        tenantRuntimeRole: 'shared_role',
        replicationReaderRole: 'shared_role',
        schemas: ['orders'],
      }),
    TypeError,
  );
  assertThrows(
    () =>
      buildPrincipalProvisioningSql({
        tenantRuntimeRole: 'app_runtime',
        replicationReaderRole: TENANT_ROLE_NAME,
        schemas: ['orders'],
      }),
    TypeError,
  );
  assertThrows(
    () =>
      buildPrincipalProvisioningSql({
        tenantRuntimeRole: TENANT_ROLE_NAME,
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

Deno.test('shared PgDialect reuse, guarded d.batch()/pipeline()/parallel(), space.prepare(), and dangling in-flight retirement', async () => {
  const items = pgSchema('plain').table('items', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
  });
  const secureItems = pgSchema('secure').table('items', {
    id: integer('id').primaryKey(),
    name: text('name').notNull(),
  });

  let acquireCount = 0;
  let pipelinedCount = 0;
  let destroyCount = 0;
  let pipelinedTxCalls = 0;
  const seenNames: (string | undefined)[] = [];
  const rawCalls: { sql: string; params: readonly unknown[]; name?: string }[] = [];

  const makeConn = (failOnSql?: string) => {
    const conn = {
      state: 'open',
      inTransaction: false,
      backendKey: { pid: 4001 },
      _wireCounters: { writes: 0, roundTrips: 0 },
      _pipelined<T>(fn: () => T): T {
        return fn();
      },
      pipelinedTransaction(
        _options: unknown,
        issue: (c: unknown) => Promise<unknown>[],
      ): Promise<unknown[]> {
        pipelinedTxCalls++;
        conn._wireCounters.writes += 1;
        conn._wireCounters.roundTrips += 1;
        return Promise.all(issue(conn));
      },
      query(sqlText: string, params: readonly unknown[] = [], opts?: Record<string, unknown>) {
        rawCalls.push({
          sql: sqlText,
          params,
          name: typeof opts?.name === 'string' ? opts.name : undefined,
        });
        seenNames.push(typeof opts?.name === 'string' ? opts.name : undefined);
        if (failOnSql && sqlText.includes(failOnSql)) {
          return Promise.reject(
            Object.assign(new Error(`boom ${SENTINELS[0]}`), {
              code: '23505',
              detail: `Key (${SENTINELS[1]})`,
            }),
          );
        }
        if (sqlText.includes('items')) {
          return Promise.resolve({
            rows: opts?.mode === 'array' ? [[1, 'widget']] : [{ id: 1, name: 'widget' }],
            rowCount: 1,
            command: 'SELECT',
            metrics: { statementName: opts?.name, prepared: true },
          });
        }
        return Promise.resolve({
          rows: [{ ok: 1 }],
          rowCount: 1,
          command: 'SELECT',
          metrics: { statementName: opts?.name, prepared: false },
        });
      },
      bulkInsert: () => Promise.resolve({ rows: [], rowCount: 0, command: 'INSERT' }),
      bulkUpdate: () => Promise.resolve({ rows: [], rowCount: 0, command: 'UPDATE' }),
    };
    return conn;
  };

  let activeConn = makeConn();
  const fakeClient: PostgresClientPort = {
    get rawConnection() {
      return activeConn;
    },
    backendPid: 4001,
    closed: false,
    get inTransaction() {
      return activeConn.inTransaction;
    },
    query: <Row = Record<string, unknown>>(
      sqlText: string,
      params: readonly unknown[] = [],
      opts?: { mode?: 'object' | 'array'; name?: string; shape?: unknown },
    ) =>
      activeConn.query(sqlText, params, opts as Record<string, unknown>) as unknown as Promise<{
        rows: readonly Row[];
        rowCount: number | null;
        command?: string | null;
      }>,
    commit: () => Promise.resolve({ outcome: 'committed' }),
    rollback: () => Promise.resolve(true),
    runInstrumented: (_op, _meta, work) => Promise.resolve(work()),
    destroy: () => {
      destroyCount++;
      return Promise.resolve();
    },
  };

  const fakePool: PostgresPoolPort = {
    target: 'main',
    acquire: () => {
      acquireCount++;
      return Promise.resolve(fakeClient);
    },
    release: () => {},
    outsideTransaction: async (fn) => await fn(fakeClient),
    queryPipelined: <Row = Record<string, unknown>>(
      sqlText: string,
      params: readonly unknown[] = [],
      opts?: { mode?: 'object' | 'array'; name?: string; shape?: unknown },
    ) => {
      pipelinedCount++;
      return activeConn.query(
        sqlText,
        params,
        opts as Record<string, unknown>,
      ) as unknown as Promise<{
        rows: readonly Row[];
        rowCount: number | null;
        command?: string | null;
      }>;
    },
    poolCounts: () => ({ connections: 1, pendingRequests: 0 }),
    end: () => Promise.resolve(),
  };

  const plainSpace = defineDbSpace('plain', { schema: { items } });
  const rlsSpace = defineDbSpace('secure', {
    schema: { secureItems },
    rls: { enabled: true },
  });

  // 1. Shared stateless PgDialect across separate guarded handles
  const db1 = createGuardedDrizzleDatabase(fakeClient, {
    target: 'main',
    space: 'plain',
    rlsActive: false,
    txDepth: 0,
    errors: createPostgresErrors('main'),
    assertActive: () => {},
    runNested: () => Promise.reject(new Error('unused')),
  });
  const db2 = createGuardedDrizzleDatabase(fakeClient, {
    target: 'main',
    space: 'plain',
    rlsActive: false,
    txDepth: 0,
    errors: createPostgresErrors('main'),
    assertActive: () => {},
    runNested: () => Promise.reject(new Error('unused')),
  });
  assert(
    Reflect.get(db1, 'dialect') === Reflect.get(db2, 'dialect'),
    'Guarded handles must reuse a single shared PgDialect instance',
  );

  // 2. Full space integration with real guarded/parallel/prepared adapters on fakePool
  const hookEvents: string[] = [];
  const hooks = createDbHooks([
    {
      name: 'audit',
      query: {
        beforeQuery: (ctx) => {
          hookEvents.push(`before:${ctx.operation}:${ctx.collection}`);
        },
        afterQuery: (ctx) => {
          hookEvents.push(`after:${ctx.operation}:${ctx.collection}`);
        },
        onError: (ctx) => {
          hookEvents.push(`error:${ctx.operation}:${ctx.collection}`);
        },
      },
    },
  ]);

  const fastDb = await buildPostgresDatabaseDefinition(
    {
      targets: { main: postgres({ connection: 'postgres://app:pw@127.0.0.1:5432/app' }) },
      spaces: { main: [plainSpace, rlsSpace] },
    },
    {
      createPool: () => fakePool,
      createGuardedDb: createGuardedDrizzleDatabase,
      createParallelDb: createParallelDrizzleDatabase,
      compilePreparedQuery,
    },
  ).connect();

  // space.prepare() refuses non-prepared builders and direct execution during build
  assertThrows(
    () =>
      fastDb.spaces.plain.prepare(
        ((d: ReturnType<typeof createGuardedDrizzleDatabase>) =>
          d.select().from(items)) as unknown as (
            d: ReturnType<typeof createGuardedDrizzleDatabase>,
          ) => { execute(): Promise<unknown> },
      ),
    TypeError,
  );
  assertThrows(
    () =>
      fastDb.spaces.plain.prepare((d) => {
        void (d as unknown as { $client: { query(): void } }).$client.query();
        return d.select().from(items).prepare('never');
      }),
    DbError,
  );

  // Standalone non-RLS space.prepare() uses queryPipelined fast path with ZERO pool.acquire()
  const byId = fastDb.spaces.plain.prepare((d) =>
    d
      .select({ id: items.id, name: items.name })
      .from(items)
      .where(eq(items.id, sql.placeholder('id')))
      .prepare('unit_item_by_id')
  );
  assertEquals(byId.name, 'unit_item_by_id');

  const rows = await byId.execute({ id: 1 });
  assertEquals(rows, [{ id: 1, name: 'widget' }]);
  assertEquals(acquireCount, 0);
  assertEquals(pipelinedCount, 1);
  assertEquals(rawCalls[rawCalls.length - 1]?.name, 'unit_item_by_id');
  assertEquals(rawCalls[rawCalls.length - 1]?.params, [1]);

  // space.prepare() on RLS space refuses missing tenant BEFORE pool checkout
  const rlsById = fastDb.spaces.secure.prepare((d) =>
    d
      .select({ id: secureItems.id, name: secureItems.name })
      .from(secureItems)
      .where(eq(secureItems.id, sql.placeholder('id')))
      .prepare('unit_rls_item')
  );
  const rlsMissing = await assertRejects(() => rlsById.execute({ id: 1 }), DbError);
  assertEquals(rlsMissing.code, 'db.rls.denied');
  assertEquals(acquireCount, 0);

  // space.prepare() inside active transaction uses the tx connection without extra acquire
  await fastDb.transaction(async () => {
    const acquiresInTx = acquireCount;
    const txRows = await byId.execute({ id: 1 });
    assertEquals(txRows, [{ id: 1, name: 'widget' }]);
    assertEquals(acquireCount, acquiresInTx);
  }, { spaces: ['plain'] });

  // d.batch() inside space.execute() runs pipelinedTransaction with bound space-prepared queries
  const batchRes = await fastDb.spaces.plain.execute((d) =>
    d.batch([byId.bind({ id: 1 }), d.select({ id: items.id, name: items.name }).from(items)], {
      isolation: 'repeatable read',
      readOnly: true,
      metrics: 'us',
    })
  );
  assertEquals(batchRes[0], [{ id: 1, name: 'widget' }]);
  assertEquals(batchRes[1], [{ id: 1, name: 'widget' }]);
  assertEquals(pipelinedTxCalls, 1);
  assertEquals(
    (batchRes as unknown as { metrics?: { roundTrips: number } }).metrics?.roundTrips,
    1,
  );

  // d.batch() inside active transaction rejects conflicting tx-start options
  await fastDb.transaction(async () => {
    const conflictErr = await assertRejects(
      () =>
        fastDb.spaces.plain.execute((d) =>
          d.batch([byId.bind({ id: 1 })], { isolation: 'serializable' })
        ),
      DbError,
    );
    assertEquals(conflictErr.code, 'db.tx.context_mismatch');
  }, { spaces: ['plain'] });

  // d.pipeline() and d.parallel() remain refused inside space.execute()
  await fastDb.spaces.plain.execute(async (d) => {
    const e1 = await assertRejects(() => d.pipeline([byId.bind({ id: 1 })]), DbError);
    assertEquals(e1.code, 'db.tx.context_mismatch');
    const e2 = await assertRejects(() => d.parallel([byId.bind({ id: 1 })]), DbError);
    assertEquals(e2.code, 'db.tx.context_mismatch');
  });

  // space.pipeline() and space.parallel() succeed and sanitize rejected errors with zero sentinels
  activeConn = makeConn('BROKEN_TABLE');
  const pipeSettled = await fastDb.spaces.plain.pipeline((d) =>
    d.pipeline([
      byId.bind({ id: 1 }),
      d.execute(sql`SELECT * FROM "BROKEN_TABLE"`),
      byId.bind({ id: 1 }),
    ])
  );
  assertEquals(pipeSettled.map((r) => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert(pipeSettled[1].status === 'rejected');
  assert(pipeSettled[1].reason instanceof DbError);
  assertEquals(pipeSettled[1].reason.code, 'db.constraint.unique');
  assertNoSentinels(pipeSettled[1].reason);

  const parSettled = await fastDb.spaces.plain.parallel((d) =>
    d.parallel([
      byId.bind({ id: 1 }),
      d.execute(sql`SELECT * FROM "BROKEN_TABLE"`),
    ])
  );
  assertEquals(parSettled.map((r) => r.status), ['fulfilled', 'rejected']);
  assert(parSettled[1].status === 'rejected');
  assert(parSettled[1].reason instanceof DbError);
  assertEquals(parSettled[1].reason.code, 'db.constraint.unique');
  assertNoSentinels(parSettled[1].reason);

  // Escaped handle from space.execute() / space.pipeline() / space.parallel() fails post-return
  let escapedExec: ReturnType<typeof createGuardedDrizzleDatabase> | undefined;
  let escapedPar: ReturnType<typeof createGuardedDrizzleDatabase> | undefined;
  activeConn = makeConn();
  await fastDb.spaces.plain.execute((d) => {
    escapedExec = d;
    return Promise.resolve();
  });
  await fastDb.spaces.plain.parallel((d) => {
    escapedPar = d;
    return Promise.resolve();
  });
  assertEquals(
    (await assertRejects(() => escapedExec!.batch([byId.bind({ id: 1 })]), DbError)).code,
    'db.tx.context_mismatch',
  );
  assertEquals(
    (await assertRejects(() => escapedPar!.parallel([byId.bind({ id: 1 })]), DbError)).code,
    'db.tx.context_mismatch',
  );

  // Dangling un-awaited in-flight query retires physical connection on execute() exit
  const pending = Promise.withResolvers<{ rows: unknown[]; rowCount: number }>();
  const danglingConn = {
    ...makeConn(),
    query: () => pending.promise,
  };
  activeConn = danglingConn as unknown as ReturnType<typeof makeConn>;
  const destroysBefore = destroyCount;
  await fastDb.spaces.plain.execute((d) => {
    void d.execute(sql`SELECT 1`).catch(() => {});
    return Promise.resolve();
  });
  assertEquals(destroyCount, destroysBefore + 1);
  pending.resolve({ rows: [], rowCount: 0 });

  // Hooks fire on hooked database for space.prepare() and d.batch()
  activeConn = makeConn();
  const hookedDb = await buildPostgresDatabaseDefinition(
    {
      targets: { main: postgres({ connection: 'postgres://app:pw@127.0.0.1:5432/app', hooks }) },
      spaces: { main: [plainSpace] },
    },
    {
      createPool: () => fakePool,
      createGuardedDb: createGuardedDrizzleDatabase,
      createParallelDb: createParallelDrizzleDatabase,
      compilePreparedQuery,
    },
  ).connect();
  const hookedPrepared = hookedDb.spaces.plain.prepare((d) =>
    d.select({ id: items.id, name: items.name }).from(items).prepare('hooked_q')
  );
  await hookedPrepared.execute();
  assertEquals(hookEvents, ['before:SELECT:items', 'after:SELECT:items']);
  await fastDb.close();
  await hookedDb.close();
});
