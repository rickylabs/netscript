import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from '@std/assert';
import {
  type DbDriverErrorMapper,
  DbError,
  type DbErrorBoundaryContext,
} from '@netscript/database/contracts';
import { createDbHooks } from '@netscript/database-drizzle/hooks';
import {
  databaseTelemetry,
  type DbQueryRecord,
  instrument,
} from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import { defineDbSpace, mapPostgresError, postgres, unwrapDrizzle } from '../mod.ts';
import {
  compilePreparedQuery,
  createGuardedDrizzleDatabase,
  createParallelDrizzleDatabase,
} from '../src/adapters/guarded-connection.ts';
import { buildPostgresDatabaseDefinition } from '../src/application/database.ts';
import { markPostgresDriverError } from '../src/domain/error-boundary.ts';
import type {
  PostgresClientPort,
  PostgresPoolPort,
  PostgresQueryOptions,
} from '../src/ports/pool.ts';

const SECRET_SENTINEL = 'SECRET_DETAIL_EMAIL_alice@example.com';

class OrderConflictError extends Error {
  readonly code = 'ORDER_CONFLICT';
}

class CancellationImmutableError extends Error {
  readonly kind = 'cancellation_immutable';
}

class StatementTimeoutDomainError extends Error {
  readonly kind = 'statement_timeout';
}

class AdminCancelDomainError extends Error {
  readonly kind = 'admin_cancel';
}

Deno.test('mapPostgresError attaches validated sqlState and constraint while stripping table, column, detail, hint, and message', () => {
  const uniqueErr = mapPostgresError(
    Object.assign(new Error(`duplicate key ${SECRET_SENTINEL}`), {
      code: '23505',
      constraint: 'orders_email_key',
      table: 'orders',
      column: 'email',
      detail: `Key (email)=(${SECRET_SENTINEL}) already exists.`,
      hint: 'Use a different email.',
    }),
    { target: 'main', space: 'orders' },
  );
  assertEquals(uniqueErr.code, 'db.constraint.unique');
  assertEquals(uniqueErr.sqlState, '23505');
  assertEquals(uniqueErr.constraint, 'orders_email_key');
  assertEquals(uniqueErr.message, 'db.constraint.unique');
  assertFalse(JSON.stringify(uniqueErr).includes(SECRET_SENTINEL));
  assertEquals(Object.hasOwn(uniqueErr, 'table'), false);
  assertEquals(Object.hasOwn(uniqueErr, 'column'), false);
  assertEquals(Object.hasOwn(uniqueErr, 'detail'), false);
  assertEquals(Object.hasOwn(uniqueErr, 'hint'), false);

  // Fallback db.query.failed preserves P0001 / 42P01 sqlState and optional constraint
  const triggerErr = mapPostgresError(
    Object.assign(new Error(`Cancellation #1 is immutable ${SECRET_SENTINEL}`), {
      code: 'P0001',
      constraint: 'orders_cancel_guard',
    }),
    { target: 'main', space: 'orders' },
  );
  assertEquals(triggerErr.code, 'db.query.failed');
  assertEquals(triggerErr.status, 500);
  assertEquals(triggerErr.retryable, false);
  assertEquals(triggerErr.sqlState, 'P0001');
  assertEquals(triggerErr.constraint, 'orders_cancel_guard');
  assertFalse(JSON.stringify(triggerErr).includes(SECRET_SENTINEL));

  // Unbounded or unsafe constraint names and POSIX codes are dropped
  const badMeta = mapPostgresError(
    Object.assign(new Error('epipe'), {
      code: 'EPIPE',
      constraint: `Key (${SECRET_SENTINEL})=(1)`,
    }),
    { target: 'main' },
  );
  assertEquals(badMeta.code, 'db.connection.unavailable');
  assertEquals(badMeta.sqlState, undefined);
  assertEquals(badMeta.constraint, undefined);

  const posixEperm = mapPostgresError(Object.assign(new Error('eperm'), { code: 'EPERM' }));
  assertEquals(posixEperm.code, 'db.query.failed');
  assertEquals(posixEperm.sqlState, undefined);
});

