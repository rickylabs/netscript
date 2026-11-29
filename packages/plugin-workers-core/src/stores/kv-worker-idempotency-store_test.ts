import { assertEquals, assertRejects } from 'jsr:@std/assert@^1';
import { MemoryKvAdapter } from '@netscript/kv';
import { KvWorkerIdempotencyStore } from './kv-worker-idempotency-store.ts';

Deno.test('KvWorkerIdempotencyStore claims first delivery and rejects duplicate active claim', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, activeTtlMs: 10_000 });

  const first = await store.claim({
    concept: 'job',
    targetId: 'send-email',
    idempotencyKey: 'evt-1',
  });
  const duplicate = await store.claim({
    concept: 'job',
    targetId: 'send-email',
    idempotencyKey: 'evt-1',
  });

  assertEquals(first.claimed, true);
  assertEquals(first.alreadyApplied, false);
  assertEquals(duplicate.claimed, false);
  assertEquals(duplicate.alreadyApplied, false);
});

Deno.test('KvWorkerIdempotencyStore release allows a failed delivery to retry', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv });
  const first = await store.claim({ concept: 'task', targetId: 'build', messageId: 'msg-1' });

  await store.release(first.key);

  const retry = await store.claim({ concept: 'task', targetId: 'build', messageId: 'msg-1' });
  assertEquals(retry.claimed, true);
  assertEquals(retry.alreadyApplied, false);
});

Deno.test('KvWorkerIdempotencyStore markApplied rejects later completed duplicate', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv });
  const first = await store.claim({ concept: 'job', targetId: 'sync', idempotencyKey: 'evt-2' });

  await store.markApplied(first.key, 10_000);

  const duplicate = await store.claim({
    concept: 'job',
    targetId: 'sync',
    idempotencyKey: 'evt-2',
  });
  assertEquals(duplicate.claimed, false);
  assertEquals(duplicate.alreadyApplied, true);
});

Deno.test('KvWorkerIdempotencyStore active TTL frees stale claims', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, activeTtlMs: 5 });

  const first = await store.claim({ concept: 'job', targetId: 'ttl', idempotencyKey: 'evt-3' });
  assertEquals(first.claimed, true);

  await delay(20);

  const retry = await store.claim({ concept: 'job', targetId: 'ttl', idempotencyKey: 'evt-3' });
  assertEquals(retry.claimed, true);
});

Deno.test('KvWorkerIdempotencyStore rejects incomplete KV implementations', async () => {
  await assertRejects(
    () =>
      Promise.resolve().then(() =>
        new KvWorkerIdempotencyStore({
          kv: {
            get: () => Promise.resolve(null),
            set: () => Promise.resolve(),
            delete: () => Promise.resolve(),
          } as never,
        })
      ),
    TypeError,
    'missing has',
  );
});

Deno.test('newer broker delivery takes over its stranded marker and fences the former owner', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv });
  const input = {
    concept: 'task' as const,
    targetId: 'recover',
    idempotencyKey: 'same-effect',
    messageId: 'original-message',
    deliveryCount: 1,
  };
  const first = await store.claim(input);
  assertEquals(first.claimed, true);
  const other = await store.claim({ ...input, messageId: 'other-message', deliveryCount: 2 });
  assertEquals(other.claimed, false, 'a different message cannot steal a caller key');
  assertEquals((await store.claim(input)).claimed, false, 'same-generation duplicates wait');
  const replacements = await Promise.all(
    Array.from({ length: 8 }, () => store.claim({ ...input, deliveryCount: 2 })),
  );
  assertEquals(replacements.filter((claim) => claim.claimed).length, 1);
  const replacement = replacements.find((claim) => claim.claimed)!;
  await store.release(first.key, first.token);
  assertEquals((await store.claim({ ...input, deliveryCount: 2 })).claimed, false);
  await assertRejects(
    () => store.markApplied(first.key, undefined, first.token),
    Error,
    'claim lost',
  );
  await store.markApplied(replacement.key, undefined, replacement.token);
  const duplicate = await store.claim({ ...input, deliveryCount: 3 });
  assertEquals(duplicate.claimed, false);
  assertEquals(duplicate.alreadyApplied, true, 'completed markers survive broker redelivery');
});

