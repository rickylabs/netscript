import { assert, assertEquals, assertNotEquals, assertRejects } from '@std/assert';
import { MemoryKvAdapter } from '@netscript/kv';
import type { WorkerIdempotencyInput } from '../runtime/mod.ts';
import {
  KvWorkerIdempotencyStore,
  type KvWorkerIdempotencyStoreOptions,
} from './kv-worker-idempotency-store.ts';
import type { WorkerTriggerReceipt } from './kv-worker-trigger-acceptance.ts';

const DAY_MS = 86_400_000;
const trigger: WorkerIdempotencyInput = {
  concept: 'job',
  targetId: 'send-invoice',
  idempotencyKey: 'invoice-1',
  payload: { invoice: 1, lines: [{ sku: 'a', count: 2 }] },
};

function fixture(kv: MemoryKvAdapter, options: Partial<KvWorkerIdempotencyStoreOptions> = {}) {
  let now = Date.parse('2026-01-01T00:00:00.000Z');
  const store = new KvWorkerIdempotencyStore({ kv, now: () => new Date(now), ...options });
  const enqueued: WorkerTriggerReceipt[] = [];
  return {
    store,
    enqueued,
    advance: (ms: number) => now += ms,
    accept: (input: WorkerIdempotencyInput = trigger, delayMs?: number) =>
      store.acceptTrigger(input, (receipt) => {
        enqueued.push(receipt);
        return Promise.resolve();
      }, { delayMs }),
  };
}

Deno.test('a trigger without a key is a new run on every call', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept, enqueued } = fixture(kv);
  const unkeyed = { ...trigger, idempotencyKey: undefined };

  const first = await accept(unkeyed);
  const second = await accept(unkeyed);

  assertEquals(enqueued, [first, second]);
  assertNotEquals(first?.executionId, second?.executionId);
  assertEquals(first?.acceptedAt, '2026-01-01T00:00:00.000Z');
});

Deno.test('the same key and payload get the first receipt and one message', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept, advance, enqueued } = fixture(kv);

  const first = await accept();
  advance(60_000);
  const reordered = { lines: [{ count: 2, sku: 'a' }], invoice: 1 };
  const second = await accept({ ...trigger, payload: reordered });

  assert(first);
  assertEquals(second, first);
  assertEquals(enqueued, [first]);
});

Deno.test('concurrent calls with one key share one run id', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept, enqueued } = fixture(kv);

  const receipts = await Promise.all(Array.from({ length: 8 }, () => accept()));

  assertEquals(new Set(receipts.map((receipt) => receipt?.executionId)).size, 1);
  assertEquals(new Set(enqueued.map((receipt) => receipt.executionId)).size, 1);
});

Deno.test('a key that belongs to another payload is refused before the queue', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept, enqueued } = fixture(kv);
  await accept();

  assertEquals(await accept({ ...trigger, payload: { invoice: 2 } }), null);
  assertEquals(await accept({ ...trigger, payload: undefined }), null);
  assertEquals(enqueued.length, 1);
});

Deno.test('a key belongs to one job or task', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept } = fixture(kv);

  const receipts = [
    await accept(),
    await accept({ ...trigger, targetId: 'send-reminder' }),
    await accept({ ...trigger, concept: 'task' }),
  ];

  assertEquals(new Set(receipts.map((receipt) => receipt?.executionId)).size, 3);
});

Deno.test('a message the queue refused is sent again under the same receipt', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, advance, enqueued } = fixture(kv);
  const refused: WorkerTriggerReceipt[] = [];
  await assertRejects(
    () =>
      store.acceptTrigger(trigger, (receipt) => {
        refused.push(receipt);
        return Promise.reject(new Error('queue unavailable'));
      }),
    Error,
    'queue unavailable',
  );
  advance(1_000);

  const receipt = await accept();
  await accept();

  assertEquals(refused, [receipt]);
  assertEquals(enqueued, [receipt]);
});

Deno.test('a lost confirmation keeps the receipt and only repeats the message', async () => {
  await using kv = new MemoryKvAdapter();
  let failing = true;
  const { accept, enqueued } = fixture(kv, {
    kv: {
      get: (key) => kv.get(key),
      has: (key) => kv.has(key),
      delete: (key) => kv.delete(key),
      set: (key, value, options) => kv.set(key, value, options),
      atomic: (checks, mutations) =>
        failing &&
          mutations.some((mutation) =>
            mutation.type === 'set' && Reflect.get(Object(mutation.value), 'enqueued')
          )
          ? Promise.reject(new Error('KV write lost'))
          : kv.atomic(checks, mutations),
    },
  });

  const first = await accept();
  failing = false;
  const second = await accept();
  const third = await accept();

  assert(first);
  assertEquals([second, third], [first, first]);
  assertEquals(enqueued, [first, first]);
});

Deno.test('a run that finished before the first acceptance keeps its id', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, enqueued } = fixture(kv);
  const claim = await store.claim(trigger);
  await store.markApplied(claim.key, undefined, claim.token, { executionId: 'earlier-run' });

  const receipt = await accept();

  assertEquals(receipt?.executionId, 'earlier-run');
  assertEquals(enqueued, []);
});

const ACCEPTED = ['workers', 'idempotency', 'accepted', 'job:send-invoice:invoice-1'];

