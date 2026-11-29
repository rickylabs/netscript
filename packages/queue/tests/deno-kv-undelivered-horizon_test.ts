import { assert, assertEquals } from '@std/assert';
import { delay } from '@std/async';
import { QueueReceiptRetainedError } from '../mod.ts';
import { DenoKvAdapter } from '../adapters/deno-kv.adapter.ts';
import { KvUndeliveredRecoveryController } from '../adapters/_kv-queue/undelivered-recovery.ts';

/** Controller over a fake clock whose sweeps can be made to fail. */
function controller(horizonMs = 1_000) {
  const state = { now: 0, sweeps: 0, fail: false };
  const ctrl = new KvUndeliveredRecoveryController(
    () => true,
    () => {
      state.sweeps += 1;
      return state.fail ? Promise.reject(new Error('undelivered scan failed')) : Promise.resolve(0);
    },
    { retentionHorizonMs: horizonMs, now: () => state.now },
  );
  return { ctrl, state };
}

Deno.test('KvUndeliveredRecoveryController stops sweeping once retained receipts age past the horizon', async () => {
  // A peer listener on the same database can settle every retained receipt, so this process never
  // sees a clean local delivery. Tracking must still end after the retention horizon.
  const { ctrl, state } = controller();
  for (const id of ['m-1', 'm-2', 'm-3', 'm-4']) ctrl.trackRetained('peer-q', id);
  await delay(200);
  assert(state.sweeps >= 1, 'recovery sweeps while receipts are fresh');

  state.now = 1_500;
  const settled = state.sweeps;
  await delay(2_500);
  assert(state.sweeps <= settled + 1, `sweeping continued (${settled} -> ${state.sweeps})`);
  const after = state.sweeps;
  await delay(500);
  assertEquals(state.sweeps, after);

  // Re-retaining a receipt starts tracking again.
  ctrl.trackRetained('peer-q', 'm-5');
  await delay(200);
  assert(state.sweeps > after);
  ctrl.clearAll();
});

Deno.test('KvUndeliveredRecoveryController never retires a receipt on a failed sweep past the horizon', async () => {
  const { ctrl, state } = controller();
  ctrl.trackRetained('outage-q', 'm-1');
  state.fail = true;
  state.now = 5_000;
  await delay(1_200);
  const failed = state.sweeps;
  assert(failed >= 2, 'sweeps keep running while scans fail past the horizon');

  // Scans recover: the next successful sweep runs, and only then is the receipt retired.
  state.fail = false;
  await delay(2_300);
  assert(state.sweeps > failed, 'a successful sweep ran after the outage');
  const retired = state.sweeps;
  await delay(2_200);
  assertEquals(state.sweeps, retired, 'tracking ended after the successful sweep');
  ctrl.clearAll();
});

Deno.test('KvUndeliveredRecoveryController keeps a receipt retained again during a sweep', async () => {
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  let now = 0;
  let sweeps = 0;
  const ctrl = new KvUndeliveredRecoveryController(
    () => true,
    async () => {
      sweeps += 1;
      if (sweeps === 1) {
        entered.resolve();
        await release.promise;
      }
      return 0;
    },
    { retentionHorizonMs: 1_000, now: () => now },
  );
  ctrl.trackRetained('late-q', 'm-1');
  await entered.promise;
  // The sweep started at time 0. The receipt is retained again later, so that sweep must not
  // retire it even though it finishes after the horizon.
  now = 1_500;
  ctrl.trackRetained('late-q', 'm-1');
  release.resolve();
  await delay(600);
  assert(sweeps >= 2, 'the receipt retained during the sweep is still being recovered');
  ctrl.clearAll();
});

Deno.test('DenoKvAdapter retries a failed resume scan until it recovers an existing native fallback', async () => {
  const prefix = '__netscript_kv_queue_undelivered';
  const dir = await Deno.makeTempDir({ prefix: 'kv-queue-resume-scan-' });
  const raw = await Deno.openKv(`${dir}/q.sqlite`);
  const queueName = 'resume-scan';
  let scansFail = false;
  let healthy = false;
  let delivered = 0;
  let messageId = '';
  // Shorten native retries, and let the test fail undelivered-prefix scans on demand.
  const kv = new Proxy(raw, {
    get(target, prop) {
      if (prop === 'enqueue') {
        return (value: unknown, options?: Record<string, unknown>) =>
          target.enqueue(value, { ...options, backoffSchedule: [10] });
      }
      if (prop === 'list') {
        return (selector: Deno.KvListSelector, options?: Deno.KvListOptions) => {
          if ('prefix' in selector && selector.prefix[0] === prefix && scansFail) {
            throw new Error('undelivered scan unavailable');
          }
          return target.list(selector, options);
        };
      }
      const value = Reflect.get(target, prop, target);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const queue = DenoKvAdapter.withKv<string>(kv, queueName);
  const handler = (_: string, ctx: { messageId: string }) => {
    messageId = ctx.messageId;
    if (!healthy) return Promise.reject(new QueueReceiptRetainedError('effect not yet settled'));
    delivered += 1;
    return Promise.resolve();
  };
  const first = new AbortController();
  let second: AbortController | undefined;
  let firstListen: Promise<void> | undefined;
  let secondListen: Promise<void> | undefined;
  try {
    firstListen = queue.listen(handler, { signal: first.signal });
    await queue.enqueue('payload');
    const exhausted = Date.now() + 8_000;
    while (!messageId || (await raw.get([prefix, queueName, messageId])).value === null) {
      assert(Date.now() < exhausted, 'native retries did not exhaust into the fallback');
      await delay(15);
    }

    // Pause and resume the listener while undelivered scans fail.
    first.abort();
    await firstListen;
    scansFail = true;
    second = new AbortController();
    secondListen = queue.listen(handler, { signal: second.signal });
    await delay(100);
    healthy = true;
    scansFail = false;

    const recovered = Date.now() + 6_000;
    while (delivered === 0) {
      assert(Date.now() < recovered, 'the fallback was not recovered after scans healed');
      await delay(20);
    }
    assertEquals(delivered, 1);
    assertEquals((await raw.get([prefix, queueName, messageId])).value, null);
  } finally {
    first.abort();
    second?.abort();
    await Promise.allSettled([firstListen, secondListen]);
    await queue.stop();
    raw.close();
    await Deno.remove(dir, { recursive: true });
  }
});

Deno.test('KvUndeliveredRecoveryController ignores a late scan failure for a departed queue', () => {
  // No cleanup on purpose: the op sanitizer fails the test if retryScan armed a timer.
  let sweeps = 0;
  const ctrl = new KvUndeliveredRecoveryController(
    () => false,
    () => {
      sweeps += 1;
      return Promise.resolve(0);
    },
  );
  ctrl.retryScan('departed-q');
  assertEquals(sweeps, 0);
});