Deno.test('KvWorkerIdempotencyStore markApplied verifies ambiguous commits read-only without hidden symbols or masking CAS refusal', async () => {
  await using baseKv = new MemoryKvAdapter();
  let mode: 'normal' | 'commit-then-throw' | 'throw-uncommitted' | 'cas-refusal' = 'normal';
  let failVerifyRead = false;
  let mutationCount = 0;

  const store = new KvWorkerIdempotencyStore({
    kv: {
      get: (key) => {
        if (failVerifyRead && key[2] === 'applied') {
          return Promise.reject(new Error('verification read failed'));
        }
        return baseKv.get(key);
      },
      has: (key) => baseKv.has(key),
      set: (key, value, options) => {
        mutationCount += 1;
        return baseKv.set(key, value, options);
      },
      delete: (key) => {
        mutationCount += 1;
        return baseKv.delete(key);
      },
      atomic: async (checks, ops) => {
        mutationCount += 1;
        const isApply = ops.some((op) => op.type === 'set' && op.key[2] === 'applied');
        if (isApply && mode === 'commit-then-throw') {
          await baseKv.atomic(checks, ops);
          throw new Error('ambiguous write outcome');
        }
        if (isApply && mode === 'throw-uncommitted') {
          throw new Error('ambiguous write outcome');
        }
        if (isApply && mode === 'cas-refusal') {
          return { ok: false };
        }
        return await baseKv.atomic(checks, ops);
      },
    },
  });

  // No global Symbol.for cross-package runtime protocol is attached to the store instance.
  assertEquals(
    Reflect.get(store, Symbol.for('netscript.workers.idempotency.isApplied')),
    undefined,
  );

  // 1. Committed-then-throw resolves cleanly via read-only owner-token verification (zero extra writes).
  const claim1 = await store.claim({ concept: 'job', targetId: 'ro-1', idempotencyKey: 'k1' });
  const beforeApply1 = mutationCount;
  mode = 'commit-then-throw';
  await store.markApplied(claim1.key, 10_000, claim1.token);
  assertEquals(mutationCount, beforeApply1 + 1);

  // 2. Throw-without-commit preserves original error with zero extra writes.
  mode = 'normal';
  const claim2 = await store.claim({ concept: 'job', targetId: 'ro-2', idempotencyKey: 'k2' });
  const beforeApply2 = mutationCount;
  mode = 'throw-uncommitted';
  await assertRejects(
    () => store.markApplied(claim2.key, 10_000, claim2.token),
    Error,
    'ambiguous write outcome',
  );
  assertEquals(mutationCount, beforeApply2 + 1);

  // 3. Read failure during verification preserves original write error with zero extra writes.
  mode = 'normal';
  const claim3 = await store.claim({ concept: 'job', targetId: 'ro-3', idempotencyKey: 'k3' });
  const beforeApply3 = mutationCount;
  mode = 'commit-then-throw';
  failVerifyRead = true;
  await assertRejects(
    () => store.markApplied(claim3.key, 10_000, claim3.token),
    Error,
    'ambiguous write outcome',
  );
  assertEquals(mutationCount, beforeApply3 + 1);
  failVerifyRead = false;

  // 4. CAS refusal ({ ok: false }) always throws claim-lost conflict.
  mode = 'normal';
  const claim4 = await store.claim({ concept: 'job', targetId: 'ro-4', idempotencyKey: 'k4' });
  mode = 'cas-refusal';
  await assertRejects(
    () => store.markApplied(claim4.key, 10_000, claim4.token),
    Error,
    'Worker idempotency claim lost',
  );
});

