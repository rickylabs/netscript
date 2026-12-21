import { strict as assert } from 'node:assert';
import { Cause, Effect, Exit, Option } from 'effect';
import { type Deferred, effectScope, mismatch, type Native, nativeScope } from './scope.ts';

Deno.test('a revoked method cannot be rebound to another receiver or newly opened scope', async () => {
  let calls = 0;
  const ops: Native = {
    ping: () => {
      calls++;
      return Promise.resolve(1);
    },
    ids: () => Promise.resolve(Object.freeze([1])),
    append: () => Promise.resolve(),
  };
  let first!: Native;
  await nativeScope(ops, new AbortController().signal, (api) => {
    first = api;
    return Promise.resolve('commit');
  });
  await nativeScope(ops, new AbortController().signal, async (api) => {
    await assert.rejects(first.ping.call(api), (err) => err === mismatch);
    assert.equal(await api.ping(), 1);
    return 'commit';
  });
  assert.equal(calls, 1);
});

Deno.test('Effect constructed in scope and executed after interruption cannot call the backing method', async () => {
  let deferred!: ReturnType<Deferred['ping']>;
  let calls = 0;
  const result = await effectScope({
    ping: () => {
      calls++;
      return Promise.resolve(1);
    },
    ids: () => Promise.resolve([]),
    append: () => Promise.resolve(),
  }, (api) => {
    deferred = api.ping();
    return Effect.interrupt;
  });
  assert(Exit.isFailure(result) && Cause.hasInterruptsOnly(result.cause));
  const late = await Effect.runPromiseExit(deferred);
  assert(Exit.isFailure(late));
  assert.equal(Option.getOrThrow(Cause.findErrorOption(late.cause)), mismatch);
  assert.equal(calls, 0);
});

Deno.test('a database error cannot satisfy the context-mismatch oracle or leak its cause', async () => {
  const signal = new AbortController();
  await nativeScope(
    {
      ping: () => Promise.reject(Object.assign(new Error('private'), { code: '42501' })),
      ids: () => Promise.resolve([]),
      append: () => Promise.resolve(),
    },
    signal.signal,
    async (api) => {
      await assert.rejects(api.ping(), (e) => {
        assert.deepEqual(e, { code: 'db.operation_failed' });
        return true;
      });
      return 'rollback';
    },
  ).then(() => assert.fail('rollback expected'), (e) => assert.match(String(e), /rollback/));
});

Deno.test('a detached operation forces rollback and delays release until it settles', async () => {
  const latch = Promise.withResolvers<void>();
  const began = Promise.withResolvers<void>();
  const order: string[] = [];
  const tx = nativeScope(
    {
      ping: () => Promise.resolve(1),
      ids: () => Promise.resolve([]),
      append: async () => {
        began.resolve();
        await latch.promise;
        order.push('settled');
      },
    },
    new AbortController().signal,
    async (api) => {
      void api.append();
      await assert.rejects(api.ping(), (e) => e === mismatch);
      return 'commit';
    },
  ).finally(() => {
    order.push('released');
  });
  await began.promise;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(order, []);
  latch.resolve();
  await assert.rejects(tx, (e) => e === mismatch);
  assert.deepEqual(order, ['settled', 'released']);
});
