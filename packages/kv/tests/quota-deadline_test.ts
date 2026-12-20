import { assertEquals, assertStrictEquals } from '@std/assert';
import { FakeTime } from '@std/testing/time';
import { openReservation } from '../adapters/redis/fixed-window.ts';

async function setup() {
  const ready = Promise.withResolvers<typeof redis>();
  const response = Promise.withResolvers<number[]>();
  const state = { acquires: 0, writes: 0 };
  const redis = {
    call: () => Promise.resolve(-2),
    eval() {
      state.writes++;
      return response.promise;
    },
  };
  const connection = {
    ensureClient: () => ++state.acquires === 1 ? Promise.resolve(redis) : ready.promise,
  } as unknown as Parameters<typeof openReservation>[0];
  const reserve = await openReservation(connection, 'limits', 1000);
  return {
    state,
    connect: () => ready.resolve(redis),
    reply: () => response.resolve([1, 9, 10]),
    run: (signal?: AbortSignal) => reserve(['a'], 5, 10, signal),
  };
}

Deno.test('quota deadline: a late reconnect cannot start a write', async () => {
  using clock = new FakeTime();
  const api = await setup();
  const pending = api.run().then(() => 'success', (error) => error.name);
  clock.tick(1000);
  await clock.runMicrotasks();
  api.connect();
  api.reply();
  assertEquals(await pending, 'TimeoutError');
  assertEquals(api.state.writes, 0);
  assertEquals(await api.run(), { allowed: true, observedAt: 9, resetAt: 10 });
  assertEquals(api.state.writes, 1);
});

Deno.test('quota deadline: reconnect and reply share one budget and never repeat a write', async () => {
  using clock = new FakeTime();
  const api = await setup();
  let outcome = 'waiting';
  const pending = api.run().then(() => outcome = 'success', (error) => outcome = error.name);
  clock.tick(800);
  api.connect();
  await clock.runMicrotasks();
  assertEquals(api.state.writes, 1);
  clock.tick(199);
  await clock.runMicrotasks();
  assertEquals(outcome, 'waiting');
  clock.tick(1);
  await clock.runMicrotasks();
  const atCutoff = outcome;
  api.reply();
  await pending;
  assertEquals(atCutoff, 'TimeoutError');
  assertEquals(api.state.writes, 1);
});

Deno.test('quota deadline: caller cancellation wins before and during reconnect and after dispatch', async () => {
  using clock = new FakeTime();
  for (const stage of ['before', 'acquire', 'reply']) {
    const api = await setup();
    const caller = new AbortController();
    const reason = new Error('cancelled');
    if (stage === 'before') caller.abort(reason);
    const pending = api.run(caller.signal).catch((error) => error);
    if (stage === 'reply') {
      api.connect();
      await clock.runMicrotasks();
    }
    caller.abort(reason);
    api.connect();
    api.reply();
    assertStrictEquals(await pending, reason);
    assertEquals(api.state, {
      acquires: stage === 'before' ? 1 : 2,
      writes: stage === 'reply' ? 1 : 0,
    });
  }
});
