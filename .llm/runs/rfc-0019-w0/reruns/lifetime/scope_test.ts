import { strict as assert } from 'node:assert';
import { Cause, Effect, Exit, Option } from 'effect';
import { type Deferred, mismatch, type Native, type Private, scoped } from './scope.ts';

function operations() {
  let calls = 0;
  const entered = Promise.withResolvers<AbortSignal>();
  const drained = Promise.withResolvers<void>();
  const ops: Private = {
    ping() {
      calls++;
      return Promise.resolve(1 as const);
    },
    ids() {
      calls++;
      return Promise.resolve(Object.freeze([1]));
    },
    append() {
      calls++;
      return Promise.resolve();
    },
    async wait(signal) {
      calls++;
      entered.resolve(signal);
      await drained.promise;
      throw new Error('private driver failure');
    },
  };
  return { ops, entered: entered.promise, drain: () => drained.resolve(), calls: () => calls };
}
async function refused(program: ReturnType<Deferred['ping']>) {
  const result = await Effect.runPromiseExit(program);
  assert(Exit.isFailure(result));
  assert.equal(Option.getOrThrow(Cause.findErrorOption(result.cause)), mismatch);
}
Deno.test('native revocation is synchronous on abort and the lease waits for the driver', async () => {
  const test = operations(), cancel = new AbortController();
  let old!: Native;
  let finished = false;
  const tx = scoped(test.ops, {
    driver: 'native',
    async run(api) {
      old = api;
      await api.wait();
      return 'commit';
    },
  }, cancel.signal).finally(() => {
    finished = true;
  });
  const active = await test.entered;
  cancel.abort();
  assert(active.aborted);
  await assert.rejects(old.ping(), (e) => e === mismatch);
  assert(!finished);
  test.drain();
  assert.deepEqual(await tx, { decision: 'aborted', discard: true });
  assert.equal(test.calls(), 1);
});
Deno.test('Effect interruption revokes prebuilt programs before the SQL drain finishes', async () => {
  const test = operations(), cancel = new AbortController();
  let late!: ReturnType<Deferred['ping']>;
  let finished = false;
  const tx = scoped(test.ops, {
    driver: 'effect',
    run: (api) =>
      Effect.gen(function* () {
        late = api.ping();
        yield* api.wait();
        return 'commit';
      }),
  }, cancel.signal).finally(() => {
    finished = true;
  });
  const active = await test.entered;
  cancel.abort();
  assert(active.aborted);
  await refused(late);
  assert(!finished);
  test.drain();
  assert.deepEqual(await tx, { decision: 'interrupted', discard: true });
  await refused(late);
  assert.equal(test.calls(), 1);
});
Deno.test('a driver error caught by user code cannot recreate a commit decision or expose the error', async () => {
  const test = operations();
  test.drain();
  let observed: unknown;
  const result = await scoped(test.ops, {
    driver: 'native',
    async run(api) {
      try {
        await api.wait();
      } catch (e) {
        observed = e;
      }
      await assert.rejects(api.ids(), (e) => e === mismatch);
      return 'commit';
    },
  }, new AbortController().signal);
  assert.deepEqual(observed, { code: 'db.operation_failed', retryable: false });
  assert.deepEqual(result, { decision: 'rejected', discard: true });
  assert.equal(test.calls(), 1);
});
Deno.test('pre-aborted input never invokes the callback', async () => {
  const test = operations();
  const result = await scoped(
    test.ops,
    { driver: 'native', run: (api) => api.ping() },
    AbortSignal.abort(),
  );
  assert.deepEqual(result, { decision: 'aborted', discard: true });
  assert.equal(test.calls(), 0);
});
