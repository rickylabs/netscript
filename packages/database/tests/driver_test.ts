import { assert, assertEquals, assertRejects, assertStrictEquals } from '@std/assert';
import { type DbDriverErrorMapper, DbError } from '../src/contracts/mod.ts';
import {
  callbackError,
  classifyPostgresError,
  type CommitResult,
  createDriverErrors,
  driverFailure,
  isPostgresRefusal,
  settleTransaction,
  type TransactionSteps,
} from '../src/driver/mod.ts';

function boundary(mapError?: DbDriverErrorMapper) {
  return createDriverErrors({
    target: 'main',
    mapError,
    classify: (raw, { space }) =>
      new DbError('db.query.failed', {
        target: 'main',
        space,
        sqlState: (raw as { code?: string }).code,
      }),
  });
}

Deno.test('a raw error has one translation, whoever asks and however often', () => {
  const calls: string[] = [];
  const mine = new Error('mine');
  const errors = boundary((_raw, { phase }) => {
    calls.push(phase);
    return mine;
  });
  const raw = Object.assign(new Error('raw'), { code: 'P0001' });
  const recorded = errors.record(raw, { phase: 'query', space: 'orders' });
  assertEquals([recorded.sqlState, recorded.space], ['P0001', 'orders']);
  assertEquals(calls, []);
  assertStrictEquals(errors.record(raw, { phase: 'commit' }), recorded);
  assertStrictEquals(errors.translate(recorded, { phase: 'query' }), mine);
  assertStrictEquals(errors.translate(raw, { phase: 'commit' }), mine);
  assertStrictEquals(boundary().translate(raw, { phase: 'acquire' }), mine);
  assertStrictEquals(callbackError(raw), mine);
  assertStrictEquals(callbackError(mine), mine);
  assertEquals(calls, ['query']);
  const failure = driverFailure(mine);
  assertEquals(failure?.phase, 'query');
  assertStrictEquals(failure?.defaultError, recorded);
});

Deno.test('NetScript errors and errors of the application have no translation', () => {
  const errors = boundary(() => new Error('mine'));
  const mismatch = new DbError('db.tx.context_mismatch');
  assertStrictEquals(errors.translate(mismatch, { phase: 'query' }), mismatch);
  assertStrictEquals(callbackError(mismatch), mismatch);
  for (const reason of [new Error('mine too'), 'text', undefined, null]) {
    assertStrictEquals(callbackError(reason), reason);
    assertEquals(driverFailure(reason), undefined);
  }
});

Deno.test('the reason of an abort belongs to the application', () => {
  for (const reason of [undefined, 'text', new Error('late'), new DbError('db.policy.denied')]) {
    const signal = AbortSignal.abort(reason);
    const error = boundary().translate(signal.reason, { phase: 'query', signal });
    assertEquals((error as DbError).code, 'db.connection.timeout');
    assertStrictEquals(callbackError(signal.reason), signal.reason);
  }
});

Deno.test('an unknown COMMIT refuses a retryable answer of the hook, and a refused one takes it', () => {
  const retry = () => new DbError('db.connection.unavailable');
  const lost = () => new Error('socket closed');
  const unknown = boundary(retry).commitFailed('unknown', lost(), {});
  assert(unknown.outcome === 'unknown');
  assertEquals((unknown.error as DbError).code, 'db.tx.unknown_commit_outcome');
  const refused = boundary(retry).commitFailed('refused', lost(), {});
  assert(refused.outcome === 'refused');
  assertEquals((refused.error as DbError).code, 'db.connection.unavailable');

  const deadline = new DbError('db.connection.timeout');
  const signal = AbortSignal.abort(deadline);
  const aborted = boundary().commitFailed('unknown', deadline, { signal });
  assert(aborted.outcome === 'unknown');
  assertEquals((aborted.error as DbError).code, 'db.tx.unknown_commit_outcome');
  const unsent = boundary().commitFailed('not_sent', deadline, { signal });
  assert(unsent.outcome === 'not_sent');
  assertEquals((unsent.error as DbError).code, 'db.connection.timeout');
});

Deno.test('a hook reads the default error and cannot change it', () => {
  let changed: boolean | undefined;
  const errors = boundary((_raw, { defaultError }) => {
    changed = Reflect.set(defaultError, 'retryable', true) ||
      Reflect.defineProperty(defaultError, 'code', { value: 'db.connection.timeout' });
    return defaultError;
  });
  const unknown = errors.commitFailed('unknown', new Error('socket closed'), {});
  assert(unknown.outcome === 'unknown' && unknown.error instanceof DbError);
  assertEquals(
    [unknown.error.code, unknown.error.retryable],
    ['db.tx.unknown_commit_outcome', false],
  );
  assertEquals(changed, false);
});

