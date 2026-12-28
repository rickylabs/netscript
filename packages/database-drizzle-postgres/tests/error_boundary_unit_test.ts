import {
  assert,
  assertEquals,
  assertFalse,
  assertRejects,
  assertStrictEquals,
  assertThrows,
} from '@std/assert';
import { type DbDriverErrorMapper, DbError } from '@netscript/database/contracts';
import { createDbHooks, type DbHooks } from '@netscript/database-drizzle/hooks';
import {
  type DbInstrumentation,
  type DbQueryRecord,
  instrument,
} from '@netscript/database-drizzle/telemetry';
import { eq, sql } from 'drizzle-orm';
import { integer, pgSchema, text } from 'drizzle-orm/pg-core';
import type { Connection, Pool } from 'drizzle-orm/postgres';
import { defineDbSpace, mapPostgresError, postgres, unwrapDrizzle } from '../mod.ts';
import {
  compilePreparedQuery,
  createGuardedDrizzleDatabase,
  createParallelDrizzleDatabase,
} from '../src/adapters/guarded-connection.ts';
import { createNativePostgresPool } from '../src/adapters/postgres-pool.ts';
import { buildPostgresDatabaseDefinition } from '../src/application/database.ts';
import { buildSystemDbCapability } from '../src/application/system-db.ts';
import type { PostgresPoolPort } from '../src/ports/pool.ts';

const SECRET_SENTINEL = 'private-text-of-the-server';

const items = pgSchema('orders').table('items', {
  id: integer('id').primaryKey(),
  label: text('label').notNull(),
});
const space = defineDbSpace('orders', { schema: { items } });

interface ScriptedOptions {
  readonly mapError?: DbDriverErrorMapper;
  readonly hooks?: DbHooks;
  readonly telemetry?: DbInstrumentation;
}

/**
 * The adapter with its real ports on a driver that follows `script`. Nothing as an answer means
 * one row, or the usual command tag.
 */
async function connect(
  script: (sql: string, signal?: AbortSignal) => unknown,
  options: ScriptedOptions = {},
) {
  const sent: string[] = [];
  let ended = 0;
  const connection = {
    state: 'open',
    inTransaction: false,
    backendKey: { pid: 9001 },
    _pipelined: <T>(issue: () => T): T => issue(),
    pipelinedTransaction: (_options: unknown, issue: (c: unknown) => Promise<unknown>[]) =>
      Promise.all(issue(connection)),
    async query(sql: string, _params?: unknown, opts?: { mode?: string; signal?: AbortSignal }) {
      sent.push(sql);
      const command = sql.split(' ', 1)[0]!.toUpperCase();
      const answer = await script(sql, opts?.signal);
      if (sql === 'BEGIN') connection.inTransaction = true;
      if (sql === 'COMMIT' || sql === 'ROLLBACK') connection.inTransaction = false;
      const rows = opts?.mode === 'array' ? [[1, 'ok']] : [{ id: 1, label: 'ok' }];
      return { rows, rowCount: rows.length, command, ...(answer ?? {}) };
    },
    end() {
      connection.state = 'closed';
      connection.inTransaction = false;
      ended++;
      return Promise.resolve();
    },
  };
  const pool = {
    size: 1,
    waiting: 0,
    async acquire() {
      await script('ACQUIRE');
      connection.state = 'open';
      return connection as unknown as Connection;
    },
    release() {},
    execute: connection.query,
    end: () => Promise.resolve(),
    outsideTransaction: <T>(work: () => T): T => work(),
  };
  let port!: PostgresPoolPort;
  const db = await buildPostgresDatabaseDefinition(
    {
      targets: { main: postgres({ connection: 'postgres://app@127.0.0.1:5432/app', ...options }) },
      spaces: { main: [space] },
    },
    {
      createPool: (config) => {
        port = createNativePostgresPool({ ...config, pool: pool as unknown as Pool });
        return port;
      },
      createGuardedDb: createGuardedDrizzleDatabase,
      createParallelDb: createParallelDrizzleDatabase,
      compilePreparedQuery,
    },
  ).connect();
  return { db, port, connection, sent, ended: () => ended };
}