Deno.test('KvWorkerIdempotencyStore links appliedExecutionId and bounds oversized result metadata', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv });

  const claim1 = await store.claim({
    concept: 'job',
    targetId: 'repair',
    idempotencyKey: 'link-1',
  });
  await store.markApplied(claim1.key, 10_000, claim1.token, {
    executionId: 'exec-1',
    exitCode: 0,
    result: { ok: true },
  });
  const dup1 = await store.claim({ concept: 'job', targetId: 'repair', idempotencyKey: 'link-1' });
  assertEquals(dup1.claimed, false);
  assertEquals(dup1.alreadyApplied, true);
  assertEquals(dup1.appliedExecutionId, 'exec-1');
  assertEquals(dup1.appliedMetadata, { executionId: 'exec-1', exitCode: 0, result: { ok: true } });

  const claim2 = await store.claim({ concept: 'task', targetId: 'huge', idempotencyKey: 'link-2' });
  await store.markApplied(claim2.key, 10_000, claim2.token, {
    executionId: 'exec-huge',
    exitCode: 0,
    result: { blob: 'x'.repeat(20_000) },
  });
  const dup2 = await store.claim({ concept: 'task', targetId: 'huge', idempotencyKey: 'link-2' });
  assertEquals(dup2.alreadyApplied, true);
  assertEquals(dup2.appliedExecutionId, 'exec-huge');
  assertEquals(dup2.appliedMetadata, { executionId: 'exec-huge', exitCode: 0 });
});

Deno.test('KvWorkerIdempotencyStore quarantine blocks Option 2 deliveryCount takeover, TTL expiry, and detects late applied commits', async () => {
  await using kv = new MemoryKvAdapter();
  const store = new KvWorkerIdempotencyStore({ kv, activeTtlMs: 10 });
  const input = {
    concept: 'job' as const,
    targetId: 'charge',
    idempotencyKey: 'q-1',
    messageId: 'msg-q1',
    deliveryCount: 1,
  };

  const first = await store.claim(input);
  assertEquals(first.claimed, true);

  const quarantined = await store.quarantine({
    key: first.key,
    concept: 'job',
    targetId: 'charge',
    executionId: 'exec-q1',
    reason: 'post_effect_mark_applied_unconfirmed',
    failureClass: 'unknown_commit_outcome',
    errorMessage: 'disk full',
    quarantinedAt: new Date().toISOString(),
    token: first.token,
    messageId: 'msg-q1',
  });
  assertEquals(quarantined.status, 'quarantined');
  assertEquals((await store.getQuarantined(first.key))?.executionId, 'exec-q1');
  assertEquals((await store.listQuarantined()).length, 1);

  // Higher deliveryCount (Option 2 live-claim takeover path) must NEVER reclaim a quarantined key.
  const redelivery = await store.claim({ ...input, deliveryCount: 2 });
  assertEquals(redelivery.claimed, false);
  assertEquals(redelivery.alreadyApplied, false);
  assertEquals(redelivery.quarantined, true);
  assertEquals(redelivery.quarantine?.reason, 'post_effect_mark_applied_unconfirmed');

  // Even after activeTtlMs expires, quarantine has no TTL and continues blocking replay.
  await delay(25);
  const afterTtl = await store.claim({ ...input, deliveryCount: 3 });
  assertEquals(afterTtl.claimed, false);
  assertEquals(afterTtl.quarantined, true);

  // If applied marker already committed, quarantine() returns already_applied instead of overwriting.
  const second = await store.claim({ concept: 'task', targetId: 'late', idempotencyKey: 'q-2' });
  await store.markApplied(second.key, 10_000, second.token, { executionId: 'exec-late' });
  const late = await store.quarantine({
    key: second.key,
    concept: 'task',
    targetId: 'late',
    executionId: 'exec-late',
    reason: 'post_effect_mark_applied_unconfirmed',
    failureClass: 'unknown_commit_outcome',
    errorMessage: 'late check',
    quarantinedAt: new Date().toISOString(),
    token: second.token,
  });
  assertEquals(late.status, 'already_applied');
  if (late.status === 'already_applied') {
    assertEquals(late.appliedExecutionId, 'exec-late');
  }
  assertEquals(await store.getQuarantined(second.key), null);
});

