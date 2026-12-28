import { assert, assertEquals, assertRejects, assertThrows } from '@std/assert';
import { DbError } from '@netscript/database/contracts';
import { createDbHooks, type DbHookRegistration, type DbQueryContext } from '../src/hooks/mod.ts';

const request = { target: 'app', space: 'sales', tx: {}, credentials: 'forbidden' };
const query = {
  ...request,
  operation: 'UPDATE',
  collection: 'orders',
  hasWhere: false,
  sql: 'forbidden',
  error: new Error('forbidden'),
} as const;

Deno.test('query hooks resolve dependencies once and veto synchronously before dispatch', () => {
  const events: string[] = [];
  const after = ['auth'];
  const guard = {
    beforeQuery(ctx: DbQueryContext): false | void {
      events.push('guard');
      if (ctx.operation === 'UPDATE' && !ctx.hasWhere) return false;
    },
  };
  const hooks = createDbHooks([
    { name: 'policy.guard', after, query: guard },
    {
      name: 'end',
      after: ['policy.guard'],
      query: {
        beforeQuery() {
          events.push('end');
        },
      },
    },
    {
      name: 'auth',
      query: {
        beforeQuery(ctx) {
          assert(Object.isFrozen(ctx));
          assertEquals(Object.keys(ctx).sort(), [
            'collection',
            'durationMs',
            'hasWhere',
            'limit',
            'operation',
            'space',
            'target',
          ]);
          assert(!JSON.stringify(ctx).includes('forbidden'));
          events.push('auth');
        },
      },
    },
  ]);
  after[0] = 'end';
  guard.beforeQuery = () => {};
  const error = assertThrows(() => {
    hooks.query('beforeQuery', query);
    events.push('wire');
  }, DbError);
  assertEquals(error.code, 'db.policy.denied');
  assertEquals(events, ['auth', 'guard']);
  const result = hooks.query('beforeQuery', { ...query, hasWhere: true });
  assertEquals(result, undefined);
  assertEquals(events, ['auth', 'guard', 'auth', 'guard', 'end']);
});

Deno.test('invalid dependencies and untrusted facts are refused before delivery', () => {
  for (
    const items of [
      [{ name: 'a' }, { name: 'a' }],
      [{ name: 'a', after: ['b'] }],
      [{ name: 'a', after: ['a'] }],
      [{ name: 'a', after: ['b'] }, { name: 'b', after: ['a'] }],
      [{ name: 'a', after: ['b', 'b'] }, { name: 'b' }],
      [{ name: 'bad name' }],
    ]
  ) assertThrows(() => createDbHooks(items), TypeError);
  let calls = 0;
  const hooks = createDbHooks([{
    name: 'audit',
    query: {
      onError() {
        calls++;
      },
    },
  }]);
  for (
    const invalid of [
      { space: 'https://forbidden' },
      { target: 'user@host' },
      { limit: -1 },
      { durationMs: Infinity },
      { collection: 'a;select 1' },
      { collection: 'Customer' },
      { adopted: 'yes', collection: 'Customer' },
      { adopted: true, collection: 'a'.repeat(64) },
      { adopted: true, collection: 'a\0' },
      { operation: 'SELECT 1' },
      { hasWhere: {} },
    ]
  ) {
    assertThrows(() => hooks.query('onError', Object.assign({}, query, invalid)), TypeError);
  }
  assertEquals(calls, 0);
});

Deno.test('a query of an adopted space carries the name that the table has in the database', () => {
  const seen: unknown[] = [];
  const hooks = createDbHooks([{
    name: 'names',
    query: {
      beforeQuery(ctx) {
        seen.push(ctx);
      },
    },
  }]);
  const { target, space, operation, hasWhere } = query;
  const facts = { target, space, operation, hasWhere, collection: 'Order Item', adopted: true };
  hooks.query('beforeQuery', facts);
  assertEquals(seen, [{ ...facts, limit: undefined, durationMs: undefined }]);
});

Deno.test('no pending promise or thenable may escape any query phase', async () => {
  const cases = [() => Promise.reject(new Error('forbidden')), () => ({
    then(done: () => void) {
      done();
    },
  })];
  for (const phase of ['beforeQuery', 'afterQuery', 'onError'] as const) {
    for (const callback of cases) {
      const hooks = createDbHooks([{ name: 'async', query: { [phase]: callback } }]);
      assertThrows(() => hooks.query(phase, query), TypeError, 'synchronously');
    }
  }
  await new Promise((resolve) => setTimeout(resolve, 0));
});

Deno.test('successful query notifications are synchronous and carry only projected facts', () => {
  const list: unknown[] = [];
  const hooks = createDbHooks([{
    name: 'timing',
    query: {
      afterQuery(ctx) {
        list.push(ctx.durationMs);
      },
      onError(ctx) {
        list.push(Object.hasOwn(ctx, 'error'));
      },
    },
  }]);
  hooks.query('afterQuery', { ...query, durationMs: 2 });
  hooks.query('onError', query);
  assertEquals(list, [2, false]);
});

Deno.test('async observers run in order and terminal failure never causes rollback or replay', async () => {
  const events: string[] = [];
  const inputs: unknown[] = [];
  function register(name: string, after?: string[]): DbHookRegistration {
    const report = async (ctx: unknown) => {
      inputs.push(ctx);
      events.push(name);
      await Promise.resolve();
      events.push(name + '.done');
      if (name === 'first') throw new Error('forbidden');
    };
    return {
      name,
      after,
      connection: { onConnect: report },
      migration: { beforeMigrate: report, afterMigrate: report },
      transaction: { afterCommit: report, afterRollback: report },
    };
  }
  const hooks = createDbHooks([register('end', ['first']), register('first')]);
  for (const phase of ['onConnect', 'beforeMigrate'] as const) {
    events.length = 0;
    const error = await assertRejects(() => hooks.observe(phase, request), DbError);
    assertEquals(error.message, 'db.policy.denied');
    assertEquals(events, ['first', 'first.done']);
  }
  for (const phase of ['afterCommit', 'afterRollback', 'afterMigrate'] as const) {
    events.length = 0;
    const failed = await hooks.observe(phase, request);
    assertEquals(events, ['first', 'first.done', 'end', 'end.done']);
    assertEquals(failed, ['first']);
    assert(Object.isFrozen(failed));
  }
  assertEquals(inputs.length, 8);
  for (const input of inputs) {
    assert(Object.isFrozen(input));
    assertEquals(input, { target: 'app', space: 'sales' });
  }
});

Deno.test('an empty hook registry still rejects unknown phases', async () => {
  for (const hooks of [createDbHooks([]), createDbHooks([{ name: 'guard' }])]) {
    for (const phase of ['bogus', 'constructor', '__proto__']) {
      assertThrows(() => Reflect.apply(hooks.query, hooks, [phase, query]), TypeError);
      await assertRejects(() => Reflect.apply(hooks.observe, hooks, [phase, request]), TypeError);
    }
  }
});

Deno.test('a throwing then getter cannot replace a query contract failure', () => {
  const hooks = createDbHooks([{
    name: 'guard',
    query: {
      onError: () => ({
        get then() {
          throw new Error('untrusted');
        },
      }),
    },
  }]);
  assertThrows(() => hooks.query('onError', query), TypeError, 'synchronously');
});