/** An error as PostgreSQL answers it. */
function refusal(code: string, fields: Record<string, unknown> = {}): Error {
  return Object.assign(new Error(SECRET_SENTINEL), { code, severity: 'ERROR', ...fields });
}

/** Records each call of a hook that keeps the default error. */
function recorder(answer: DbDriverErrorMapper = () => undefined) {
  const calls: string[] = [];
  const raws: unknown[] = [];
  const mapError: DbDriverErrorMapper = (raw, context) => {
    calls.push(`${context.phase}:${context.defaultError.sqlState ?? context.defaultError.code}`);
    raws.push(raw);
    return answer(raw, context);
  };
  return { calls, raws, mapError };
}

function observers() {
  const seen: string[] = [];
  const hooks = createDbHooks([{
    name: 'audit',
    transaction: {
      afterCommit: () => Promise.resolve(void seen.push('afterCommit')),
      afterRollback: () => Promise.resolve(void seen.push('afterRollback')),
    },
  }]);
  return { seen, hooks };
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

Deno.test('an error of the application stays the same object through each callback', async () => {
  const { calls, mapError } = recorder();
  const { db, ended } = await connect(() => {}, { mapError });
  const reasons = [
    Object.assign(new Error('Connection lost: timed out'), {
      code: '23505',
      cause: new DbError('db.constraint.unique'),
    }),
    Object.assign(new Error('Failed query: of the application'), { name: 'DrizzleQueryError' }),
    Object.freeze(new Error('frozen')),
    'text',
    undefined,
  ];
  const paths: Array<(reason: unknown) => Promise<unknown>> = [
    (reason) => db.transaction(() => Promise.reject(reason)),
    (reason) => db.transaction(() => db.transaction(() => Promise.reject(reason))),
    (reason) => db.spaces.orders.execute(() => Promise.reject(reason)),
    (reason) => db.spaces.orders.execute((d) => d.transaction(() => Promise.reject(reason))),
    (reason) => db.spaces.orders.pipeline(() => Promise.reject(reason)),
    (reason) => db.spaces.orders.parallel(() => Promise.reject(reason)),
  ];
  for (const reason of reasons) {
    for (const path of paths) {
      const caught = await path(reason).then(() => 'resolved', (error) => ({ error }));
      assertStrictEquals((caught as { error: unknown }).error, reason);
    }
  }
  assertEquals(calls, []);
  assertEquals(ended(), 0);
});

Deno.test('an error of the application survives a rollback that the server does not confirm', async () => {
  const { db, ended } = await connect((sql) => {
    if (sql === 'ROLLBACK') throw new Error('socket closed');
  });
  const reason = new Error('out of stock');
  assertStrictEquals(
    await assertRejects(() => db.transaction(() => Promise.reject(reason))),
    reason,
  );
  assertEquals(ended(), 1);
});

Deno.test('one failure is one error, one call of the hook and one phase on each path', async () => {
  let failure: Error | undefined;
  const replaced = new Error('immutable');
  const { calls, raws, mapError } = recorder(() => replaced);
  const { db } = await connect((sql) => {
    if (failure && sql.includes('items')) throw failure;
  }, { mapError });
  const byId = db.spaces.orders.prepare((d) =>
    d.select({ id: items.id }).from(items).where(eq(items.id, sql.placeholder('id')))
      .prepare('by_id')
  );
  const rejected = async (work: Promise<PromiseSettledResult<unknown>[]>) => {
    const [item] = await work;
    throw item?.status === 'rejected' ? item.reason : new Error('fulfilled');
  };
  const paths: Array<readonly [phase: string, run: () => Promise<unknown>]> = [
    ['query', () => db.spaces.orders.execute((d) => d.select().from(items))],
    ['query', () => db.transaction((tx) => unwrapDrizzle(db, space, tx).select().from(items))],
    ['query', () =>
      db.transaction(() =>
        db.transaction(async (tx) => {
          await unwrapDrizzle(db, space, tx).select().from(items);
        })
      )],
    ['query', () => byId.execute({ id: 1 })],
    ['query', () => db.spaces.orders.execute((d) => d.batch([byId.bind({ id: 1 })]))],
    ['query', () => rejected(db.spaces.orders.pipeline((d) => d.pipeline([byId.bind({ id: 1 })])))],
    ['query', () => rejected(db.spaces.orders.parallel((d) => d.parallel([byId.bind({ id: 1 })])))],
  ];
  for (const [phase, run] of paths) {
    failure = refusal('P0001');
    calls.length = 0;
    assertStrictEquals(await assertRejects(run), replaced);
    assertEquals(calls, [`${phase}:P0001`]);
    // The raw error stands for its failure, also in a later transaction.
    const kept = raws.at(-1);
    failure = undefined;
    assertStrictEquals(
      await assertRejects(() => db.transaction(() => Promise.reject(kept))),
      replaced,
    );
    assertEquals(calls.length, 1);
  }
  failure = Object.assign(new Error('refused'), { code: 'ECONNREFUSED' });
  const { db: closed } = await connect(() => {
    throw failure;
  }, { mapError });
  calls.length = 0;
  await assertRejects(() => closed.transaction(() => Promise.resolve()));
  assertEquals(calls, ['acquire:db.connection.unavailable']);
});

Deno.test('a health check reports the default class and does not call the hook', async () => {
  const { calls, mapError } = recorder(() => new Error('mine'));
  for (const at of ['ACQUIRE', 'SELECT']) {
    for (
      const [code, expected] of [
        ['ECONNREFUSED', 'db.connection.unavailable'],
        ['57014', 'db.connection.timeout'],
      ] as const
    ) {
      const { db } = await connect((sql) => {
        if (sql.startsWith(at)) throw refusal(code);
      }, { mapError });
      const report = await db.checkHealth();
      assertEquals([report.healthy, report.healthy || report.code], [false, expected]);
    }
  }
  const { db } = await connect(() => {}, { mapError });
  const late = await db.checkHealth({ signal: AbortSignal.abort() });
  assertEquals([late.healthy, late.healthy || late.code], [false, 'db.connection.timeout']);
  assertEquals(calls, []);
});

Deno.test('an answer of the hook that is no error of the application gives the default error', async () => {
  const raw = refusal('23505', { constraint: 'items_pk' });
  const answers: Array<readonly [string, (raw: unknown) => unknown]> = [
    ['nothing', () => undefined],
    ['the raw error', (error) => error],
    ['a wrapper of the raw error', (error) => new Error('wrapped', { cause: error })],
    ['a promise', () => Promise.reject(new Error('late'))],
    ['no error', () => ({ message: 'conflict' })],
    ['an exception', () => {
      throw new Error('hook');
    }],
  ];
  for (const [name, answer] of answers) {
    const { db } = await connect((sql) => {
      if (sql.includes('items')) throw raw;
    }, { mapError: answer as DbDriverErrorMapper });
    const error = await assertRejects(
      () => db.spaces.orders.execute((d) => d.select().from(items)),
      DbError,
      undefined,
      name,
    );
    assertEquals([error.code, error.sqlState, error.constraint, error.cause], [
      'db.constraint.unique',
      '23505',
      'items_pk',
      undefined,
    ]);
  }
  assertThrows(
    // @ts-expect-error: not a function
    () => postgres({ connection: 'postgres://app@127.0.0.1/app', mapError: 'text' }),
    TypeError,
    'mapError',
  );
});

Deno.test('the answer to COMMIT decides about a refusal, and the class of the error does not', async () => {
  for (const code of ['P0001', '23000', '40001', '55P03', '57014', '53100', 'Z1234']) {
    const { seen, hooks } = observers();
    const { calls, mapError } = recorder();
    const { db } = await connect((sql) => {
      if (sql === 'COMMIT') throw refusal(code, { constraint: 'items_check' });
    }, { hooks, mapError });
    const error = await assertRejects(() => db.transaction(() => Promise.resolve(1)), DbError);
    assertEquals(error.code, mapPostgresError({ code }).code, code);
    assertEquals([error.sqlState, error.constraint], [code, 'items_check']);
    assertEquals(calls, [`commit:${code}`]);
    assertEquals(seen, ['afterRollback']);
  }
});

Deno.test('a COMMIT that PostgreSQL answers with ROLLBACK is a failure', async () => {
  const { seen, hooks } = observers();
  const { calls, mapError } = recorder();
  const { db } = await connect((sql) => {
    if (sql.includes('items')) throw refusal('23505');
    return sql === 'COMMIT' ? { command: 'ROLLBACK' } : undefined;
  }, { hooks, mapError });
  const error = await assertRejects(
    () =>
      db.transaction(async (tx) => {
        await unwrapDrizzle(db, space, tx).select().from(items).catch(() => {});
        return 'stored';
      }),
    DbError,
  );
  assertEquals([error.code, error.retryable], ['db.query.failed', false]);
  assertEquals(calls, ['query:23505', 'commit:db.query.failed']);
  assertEquals(seen, ['afterRollback']);
});

Deno.test('a COMMIT without an answer is unknown for each reason, and no hook makes it retryable', async () => {
  const lost = Object.assign(new Error('socket closed'), { code: 'ECONNRESET' });
  const answers: Array<DbDriverErrorMapper | undefined> = [
    undefined,
    () => new DbError('db.connection.unavailable'),
    () => Object.assign(new Error('again'), { name: 'DbError', retryable: true }),
  ];
  const reasons = [
    undefined,
    new DOMException('late', 'TimeoutError'),
    new Error('deadline'),
    new DbError('db.connection.timeout'),
    'text',
  ];
  for (const mapError of answers) {
    for (const reason of [lost, ...reasons]) {
      const { seen, hooks } = observers();
      const cancel = new AbortController();
      const { db, ended } = await connect((sql, signal) => {
        if (sql !== 'COMMIT') return;
        if (reason === lost) throw lost;
        return new Promise((_, reject) => {
          signal!.addEventListener('abort', () => reject(signal!.reason));
          cancel.abort(reason);
        });
      }, { hooks, mapError });
      const error = await assertRejects(
        () => db.transaction(() => Promise.resolve(1), { signal: cancel.signal }),
        DbError,
      );
      assertEquals([error.code, error.retryable], ['db.tx.unknown_commit_outcome', false]);
      assertEquals(seen, []);
      assertEquals(ended(), 1);
    }
  }

  const own = new Error('Check the order before you try again.');
  const { db } = await connect((sql) => {
    if (sql === 'COMMIT') throw lost;
  }, { mapError: () => own });
  assertStrictEquals(await assertRejects(() => db.transaction(() => Promise.resolve(1))), own);
});

Deno.test('a transaction that ends before COMMIT is sent stores nothing', async () => {
  const cancel = new AbortController();
  const { calls, mapError } = recorder();
  const { db, connection, sent } = await connect(() => {}, { mapError });
  const closed = await assertRejects(
    () =>
      db.transaction(() => {
        connection.state = 'closed';
        return Promise.resolve();
      }),
    DbError,
  );
  assertEquals([closed.code, closed.retryable], ['db.connection.unavailable', true]);
  const aborted = await assertRejects(
    () =>
      db.transaction(() => {
        cancel.abort();
        return Promise.resolve();
      }, { signal: cancel.signal }),
    DbError,
  );
  assertEquals([aborted.code, aborted.retryable], ['db.connection.timeout', true]);
  assertFalse(sent.includes('COMMIT'));
  assertEquals(calls, ['commit:db.connection.unavailable', 'commit:db.connection.timeout']);
});

Deno.test('the span of a query has the default class, and its duration ends before the hook', async () => {
  const errors: unknown[] = [];
  const records: DbQueryRecord[] = [];
  const operations = ['select', 'other'].map((operation) => ({
    name: `orders.${operation}`,
    operation: operation.toUpperCase() as 'SELECT' | 'OTHER',
    space: 'orders',
    namespace: 'orders',
    collection: 'items',
  }));
  const telemetry = {
    ...instrument({
      target: 'main',
      database: 'app',
      operations,
      meter: {
        getMeter: () => ({
          createHistogram: () => ({ record() {} }),
          createObservableGauge: () => ({ addCallback() {}, removeCallback() {} }),
        }),
        forceFlush: () => Promise.resolve(),
      } as unknown as NonNullable<Parameters<typeof instrument>[0]['meter']>,
      tracer: {
        startSpan: () => ({
          setAttribute: (key: string, value: unknown) => {
            if (key === 'error.type') errors.push(value);
          },
          recordException() {},
          setStatus() {},
          end() {},
        }),
      },
      log: (record) => records.push(record),
    }),
    operation: (_space: string, operation: string) =>
      operation === 'SELECT' ? 'orders.select' : 'orders.other',
  };
  const { calls, mapError } = recorder(() => {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60);
    return new DbError('db.policy.denied');
  });
  const { db } = await connect((sql) => {
    if (sql.includes('items')) throw refusal('22012', { constraint: 'items_check' });
  }, { telemetry, mapError });
  const byId = db.spaces.orders.prepare((d) => d.select().from(items).prepare('all_items'));
  await assertRejects(() => db.spaces.orders.execute((d) => d.select().from(items)), DbError);
  await assertRejects(() => byId.execute(), DbError);
  const settled = await db.spaces.orders.pipeline((d) => d.pipeline([byId.bind()]));
  assertEquals(settled.map((item) => item.status), ['rejected']);
  assertEquals(calls, ['query:22012', 'query:22012', 'query:22012']);
  assertEquals(errors, ['db.query.failed', 'db.query.failed', 'db.query.failed']);
  assertEquals(db.snapshotMetrics().failures, 3);
  assertEquals(records.length, 3);
  for (const record of records) {
    assertEquals(record.errorType, 'db.query.failed');
    assert(record.durationMs < 50, `${record.durationMs} ms`);
    assertFalse(/22012|items_check|private/.test(JSON.stringify(record)));
  }
  await telemetry.shutdown();
});