Deno.test('KvWorkerIdempotencyStore protects pending completion across appliedTtlMs=0, TTL expiry, and non-claiming inspect()', async () => {
  await using kv = new MemoryKvAdapter();
  const ttlZeroStore = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 0 });
  const input = {
    concept: 'job' as const,
    targetId: 'ttl-zero',
    idempotencyKey: 'pending-zero',
    messageId: 'msg-z1',
    deliveryCount: 1,
  };

  const first = await ttlZeroStore.claim(input);
  assertEquals(first.claimed, true);
  await ttlZeroStore.markApplied(first.key, undefined, first.token, {
    executionId: 'exec-z1',
    exitCode: 0,
    result: { ok: true },
  });

  // Before clearPendingCompletion, inspect() and claim() both return alreadyApplied without taking a claim.
  const inspected = await ttlZeroStore.inspect(input);
  assertEquals(inspected?.alreadyApplied, true);
  assertEquals(inspected?.appliedExecutionId, 'exec-z1');

  const redelivery = await ttlZeroStore.claim({ ...input, deliveryCount: 2 });
  assertEquals(redelivery.claimed, false);
  assertEquals(redelivery.alreadyApplied, true);
  assertEquals(redelivery.appliedExecutionId, 'exec-z1');

  // A non-owner clear (another receipt or the background pump) removes the caller-key guard, so
  // appliedTtlMs: 0 allows a distinct receipt to reuse the key, but msg-z1's own proof survives.
  await ttlZeroStore.clearPendingCompletion(first.key, 'exec-z1');
  const stillProtected = await ttlZeroStore.inspect(input);
  assertEquals(stillProtected?.receiptApplied, true);
  assertEquals(stillProtected?.appliedExecutionId, 'exec-z1');
  const retained = await ttlZeroStore.claim({ ...input, deliveryCount: 3 });
  assertEquals(retained.claimed, false);
  assertEquals(retained.receiptApplied, true);
  const distinct = await ttlZeroStore.claim({ ...input, messageId: 'msg-z2' });
  assertEquals(distinct.claimed, true);
  await ttlZeroStore.release(distinct.key, distinct.token);

  // A clear naming another receipt never consumes msg-z1's proof.
  await ttlZeroStore.clearPendingCompletion(first.key, 'exec-z1', 'msg-z2');
  assertEquals((await ttlZeroStore.inspect(input))?.receiptApplied, true);
  // A clear naming a different execution never consumes it either.
  await ttlZeroStore.clearPendingCompletion(first.key, 'exec-other', 'msg-z1');
  assertEquals((await ttlZeroStore.inspect(input))?.receiptApplied, true);

  // Only msg-z1 consuming its own proof for the linked execution frees the receipt.
  await ttlZeroStore.clearPendingCompletion(first.key, 'exec-z1', 'msg-z1');
  assertEquals(await ttlZeroStore.inspect(input), null);
  const afterClear = await ttlZeroStore.claim({ ...input, deliveryCount: 4 });
  assertEquals(afterClear.claimed, true);

  // Short appliedTtlMs that expires before repair still blocks replay via durable no-TTL pending guard.
  const shortTtlStore = new KvWorkerIdempotencyStore({ kv, appliedTtlMs: 15 });
  const shortInput = { concept: 'task' as const, targetId: 'short-ttl', idempotencyKey: 'short-1' };
  const sClaim = await shortTtlStore.claim(shortInput);
  await shortTtlStore.markApplied(sClaim.key, undefined, sClaim.token, {
    executionId: 'exec-short',
    exitCode: 0,
  });
  await delay(30);
  const afterExpiry = await shortTtlStore.claim(shortInput);
  assertEquals(afterExpiry.claimed, false);
  assertEquals(afterExpiry.alreadyApplied, true);
  assertEquals(afterExpiry.appliedExecutionId, 'exec-short');

  // Non-claiming inspect() on an untouched key returns null and creates no active marker.
  const freshInput = { concept: 'job' as const, targetId: 'unknown', idempotencyKey: 'never-seen' };
  assertEquals(await shortTtlStore.inspect(freshInput), null);
  assertEquals((await shortTtlStore.claim(freshInput)).claimed, true);
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
