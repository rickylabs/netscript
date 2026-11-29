import { assert, assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@^1';
import { delay } from 'jsr:@std/async@^1';
import {
  type AtomicCheck,
  type AtomicMutation,
  type AtomicResult,
  type KvEntry,
  type KvKey,
  MemoryKvAdapter,
} from '@netscript/kv';
import { resolveWorkerIdempotencyKey } from '../runtime/worker-idempotency.ts';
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
    JSON.stringify([claim.key, 'msg-1']),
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

/** Memory KV whose pending-guard reads can be held at a gate. */
class GatedKv extends MemoryKvAdapter {
  pendingGate: Promise<void> | undefined;

  override get<T>(key: KvKey): Promise<KvEntry<T> | null> {
    const gate = key[2] === 'pending-complete' ? this.pendingGate : undefined;
    return gate ? gate.then(() => super.get<T>(key)) : super.get<T>(key);
  }
}

Deno.test('KvWorkerIdempotencyStore inspect() never misses a settled receipt while a recovery clear races its read', async () => {
  await using kv = new GatedKv();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'msg-1');

  // inspect() is not fenced by a claim CAS. Hold its guard read while a recovery clear records the
  // settled receipt and deletes the guard, so the receipt read must come after the guard read.
  const release = Promise.withResolvers<void>();
  kv.pendingGate = release.promise;
  const inspected = store.inspect(input('msg-1'));
  await delay(5);
  kv.pendingGate = undefined;
  await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });
  release.resolve();

  const state = await inspected;
  assertEquals(state?.receiptSettled, true);
  assertEquals(state?.appliedExecutionId, 'exec-msg-1');
});

Deno.test('KvWorkerIdempotencyStore requires compare-and-swap from its KV store', async () => {
  await using inner = new MemoryKvAdapter();
  const withoutAtomic = {
    get: inner.get.bind(inner),
    set: inner.set.bind(inner),
    delete: inner.delete.bind(inner),
    has: inner.has.bind(inner),
  };
  assertThrows(
    () => new KvWorkerIdempotencyStore({ kv: withoutAtomic as never }),
    TypeError,
    'missing atomic',
  );
});

/** Memory KV that records every expiry an atomic commit asks for. */
class ExpiryRecordingKv extends MemoryKvAdapter {
  readonly expiries: number[] = [];

  override atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    for (const mutation of mutations) {
      if (mutation.type === 'set' && mutation.expireIn !== undefined) {
        this.expiries.push(mutation.expireIn);
      }
    }
    return super.atomic(checks, mutations);
  }
}

Deno.test('KvWorkerIdempotencyStore only ever commits whole-millisecond expiries', async () => {
  await using kv = new ExpiryRecordingKv();
  // Redis rejects a fractional expiry after running the other commands of the transaction, so a
  // fractional receipt TTL must never reach a commit that also deletes the pending guard.
  const store = new KvWorkerIdempotencyStore({
    kv,
    appliedTtlMs: 0,
    activeTtlMs: 1_000.25,
    receiptTtlMs: 900_000.5,
  });
  const key = await strandGuard(store, 'msg-1');
  await store.clearPendingCompletion(key, 'exec-msg-1', { recordSettledReceipt: true });
  const claim = await store.claim(input('msg-2'));
  await store.markApplied(claim.key, 30_000.75, claim.token, { executionId: 'exec-msg-2' });

  assert(kv.expiries.length >= 3);
  for (const expireIn of kv.expiries) assertEquals(Number.isInteger(expireIn), true, `${expireIn}`);
  assert(kv.expiries.includes(900_001));
  assert(kv.expiries.includes(30_001));
});

Deno.test('KvWorkerIdempotencyStore validates receiptTtlMs the same way from options and environment', async () => {
  await using kv = new MemoryKvAdapter();
  for (const receiptTtlMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assertThrows(() => new KvWorkerIdempotencyStore({ kv, receiptTtlMs }), TypeError);
  }
  const previous = Deno.env.get('NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS');
  try {
    Deno.env.set('NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS', '-1');
    assertThrows(() => new KvWorkerIdempotencyStore({ kv }), TypeError);
    Deno.env.set('NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS', '0');
    new KvWorkerIdempotencyStore({ kv }); // zero selects the default
  } finally {
    if (previous === undefined) Deno.env.delete('NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS');
    else Deno.env.set('NETSCRIPT_WORKERS_IDEMPOTENCY_RECEIPT_TTL_MS', previous);
  }
  new KvWorkerIdempotencyStore({ kv, receiptTtlMs: 0 });
});