Deno.test('an error that a query policy throws reaches the caller as the same object', async () => {
  const denied = new Error('The month is closed.');
  for (const phase of ['beforeQuery', 'afterQuery'] as const) {
    const hooks = createDbHooks([{
      name: 'policy',
      query: {
        [phase]() {
          throw denied;
        },
      },
    }]);
    const { calls, mapError } = recorder();
    const { db } = await connect(() => {}, { hooks, mapError });
    const byId = db.spaces.orders.prepare((d) => d.select().from(items).prepare('all_items'));
    for (
      const run of [
        () => db.spaces.orders.execute((d) => d.select().from(items)),
        () => byId.execute(),
        () => db.spaces.orders.execute((d) => d.batch([byId.bind()])),
      ]
    ) {
      assertStrictEquals(await assertRejects(run, Error), denied);
    }
    assertEquals(calls, []);
  }
});

Deno.test('the audited system path reports the result of COMMIT like a transaction', async () => {
  const lost = Object.assign(new Error('socket closed'), { code: 'ECONNRESET' });
  const cases: Array<readonly [answer: () => unknown, code: string, sqlState?: string]> = [
    [() => ({ command: 'ROLLBACK' }), 'db.query.failed'],
    [() => Promise.reject(refusal('55P03')), 'db.connection.timeout', '55P03'],
    [() => Promise.reject(lost), 'db.tx.unknown_commit_outcome'],
  ];
  for (const [answer, code, sqlState] of cases) {
    const { port } = await connect((sql) => sql === 'COMMIT' ? answer() : undefined);
    const entries: Array<string | undefined> = [];
    const system = buildSystemDbCapability({
      target: 'main',
      pool: port,
      allowedOperations: ['orders.close'],
      auditSink: {
        record: ({ outcome, reason }) => Promise.resolve(void entries.push(outcome, reason)),
      },
    });
    const error = await assertRejects(
      () => system.run({ operation: 'orders.close', actor: 'job' }, () => Promise.resolve(1)),
      DbError,
    );
    assertEquals([error.code, error.sqlState], [code, sqlState]);
    assertEquals(entries, ['started', undefined, 'failed', code]);
  }
});