Deno.test('a key keeps its meaning after the receipt has expired', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, advance, enqueued } = fixture(kv);
  const first = await accept();
  assert(first);
  await kv.delete(ACCEPTED);
  const claim = await store.claim({ ...trigger, acceptedAt: first.acceptedAt });
  await store.markApplied(claim.key, undefined, claim.token, { executionId: first.executionId });
  advance(8 * DAY_MS);

  assertEquals(await accept({ ...trigger, payload: { invoice: 2 } }), null);

  const { executionId, acceptedAt } = first;
  assertEquals(await accept(), { executionId, acceptedAt });
  assertEquals(await store.findTrigger(trigger), {
    status: 'accepted',
    receipt: { executionId, acceptedAt },
  });
  assertEquals(enqueued, [first]);
});

Deno.test('a run that could not be settled keeps its key', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, enqueued } = fixture(kv);
  const claim = await store.claim(trigger);
  await store.quarantine({
    key: claim.key,
    concept: 'job',
    targetId: 'send-invoice',
    executionId: 'unconfirmed-run',
    reason: 'post_effect_mark_applied_unconfirmed',
    failureClass: 'unknown_commit_outcome',
    errorMessage: 'no answer',
    quarantinedAt: '2026-01-01T00:00:00.000Z',
    token: claim.token,
  });

  assertEquals((await accept())?.executionId, 'unconfirmed-run');
  assertEquals(await accept({ ...trigger, payload: { invoice: 2 } }), null);
  assertEquals(enqueued, []);
});

Deno.test('a settled run with an unknown payload is a conflict', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, enqueued } = fixture(kv);
  // A marker that was written without a claim says nothing about the payload.
  await store.markApplied('job:send-invoice:invoice-1', DAY_MS, undefined, {
    executionId: 'earlier-run',
  });

  assertEquals(await accept(), null);
  assertEquals(await store.findTrigger(trigger), { status: 'conflict' });
  assertEquals(enqueued, []);
});

Deno.test('a late confirmation never replaces a newer reservation', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept, enqueued } = fixture(kv);
  const newer = { ...trigger, payload: { invoice: 2 } };
  let second: WorkerTriggerReceipt | null = null;

  const first = await store.acceptTrigger(trigger, async () => {
    // The reservation expires while the queue is slow, and the key gets another trigger.
    await kv.delete(ACCEPTED);
    second = await accept(newer);
  });

  assert(first && second);
  assertNotEquals(second, first);
  assertEquals(await accept(newer), second);
  assertEquals(await accept(), null);
  assertEquals(enqueued, [second]);
});

Deno.test('looking up a trigger tells whether its message is in the queue', async () => {
  await using kv = new MemoryKvAdapter();
  const { store, accept } = fixture(kv);
  const enqueue = () => Promise.reject(new Error('queue unavailable'));

  assertEquals(await store.findTrigger(trigger), { status: 'unknown' });
  await assertRejects(() => store.acceptTrigger(trigger, enqueue), Error, 'queue unavailable');
  assertEquals(await store.findTrigger(trigger), { status: 'unknown' });

  const receipt = await accept();
  assert(receipt);
  assertEquals(await store.findTrigger(trigger), { status: 'accepted', receipt });
  const other = { ...trigger, payload: { invoice: 2 } };
  assertEquals(await store.findTrigger(other), { status: 'conflict' });
  assertEquals(await store.findTrigger({ ...trigger, idempotencyKey: undefined }), {
    status: 'unknown',
  });
});

Deno.test('an applied marker stays as long as its run has to be known', async () => {
  await using kv = new MemoryKvAdapter();
  const expiries: (number | undefined)[] = [];
  const { store } = fixture(kv, {
    kv: {
      get: (key) => kv.get(key),
      has: (key) => kv.has(key),
      set: (key, value, options) => kv.set(key, value, options),
      delete: (key) => kv.delete(key),
      atomic: (checks, mutations) => {
        for (const mutation of mutations) {
          if (mutation.type === 'set' && mutation.key.includes('applied')) {
            expiries.push(mutation.expireIn);
          }
        }
        return kv.atomic(checks, mutations);
      },
    },
  });
  for (const keepUntil of ['2026-01-09T00:00:00.000Z', '2026-01-01T01:00:00.000Z', undefined]) {
    const idempotencyKey = `invoice-${keepUntil}`;
    const claim = await store.claim({ ...trigger, idempotencyKey });
    await store.markApplied(claim.key, undefined, claim.token, { executionId: 'run', keepUntil });
  }

  assertEquals(expiries, [8 * DAY_MS, DAY_MS, DAY_MS]);
});

Deno.test('a receipt is kept for the receipt time after the delay has ended', async () => {
  await using kv = new MemoryKvAdapter();
  const expiries: (number | undefined)[] = [];
  const { accept } = fixture(kv, {
    kv: {
      get: (key) => kv.get(key),
      has: (key) => kv.has(key),
      set: (key, value, options) => {
        expiries.push(options?.expireIn);
        return kv.set(key, value, options);
      },
      delete: (key) => kv.delete(key),
      atomic: (checks, mutations) => {
        for (const mutation of mutations) {
          if (mutation.type === 'set') expiries.push(mutation.expireIn);
        }
        return kv.atomic(checks, mutations);
      },
    },
  });

  await accept(trigger, 2 * DAY_MS);

  assertEquals(expiries, [9 * DAY_MS, 9 * DAY_MS]);
});

Deno.test('a key is free again when its receipt has expired', async () => {
  await using kv = new MemoryKvAdapter();
  const { accept, enqueued } = fixture(kv, {
    activeTtlMs: 5,
    appliedTtlMs: 5,
    receiptTtlMs: 5,
  });

  const first = await accept();
  await new Promise((resolve) => setTimeout(resolve, 25));
  const second = await accept();

  assertNotEquals(second?.executionId, first?.executionId);
  assertEquals(enqueued.length, 2);
});