Deno.test('KvWorkerIdempotencyStore rejects effective TTLs no KV adapter can represent before any write', async () => {
  await using kv = new ExpiryRecordingKv();
  // Redis rejects an expiry beyond its integer range after the other commands of a transaction
  // ran, so an unrepresentable TTL, or a floor that lifts the receipt TTL into one, must fail here.
  const invalid: Array<Record<string, number>> = [
    { receiptTtlMs: 1e19 },
    { appliedTtlMs: Number.POSITIVE_INFINITY },
    { activeTtlMs: Number.NaN },
    { appliedTtlMs: Number.MAX_SAFE_INTEGER + 2 },
    { appliedTtlMs: -1 },
  ];
  for (const options of invalid) {
    assertThrows(() => new KvWorkerIdempotencyStore({ kv, ...options }), TypeError);
  }

  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const claim = await store.claim(input('msg-ttl'));
  const committedBefore = kv.expiries.length;
  await assertRejects(
    () => store.markApplied(claim.key, Number.POSITIVE_INFINITY, claim.token, { executionId: 'x' }),
    TypeError,
  );
  assertEquals(kv.expiries.length, committedBefore, 'markApplied committed nothing');
  assertEquals(await store.inspect(input('msg-ttl')), null, 'no applied state was written');
});

Deno.test('KvWorkerIdempotencyStore markApplied rejects negative or NaN TTLs without deleting the claim', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 60_000 });
  const claim = await store.claim(input('msg-bad-ttl'));
  for (const ttl of [-1, Number.NEGATIVE_INFINITY, Number.NaN]) {
    await assertRejects(
      () => store.markApplied(claim.key, ttl, claim.token, { executionId: 'exec-bad' }),
      TypeError,
    );
  }
  // The active claim survives, so neither this receipt nor a fresh store can claim it again.
  const again = await new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 60_000 }).claim(
    input('msg-bad-ttl'),
  );
  assertEquals(again.claimed, false);
  assertEquals(again.alreadyApplied, false);
});

Deno.test('KvWorkerIdempotencyStore tokenless quarantine never adopts another receipt marker', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'N');
  const record = {
    key,
    concept: 'job' as const,
    targetId: 'pay',
    executionId: 'M-row',
    reason: 'post_effect_mark_applied_unconfirmed' as const,
    failureClass: 'unknown_commit_outcome',
    errorMessage: 'unconfirmed',
    quarantinedAt: new Date().toISOString(),
  };
  // N's pending guard is not M's proof, and while it exists M cannot be quarantined either.
  await assertRejects(() => store.quarantine({ ...record, messageId: 'M' }), Error, 'conflict');
  assertEquals(await store.getQuarantined(key), null);
  // A tokenless request for N itself is matched by message id.
  const own = await store.quarantine({ ...record, messageId: 'N', executionId: 'exec-N' });
  assertEquals(own.status, 'already_applied');
  assertEquals(own.status === 'already_applied' ? own.appliedExecutionId : undefined, 'exec-N');
});

Deno.test('KvWorkerIdempotencyStore accepts only prefixes every adapter addresses identically', async () => {
  await using kv = new MemoryKvAdapter();
  const scope = (prefix: KvKey) => new KvWorkerIdempotencyStore({ kv, prefix }).recoveryScope;
  // Redis maps ['t', 1] and ['t', '1'], or ['t:a'] and ['t', 'a'], to one key; bytes are mutable.
  const rejected: KvKey[] = [
    ['tenant', 1],
    ['tenant', 1n],
    ['tenant', true],
    ['tenant', new Uint8Array([1])],
    ['tenant:a'],
    ['tenant', -0],
    ['tenant', Number.NaN],
    ['tenant', 'a\uD83D'], // a lone surrogate: stores encode it as U+FFFD
  ];
  for (const prefix of rejected) assertThrows(() => scope(prefix), TypeError, 'without ":"');
  assertEquals(scope(['tenant', 'a']), scope(['tenant', 'a']));
  assert(scope(['tenant', 'a']) !== scope(['tenant', 'b']));

  // The store keeps its own copy: changing the caller's array later moves neither keys nor scope.
  const prefix: string[] = ['tenant', 'a'];
  const store = new KvWorkerIdempotencyStore({ kv, prefix, appliedTtlMs: 0 });
  prefix[1] = 'b';
  assertEquals(store.recoveryScope, scope(['tenant', 'a']));
  const claimed = await store.claim(input('M'));
  assertEquals(claimed.claimed, true);
  assert(
    await kv.get(['tenant', 'a', 'active', claimed.key]),
    'the claim uses the original prefix',
  );
});

