import { assertEquals } from 'jsr:@std/assert@^1';
import { delay } from 'jsr:@std/async@^1';
import { type KvEntry, type KvKey, MemoryKvAdapter } from '@netscript/kv';
import { KvWorkerIdempotencyStore } from './kv-worker-idempotency-store.ts';

const input = (messageId: string) => ({
  concept: 'job' as const,
  targetId: 'pay',
  idempotencyKey: 'order-1',
  messageId,
  deliveryCount: 1,
});

/** Leave a TTL-0 pending-completion guard owned by `messageId`, as Case (a) does. */
async function strandGuard(store: KvWorkerIdempotencyStore, messageId: string): Promise<string> {
  const claim = await store.claim(input(messageId));
  assertEquals(claim.claimed, true);
  await store.markApplied(claim.key, 0, claim.token, { executionId: `exec-${messageId}` });
  return claim.key;
}

Deno.test('KvWorkerIdempotencyStore records a settled receipt for the guard owner atomically with clearing the guard', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'msg-1');

  await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });

  const owner = await store.claim(input('msg-1'));
  assertEquals(owner.claimed, false);
  assertEquals(owner.alreadyApplied, true);
  assertEquals(owner.receiptSettled, true);
  assertEquals(owner.appliedMessageId, 'msg-1');
  assertEquals(owner.appliedExecutionId, 'exec-msg-1');
  assertEquals((await store.inspect(input('msg-1')))?.receiptSettled, true);

  // The proof answers only for the owner message: a distinct receipt claims normally at TTL 0.
  const distinct = await store.claim(input('msg-2'));
  assertEquals(distinct.claimed, true);
  assertEquals(distinct.receiptSettled, undefined);
  assertEquals(await store.inspect(input('msg-3')), null);
});

Deno.test('KvWorkerIdempotencyStore normal-path guard clear writes no settled receipt', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'msg-1');

  await store.clearPendingCompletion(key, 'exec-msg-1');

  assertEquals(await store.inspect(input('msg-1')), null);
});

Deno.test('KvWorkerIdempotencyStore settled receipts expire after the effective receipt TTL', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({
    kv,
    appliedTtlMs: 0,
    activeTtlMs: 10,
    receiptTtlMs: 30,
  });
  const key = await strandGuard(store, 'msg-1');
  await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });
  assertEquals((await store.inspect(input('msg-1')))?.receiptSettled, true);

  await delay(80);
  assertEquals(await store.inspect(input('msg-1')), null);
});

Deno.test('KvWorkerIdempotencyStore receipt TTL never drops below the applied TTL', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({
    kv,
    appliedTtlMs: 60_000,
    activeTtlMs: 10,
    receiptTtlMs: 5,
  });
  const claim = await store.claim(input('msg-1'));
  await store.markApplied(claim.key, 60_000, claim.token, { executionId: 'exec-msg-1' });
  await store.clearPendingCompletion(claim.key, 'exec-msg-1', { recordSettledReceipt: true });

  await delay(40);
  const receipt = await kv.get<{ messageId: string }>([
    'workers',
    'idempotency',
    'settled-receipt',
    claim.key,
    'msg-1',
  ]);
  assertEquals(receipt?.value.messageId, 'msg-1');
});

/** Serves one stale (pre-commit) null read of the settled-receipt key, like a racing reader. */
class StaleReceiptReadKv extends MemoryKvAdapter {
  staleReads = 0;

  override get<T = unknown>(key: KvKey): Promise<KvEntry<T> | null> {
    if (key[2] === 'settled-receipt' && this.staleReads > 0) {
      this.staleReads -= 1;
      return Promise.resolve(null);
    }
    return super.get<T>(key);
  }
}

Deno.test('KvWorkerIdempotencyStore claim CAS fences a settled receipt committed between its reads and its write', async () => {
  await using kv = new StaleReceiptReadKv();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'msg-1');
  await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });

  kv.staleReads = 1;
  const owner = await store.claim(input('msg-1'));
  assertEquals(owner.claimed, false);
  assertEquals(owner.receiptSettled, true);
});

/** Store without compare-and-swap whose pending-guard reads can be held at a gate. */
class GatedSequentialKv {
  readonly #inner = new MemoryKvAdapter();
  pendingGate: Promise<void> | undefined;

  get<T>(key: KvKey): Promise<KvEntry<T> | null> {
    const gate = key[2] === 'pending-complete' ? this.pendingGate : undefined;
    return gate ? gate.then(() => this.#inner.get<T>(key)) : this.#inner.get<T>(key);
  }
  set(key: KvKey, value: unknown, options?: { expireIn?: number }): Promise<void> {
    return this.#inner.set(key, value, options);
  }
  delete(key: KvKey): Promise<void> {
    return this.#inner.delete(key);
  }
  has(key: KvKey): Promise<boolean> {
    return this.#inner.has(key);
  }
  close(): Promise<void> {
    return this.#inner.close();
  }
}

Deno.test('KvWorkerIdempotencyStore without compare-and-swap never lets a settled receipt claim while a recovery clear races its read', async () => {
  const kv = new GatedSequentialKv();
  try {
    const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
    const key = await strandGuard(store, 'msg-1');

    // The redelivered owner reads the key-level markers while the guard read is held, then a
    // recovery clear records its settled receipt and deletes the guard before the read resolves.
    const release = Promise.withResolvers<void>();
    kv.pendingGate = release.promise;
    const redelivery = store.claim({ ...input('msg-1'), deliveryCount: 2 });
    await delay(5);
    kv.pendingGate = undefined;
    await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });
    release.resolve();

    const claim = await redelivery;
    assertEquals(claim.claimed, false);
    assertEquals(claim.receiptSettled, true);
    assertEquals(claim.appliedExecutionId, 'exec-msg-1');
  } finally {
    await kv.close();
  }
});