Deno.test('telemetry raw-driver classification matches mapPostgresError for every SQLSTATE including db.query.failed codes', async () => {
  const logs: DbQueryRecord[] = [];
  const dbTel = instrument({
    target: 'main',
    database: 'app',
    operations: [{
      name: 'orders.read',
      operation: 'SELECT',
      space: 'orders',
      namespace: 'orders',
      collection: 'items',
    }],
    meter: {
      getMeter: () => ({
        createHistogram: () => ({ record() {} }),
        createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
      }),
      forceFlush: () => {},
    } as never,
    tracer: {
      startSpan: () => ({ setAttribute() {}, recordException() {}, setStatus() {}, end() {} }),
    },
    log: (record) => logs.push(record),
  });
  const c = dbTel.connection();
  const states = [
    '23505',
    '23P01',
    '23503',
    '23001',
    '23514',
    '23502',
    '23000',
    '40002',
    '40001',
    '40P01',
    '42501',
    '57014',
    '55P03',
    '25P03',
    '22P02',
    '28P01',
    '08006',
    '53300',
    '57P01',
    '58030',
    '3D000',
    '40003',
    'P0001',
    '42P01',
    '42601',
    'XX000',
    '0A000',
    '22009',
    '22012',
    '22030',
    '25P04',
    '25006',
    '26000',
    '58P01',
  ];
  await c.run('orders.read', { rlsActive: false, txDepth: 0 }, () => {
    for (const code of states) {
      const err = Object.assign(new Error(SECRET_SENTINEL), { code });
      const tok = c.plugin.onQueryStart!({ sql: 'SELECT 1', paramCount: 0 } as never);
      c.plugin.onQueryError!(tok, { sql: 'SELECT 1', paramCount: 0 } as never, err, {
        unit: 'ms',
        total: 1,
      } as never);
    }
    return Promise.resolve();
  });
  for (let i = 0; i < states.length; i++) {
    const code = states[i]!;
    const mapped = mapPostgresError({ code }).code;
    assertEquals(logs[i]?.errorType, mapped, `SQLSTATE=${code}`);
  }
  await dbTel.shutdown();
});