Deno.test('KvWorkerIdempotencyStore tokenless quarantine never releases another receipt claim', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const n = await store.claim(input('N'));
  assertEquals(n.claimed, true);
  await store.quarantine({
    key: n.key,
    concept: 'job',
    targetId: 'pay',
    executionId: 'M-row',
    messageId: 'M',
    reason: 'post_effect_mark_applied_unconfirmed',
    failureClass: 'unknown_commit_outcome',
    errorMessage: 'unconfirmed',
    quarantinedAt: new Date().toISOString(),
  });
  // N still owns its active claim and can confirm its own effect.
  await store.markApplied(n.key, 0, n.token, { executionId: 'N-row' });
});

/** Memory KV that refuses the next applied-mark commit. */
class RefuseMarkKv extends MemoryKvAdapter {
  refuseNextMark = false;

  override atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    const marks = mutations.some((m) => m.type === 'set' && m.key[2] === 'pending-complete');
    if (marks && this.refuseNextMark) {
      this.refuseNextMark = false;
      return Promise.reject(new Error('applied mark refused'));
    }
    return super.atomic(checks, mutations);
  }
}

Deno.test('KvWorkerIdempotencyStore tokenless markApplied never confirms from another receipt marker', async () => {
  await using kv = new RefuseMarkKv();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'N');
  kv.refuseNextMark = true;
  await assertRejects(
    () => store.markApplied(key, 0, undefined, { executionId: 'row-M' }),
    Error,
    'applied mark refused',
  );
});

/** Memory store that joins key parts with `:`, as the Redis adapter does. */
class ColonJoinedKv extends MemoryKvAdapter {
  static flat(key: KvKey): KvKey {
    return [key.map(String).join(':')];
  }
  override get<T>(key: KvKey) {
    return super.get<T>(ColonJoinedKv.flat(key));
  }
  override set(key: KvKey, value: unknown, options?: { expireIn?: number }) {
    return super.set(ColonJoinedKv.flat(key), value, options);
  }
  override delete(key: KvKey) {
    return super.delete(ColonJoinedKv.flat(key));
  }
  override atomic(checks: AtomicCheck[], mutations: AtomicMutation[]): Promise<AtomicResult> {
    return super.atomic(
      checks.map((c) => ({ ...c, key: ColonJoinedKv.flat(c.key) })),
      mutations.map((m) => ({ ...m, key: ColonJoinedKv.flat(m.key) })),
    );
  }
}

Deno.test('KvWorkerIdempotencyStore receipt records stay distinct when key parts are joined with ":"', async () => {
  await using kv = new ColonJoinedKv();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const delivery = (idempotencyKey: string, messageId: string) => ({
    ...input(messageId),
    idempotencyKey,
  });
  const m = await store.claim(delivery('batch', 'region:42'));
  await store.markApplied(m.key, 0, m.token, { executionId: 'exec-M' });
  await store.clearPendingCompletion(m.key, 'exec-M', { recordSettledReceipt: true });
  assertEquals((await store.claim(delivery('batch', 'region:42'))).receiptSettled, true);

  const n = await store.claim(delivery('batch:region', '42'));
  assertEquals(n.receiptSettled, undefined, "N is never answered from M's record");
  assertEquals(n.claimed, true);
});

Deno.test('resolveWorkerIdempotencyKey canonicalizes ill-formed UTF-16 the way KV stores encode it', async () => {
  const key = async (idempotencyKey: string) =>
    (await resolveWorkerIdempotencyKey({ ...input('M'), idempotencyKey })).key;
  assertEquals(await key('a\uD83D'), await key('a\uFFFD'));
  assertEquals(await key('a\u{1F600}'), 'job:pay:a\u{1F600}');
});

Deno.test('KvWorkerIdempotencyStore records a known applying message when no guard or marker remains', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const m = await store.claim(input('M'));
  await store.markApplied(m.key, 0, m.token, { executionId: 'exec-M' });
  await store.clearPendingCompletion(m.key, 'exec-M'); // guard gone, no marker (TTL 0)

  await store.clearPendingCompletion(m.key, 'exec-M', {
    recordSettledReceipt: true,
    settledMessageId: 'M',
  });
  const again = await store.claim(input('M'));
  assertEquals(again.receiptSettled, true, 'M is fenced without any marker left');
  assertEquals((await store.claim(input('N'))).claimed, true, 'the key stays open for N');
});

Deno.test('KvWorkerIdempotencyStore never clears another execution guard for a known message', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const key = await strandGuard(store, 'N'); // N's guard for exec-N
  await store.clearPendingCompletion(key, 'exec-M', {
    recordSettledReceipt: true,
    settledMessageId: 'M',
  });
  const n = await store.claim(input('N'));
  assertEquals(n.appliedMessageId, 'N', "N's guard survives");
  assertEquals((await store.claim(input('M'))).receiptSettled, undefined);
});
