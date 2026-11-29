import { assert, assertEquals } from '@std/assert';
import { delay } from '@std/async';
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