Deno.test('PostgreSQL preserves callback errors (=== & instanceof), retires on rollback failure, distinguishes 3 COMMIT outcomes, and routes mapError across all paths without leaking to telemetry', async () => {
  assertThrows(
    () =>
      postgres({
        connection: 'postgres://u:p@127.0.0.1:5432/app',
        mapError: 'bad' as never,
      }),
    TypeError,
    'mapError',
  );

  const schema = pgSchema('orders');
  const items = schema.table('items', {
    id: integer('id').primaryKey(),
    label: text('label').notNull(),
  });
  const space = defineDbSpace('orders', { schema: { items } });

  let acquireError: unknown;
  let queryError: unknown;
  let commitError: unknown;
  let failRollback = false;
  let clientClosed = false;
  let destroyCount = 0;
  const executedSql: string[] = [];

  const rawConn = {
    get state() {
      return clientClosed ? 'closed' : 'open';
    },
    inTransaction: false,
    backendKey: { pid: 9001 },
    _pipelined<T>(fn: () => T): T {
      return fn();
    },
    pipelinedTransaction(_opts: unknown, issue: (c: unknown) => Promise<unknown>[]) {
      return Promise.all(issue(rawConn));
    },
    query(sqlText: string, _params: readonly unknown[] = [], opts?: Record<string, unknown>) {
      executedSql.push(sqlText);
      if (sqlText === 'BEGIN') {
        rawConn.inTransaction = true;
        return Promise.resolve({ rows: [], rowCount: 0, command: 'BEGIN' });
      }
      if (sqlText === 'ROLLBACK') {
        rawConn.inTransaction = false;
        if (failRollback) return Promise.reject(new Error('socket died during rollback'));
        return Promise.resolve({ rows: [], rowCount: 0, command: 'ROLLBACK' });
      }
      if (sqlText === 'COMMIT') {
        rawConn.inTransaction = false;
        if (commitError !== undefined) return Promise.reject(commitError);
        return Promise.resolve({ rows: [], rowCount: 0, command: 'COMMIT' });
      }
      if (
        sqlText.startsWith('SAVEPOINT') || sqlText.startsWith('ROLLBACK TO SAVEPOINT') ||
        sqlText.startsWith('RELEASE SAVEPOINT')
      ) {
        return Promise.resolve({ rows: [], rowCount: 0, command: sqlText });
      }
      if (queryError !== undefined) return Promise.reject(queryError);
      return Promise.resolve({
        rows: opts?.mode === 'array' ? [[1, 'ok']] : [{ id: 1, label: 'ok' }],
        rowCount: 1,
        command: 'SELECT',
      });
    },
    bulkInsert:
      () => (queryError !== undefined
        ? Promise.reject(queryError)
        : Promise.resolve({ rows: [], rowCount: 0 })),
    bulkUpdate:
      () => (queryError !== undefined
        ? Promise.reject(queryError)
        : Promise.resolve({ rows: [], rowCount: 0 })),
  };

  const fakeClient: PostgresClientPort = {
    rawConnection: rawConn,
    backendPid: 9001,
    get closed() {
      return clientClosed;
    },
    get inTransaction() {
      return rawConn.inTransaction;
    },
    query: <Row = Record<string, unknown>>(
      sqlText: string,
      params: readonly unknown[] = [],
      opts: PostgresQueryOptions = {},
    ) =>
      rawConn.query(sqlText, params, opts as Record<string, unknown>) as unknown as Promise<{
        rows: readonly Row[];
        rowCount: number | null;
        command?: string | null;
      }>,
    runInstrumented: (_op, _scope, work) => Promise.resolve(work()),
    destroy: () => {
      destroyCount++;
      clientClosed = true;
      rawConn.inTransaction = false;
      return Promise.resolve();
    },
  };

  const fakePool: PostgresPoolPort = {
    target: 'main',
    acquire: () => {
      if (acquireError !== undefined) return Promise.reject(acquireError);
      return Promise.resolve(fakeClient);
    },
    release: () => {},
    outsideTransaction: (work) => work(fakeClient),
    queryPipelined: <Row = Record<string, unknown>>(
      sqlText: string,
      params: readonly unknown[] = [],
      opts: PostgresQueryOptions = {},
    ) => fakeClient.query<Row>(sqlText, params, opts),
    poolCounts: () => ({ connections: 1, pendingRequests: 0 }),
    end: () => Promise.resolve(),
  };

  // Capture every mapError invocation to assert single-invocation and phase accuracy.
  const hookCalls: Array<{ phase: string; sqlState?: string; defaultCode: string }> = [];
  let hookBehavior: 'normal' | 'throw' | 'async' | 'none' = 'normal';

  const mapError: DbDriverErrorMapper = (raw: unknown, ctx: DbErrorBoundaryContext) => {
    hookCalls.push({
      phase: ctx.phase,
      sqlState: ctx.sqlState,
      defaultCode: ctx.defaultError.code,
    });
    if (hookBehavior === 'throw') throw new Error('mapper crashed');
    if (hookBehavior === 'async') {
      return Promise.reject(new Error('async mapper rejection')) as unknown as Error;
    }
    if (hookBehavior === 'none') return undefined;
    const msg = raw instanceof Error ? raw.message : '';
    if (ctx.sqlState === 'P0001' && /Cancellation/i.test(msg)) {
      return new CancellationImmutableError('cannot mutate cancelled order');
    }
    if (ctx.sqlState === '57014') {
      return /statement timeout/i.test(msg)
        ? new StatementTimeoutDomainError('statement timed out')
        : new AdminCancelDomainError('cancelled by operator');
    }
    return undefined;
  };

  // Wire telemetry + hooks to verify zero raw-error or app-error leak into spans/metrics/logs/onError
  const spanErrors: string[] = [];
  const logRecords: DbQueryRecord[] = [];
  const onErrorContexts: unknown[] = [];
  const hooks = createDbHooks([{
    name: 'audit',
    query: {
      onError(ctx) {
        onErrorContexts.push(ctx);
      },
    },
  }]);
  const telemetry = {
    ...instrument({
      target: 'main',
      database: 'app',
      operations: [{
        name: 'orders.select.items',
        operation: 'SELECT',
        space: 'orders',
        namespace: 'orders',
        collection: 'items',
      }, {
        name: 'orders.other.orders',
        operation: 'OTHER',
        space: 'orders',
        namespace: 'orders',
        collection: 'orders',
      }],
      meter: {
        getMeter: () => ({
          createHistogram: () => ({ record() {} }),
          createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
        }),
        forceFlush: () => {},
      } as never,
      tracer: {
        startSpan: () => ({
          setAttribute: (k: string, v: string) => {
            if (k === 'error.type') spanErrors.push(v);
          },
          recordException() {},
          setStatus() {},
          end() {},
        }),
      },
      log: (rec) => logRecords.push(rec),
    }),
    operation: (sp: string, op: string, col: string) =>
      col === 'items' ? `${sp}.${op.toLowerCase()}.items` : `${sp}.other.${sp}`,
  };
  // Sanity-check databaseTelemetry import stays tree-shakeable and callable
  assertEquals(databaseTelemetry({ target: 'main', spaces: [space], enabled: false }), undefined);

  const db = await buildPostgresDatabaseDefinition(
    {
      targets: {
        main: postgres({
          connection: 'postgres://u:p@127.0.0.1:5432/app',
          hooks,
          telemetry,
          mapError,
        }),
      },
      spaces: { main: [space] },
    },
    {
      createPool: () => fakePool,
      createGuardedDb: createGuardedDrizzleDatabase,
      createParallelDb: createParallelDrizzleDatabase,
      compilePreparedQuery,
    },
  ).connect();

  // 1. Application callback errors pass through untouched (=== & instanceof) in transaction, savepoint, execute, pipeline, parallel
  const domainErr = Object.assign(
    new OrderConflictError('Connection lost: timed out in app code'),
    { code: '23505', cause: new DbError('db.constraint.unique') },
  );
  const hookCallsBeforeAppErr = hookCalls.length;
  const caughtTx = await assertRejects(
    () => db.transaction(() => Promise.reject(domainErr)),
  );
  assertStrictEquals(caughtTx, domainErr);
  assert(caughtTx instanceof OrderConflictError);
  assertEquals(hookCalls.length, hookCallsBeforeAppErr, 'mapError must not run on app errors');

  // Nested savepoint passthrough
  await db.transaction(async () => {
    const caughtSp = await assertRejects(
      () => db.transaction(() => Promise.reject(domainErr)),
    );
    assertStrictEquals(caughtSp, domainErr);
  });

  // space.execute, space.pipeline, space.parallel passthrough
  assertStrictEquals(
    await assertRejects(() => db.spaces.orders.execute(() => Promise.reject(domainErr))),
    domainErr,
  );
  assertStrictEquals(
    await assertRejects(() => db.spaces.orders.pipeline(() => Promise.reject(domainErr))),
    domainErr,
  );
  assertStrictEquals(
    await assertRejects(() => db.spaces.orders.parallel(() => Promise.reject(domainErr))),
    domainErr,
  );

  // 2. When ROLLBACK itself fails while unwinding a user error, connection is retired and caller still gets its own error
  failRollback = true;
  const destroysBefore = destroyCount;
  const caughtRbFail = await assertRejects(
    () => db.transaction(() => Promise.reject(domainErr)),
  );
  assertStrictEquals(caughtRbFail, domainErr);
  assertEquals(destroyCount, destroysBefore + 1);
  failRollback = false;
  clientClosed = false;

  // 3. Driver error caught and rethrown by application callback stays mapped; mapError runs ONCE; telemetry never leaks raw/app text
  queryError = Object.assign(
    new Error(`Cancellation #42 is immutable ${SECRET_SENTINEL}`),
    { code: 'P0001', constraint: 'orders_cancel_chk' },
  );
  hookCalls.length = 0;
  spanErrors.length = 0;
  logRecords.length = 0;
  onErrorContexts.length = 0;
  const caughtP0001 = await assertRejects(
    () =>
      db.transaction(async (tx) => {
        const d = unwrapDrizzle(db, space, tx);
        try {
          await d.select({ id: items.id }).from(items);
        } catch (err) {
          throw err;
        }
      }),
    CancellationImmutableError,
  );
  assert(caughtP0001 instanceof CancellationImmutableError);
  assertEquals(hookCalls, [{ phase: 'query', sqlState: 'P0001', defaultCode: 'db.query.failed' }]);
  assertEquals(spanErrors, ['db.query.failed']);
  assertEquals(logRecords.map((r) => r.errorType), ['db.query.failed']);
  const telemetryJson = JSON.stringify([spanErrors, logRecords, onErrorContexts]);
  assertFalse(telemetryJson.includes(SECRET_SENTINEL));
  assertFalse(telemetryJson.includes('cannot mutate cancelled order'));
  assertFalse(telemetryJson.includes('P0001'));
  assertFalse(telemetryJson.includes('orders_cancel_chk'));

  // Raw driver error marked at driver boundary and rethrown directly by callback still maps!
  const rawMarked = Object.assign(new Error(`raw ${SECRET_SENTINEL}`), {
    code: '23505',
    constraint: 'orders_pk',
  });
  markPostgresDriverError(rawMarked);
  const mappedMarked = await assertRejects(
    () => db.transaction(() => Promise.reject(rawMarked)),
    DbError,
  );
  assertEquals(mappedMarked.code, 'db.constraint.unique');
  assertEquals(mappedMarked.sqlState, '23505');
  assertEquals(mappedMarked.constraint, 'orders_pk');

  // 4. mapError works through space.prepare(), d.batch(), space.pipeline(), space.parallel()
  const preparedById = db.spaces.orders.prepare((d) =>
    d.select({ id: items.id, label: items.label })
      .from(items)
      .where(eq(items.id, sql.placeholder('id')))
      .prepare('eb_item_by_id')
  );
  queryError = Object.assign(new Error('canceling statement due to statement timeout'), {
    code: '57014',
  });
  hookCalls.length = 0;
  await assertRejects(() => preparedById.execute({ id: 1 }), StatementTimeoutDomainError);
  assertEquals(hookCalls, [{
    phase: 'query',
    sqlState: '57014',
    defaultCode: 'db.connection.timeout',
  }]);

  queryError = Object.assign(new Error('canceling statement due to user request'), {
    code: '57014',
  });
  hookCalls.length = 0;
  await assertRejects(
    () => db.spaces.orders.execute((d) => d.batch([preparedById.bind({ id: 1 })])),
    AdminCancelDomainError,
  );
  assertEquals(hookCalls.length, 1);

  const pipeRes = await db.spaces.orders.pipeline((d) =>
    d.pipeline([preparedById.bind({ id: 1 })])
  );
  assertEquals(pipeRes[0]?.status, 'rejected');
  assert(pipeRes[0]?.status === 'rejected' && pipeRes[0].reason instanceof AdminCancelDomainError);

  const parRes = await db.spaces.orders.parallel((d) => d.parallel([preparedById.bind({ id: 1 })]));
  assertEquals(parRes[0]?.status, 'rejected');
  assert(parRes[0]?.status === 'rejected' && parRes[0].reason instanceof AdminCancelDomainError);

  // 5. Throwing or async mapError falls back cleanly to normal sanitized DbError
  hookBehavior = 'throw';
  const fallbackFromThrow = await assertRejects(() => preparedById.execute({ id: 1 }), DbError);
  assertEquals(fallbackFromThrow.code, 'db.connection.timeout');
  assertEquals(fallbackFromThrow.sqlState, '57014');

  hookBehavior = 'async';
  const fallbackFromAsync = await assertRejects(() => preparedById.execute({ id: 1 }), DbError);
  assertEquals(fallbackFromAsync.code, 'db.connection.timeout');
  assertEquals(fallbackFromAsync.sqlState, '57014');
  await new Promise((r) => setTimeout(r, 10));
  hookBehavior = 'normal';
  queryError = undefined;

  // 6. Three distinguishable COMMIT outcomes:
  // (i) Server refused COMMIT with SQLSTATE -> normal SQLSTATE DbError / hook-mapped error (NOT unknown_commit_outcome)
  commitError = Object.assign(new Error('Deferred Cancellation check failed'), {
    code: 'P0001',
    constraint: 'orders_deferred_chk',
  });
  hookCalls.length = 0;
  await assertRejects(
    () => db.transaction(() => Promise.resolve('ok')),
    CancellationImmutableError,
  );
  assertEquals(hookCalls, [{ phase: 'commit', sqlState: 'P0001', defaultCode: 'db.query.failed' }]);
  clientClosed = false;

  hookBehavior = 'none';
  const refusedCommit = await assertRejects(
    () => db.transaction(() => Promise.resolve('ok')),
    DbError,
  );
  assertEquals(refusedCommit.code, 'db.query.failed');
  assertEquals(refusedCommit.sqlState, 'P0001');
  assertEquals(refusedCommit.constraint, 'orders_deferred_chk');
  assertEquals(refusedCommit.retryable, false);
  clientClosed = false;

  // (ii) Connection lost AFTER COMMIT was sent -> db.tx.unknown_commit_outcome (retryable: false!)
  commitError = Object.assign(new Error('socket closed'), { code: 'ECONNRESET' });
  hookCalls.length = 0;
  const unknownCommit = await assertRejects(
    () => db.transaction(() => Promise.resolve('ok')),
    DbError,
  );
  assertEquals(unknownCommit.code, 'db.tx.unknown_commit_outcome');
  assertEquals(unknownCommit.status, 500);
  assertEquals(unknownCommit.retryable, false);
  assertEquals(hookCalls, [{
    phase: 'commit',
    sqlState: undefined,
    defaultCode: 'db.tx.unknown_commit_outcome',
  }]);
  commitError = undefined;
  clientClosed = false;

  // (iii-a) Connection already closed BEFORE COMMIT is sent -> db.connection.unavailable (COMMIT NOT sent!)
  executedSql.length = 0;
  hookCalls.length = 0;
  const closedBeforeCommit = await assertRejects(
    () =>
      db.transaction(() => {
        clientClosed = true;
        return Promise.resolve('ok');
      }),
    DbError,
  );
  assertEquals(closedBeforeCommit.code, 'db.connection.unavailable');
  assertEquals(closedBeforeCommit.retryable, true);
  assertFalse(
    executedSql.includes('COMMIT'),
    'COMMIT must not be sent on an already-closed socket',
  );
  assertEquals(hookCalls, [{
    phase: 'commit',
    sqlState: undefined,
    defaultCode: 'db.connection.unavailable',
  }]);
  clientClosed = false;

  // (iii-b) Signal aborted BEFORE COMMIT is sent -> db.connection.timeout (COMMIT NOT sent!)
  executedSql.length = 0;
  hookCalls.length = 0;
  const abortController = new AbortController();
  const abortedBeforeCommit = await assertRejects(
    () =>
      db.transaction(() => {
        abortController.abort();
        return Promise.resolve('ok');
      }, { signal: abortController.signal }),
    DbError,
  );
  assertEquals(abortedBeforeCommit.code, 'db.connection.timeout');
  assertEquals(abortedBeforeCommit.retryable, true);
  assertFalse(executedSql.includes('COMMIT'), 'COMMIT must not be sent after signal abort');
  assertEquals(hookCalls, [{
    phase: 'commit',
    sqlState: undefined,
    defaultCode: 'db.connection.timeout',
  }]);

  await telemetry.shutdown();
  await db.close();
});