Deno.test('an answer of the hook never carries the raw error, however deep it is', () => {
  const nest = (inner: Error, wrap: (inner: Error, depth: number) => Error, depth = 12) =>
    Array.from({ length: depth }).reduce<Error>((error, _, index) => wrap(error, index), inner);
  const cause = (inner: Error) => new Error('outer', { cause: inner });
  const group = (inner: Error) => new AggregateError([new Error('other'), inner], 'group');
  const wrappers = [
    cause,
    group,
    (inner: Error, depth: number) => [cause, group][depth % 2](inner),
  ];
  for (const wrap of wrappers) {
    const answers = boundary((raw) => nest(raw as Error, wrap));
    const refused = answers.translate(new Error('raw'), { phase: 'query' });
    assertEquals((refused as DbError).code, 'db.query.failed');
    // The driver can wrap the error of the server, and the hook finds that one.
    const server = new Error('server');
    const found = boundary(() => cause(server))
      .translate(nest(server, wrap), { phase: 'query' });
    assertEquals((found as DbError).code, 'db.query.failed');
  }

  const circle = new AggregateError([], 'circle');
  circle.errors.push(circle);
  circle.cause = new Error('back', { cause: circle });
  assertStrictEquals(
    boundary(() => circle).translate(new Error('raw'), { phase: 'query' }),
    circle,
  );
});

Deno.test('a transaction returns its value only after a confirmed COMMIT', async () => {
  const failed = new Error('failed');
  const own = new Error('own');
  type Case = readonly [
    steps: Partial<TransactionSteps<number>>,
    result: number | Error,
    log: readonly string[],
  ];
  const cases: readonly Case[] = [
    [{}, 1, ['commit', 'afterCommit']],
    [{ commit: end('refused') }, failed, ['commit', 'afterRollback']],
    [{ commit: end('unknown') }, failed, ['commit', 'retire']],
    [{ commit: end('not_sent') }, failed, ['commit', 'rollback', 'afterRollback']],
    [{ run: () => Promise.reject(own) }, own, ['rollback', 'afterRollback']],
    [{ run: () => Promise.reject(own), rollback: unconfirmed }, own, ['rollback', 'retire']],
    // The frame around the callback can fail after the callback.
    [{ run: (done) => Promise.reject((done(1), own)) }, own, ['rollback', 'afterRollback']],
    [
      { run: (done) => Promise.reject((done(1), own)), signal: AbortSignal.abort() },
      1,
      ['commit', 'afterCommit'],
    ],
    [{ observe: () => Promise.reject(own) }, 1, ['commit']],
  ];
  let log: string[] = [];
  function end(outcome: 'refused' | 'unknown' | 'not_sent') {
    return (): Promise<CommitResult> => {
      log.push('commit');
      return Promise.resolve({ outcome, error: failed });
    };
  }
  function unconfirmed() {
    log.push('rollback');
    return Promise.resolve(false);
  }
  for (const [steps, result, expected] of cases) {
    log = [];
    const settled = settleTransaction<number>({
      run: (done) => Promise.resolve(done(1)),
      commit: () => {
        log.push('commit');
        return Promise.resolve({ outcome: 'committed' });
      },
      rollback: () => Promise.resolve(Boolean(log.push('rollback'))),
      retire: () => void log.push('retire'),
      observe: (phase) => Promise.resolve(log.push(phase)),
      ...steps,
    });
    if (result instanceof Error) assertStrictEquals(await assertRejects(() => settled), result);
    else assertEquals(await settled, result);
    assertEquals(log, expected);
  }
});

Deno.test('a connection takes the next transaction only after the end of this one', async () => {
  const connection = {};
  const steps: TransactionSteps<number> = {
    connection,
    run: (done) => Promise.resolve(done(1)),
    commit: async () => {
      const error = await assertRejects(() => settleTransaction(steps), DbError);
      assertEquals(error.code, 'db.tx.context_mismatch');
      return { outcome: 'committed' };
    },
    rollback: () => Promise.resolve(true),
  };
  assertEquals(await settleTransaction(steps), 1);
  assertEquals(
    await settleTransaction({ ...steps, commit: () => Promise.resolve({ outcome: 'committed' }) }),
    1,
  );
});

Deno.test('a code of the server and its constraint stay readable, and other codes do not', () => {
  const answered = (code: string, fields: object = {}) =>
    classifyPostgresError({ code, severity: 'ERROR', ...fields }, {}) ??
      new DbError('db.query.failed');
  for (const field of ['constraint', 'constraint_name']) {
    const error = answered('23505', { [field]: 'orders_pk' });
    assertEquals([error.sqlState, error.constraint], ['23505', 'orders_pk']);
  }
  assertEquals(answered('Z1234').sqlState, 'Z1234');
  assertEquals(answered('23505', { constraint: 'no name (1)' }).constraint, undefined);
  for (const code of ['55P03', '40001', '53100', 'P0001', 'Z1234']) {
    assert(isPostgresRefusal({ code, severity: 'ERROR' }), code);
  }
  for (const raw of [{ code: 'ECONNRESET' }, { code: 'EPIPE' }, new Error('57P01'), undefined]) {
    assertEquals(isPostgresRefusal(raw), false);
  }
});
